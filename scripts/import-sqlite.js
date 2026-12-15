'use strict';

/*
 * One-time SQLite -> PostgreSQL data importer.
 *
 * Usage:
 *   DATABASE_MIGRATION_URL=... npm run db:import -- [path/to/optical.db]
 *
 * - Preserves explicit integer IDs, bcrypt hashes, AES ciphertext and TEXT
 *   timestamps byte-for-byte.
 * - Does NOT import sessions: users must log in again after cutover.
 * - Resets every PostgreSQL sequence that belongs to a serial/identity id,
 *   after inspecting the id strategy of each table.
 * - Refuses to continue when the destination holds a row that the source does
 *   not have, or a row with the same id / unique key but different content.
 *   Nothing is overwritten and the whole import rolls back.
 * - Safe to re-run when the data is identical: existing rows stay unchanged.
 */

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { Client } = require('pg');
const { clientConfig } = require('./pg-config');

// Parent tables before child tables. sessions is intentionally omitted.
const TABLES = [
  'users',
  'activity_events',
  'posts',
  'post_likes',
  'post_comments',
  'post_shares',
  'connections',
  'notifications',
  'reports',
  'admin_actions',
  'job_permissions',
  'jobs',
  'job_requirements',
  'job_applications',
  'job_application_answers',
  'conversations',
  'conversation_members',
  'messages',
  'courses',
  'lessons',
  'enrollments',
  'lesson_completions',
  'certificates',
  'live_classes',
  'live_class_attendance',
  'live_class_messages',
  'live_class_questions',
  'subscriptions',
  'payments'
];

const ALL_TABLES = TABLES.concat(['sessions']);
const BATCH_SIZE = Number.parseInt(process.env.IMPORT_BATCH_SIZE, 10) || 200;

class MigrationConflictError extends Error {
  constructor(table, conflictType, detail = {}) {
    const parts = [`Migration conflict in ${table}: ${conflictType}`];
    if (detail.constraint) parts.push(`constraint ${detail.constraint}`);
    if (Number.isFinite(detail.count)) parts.push(`${detail.count} row(s)`);
    if (detail.firstId !== undefined && detail.firstId !== null) {
      parts.push(`first id ${detail.firstId}`);
    }
    super(`${parts.join(', ')}. No data was written; the import was rolled back.`);
    this.name = 'MigrationConflictError';
    this.table = table;
    this.conflictType = conflictType;
    this.detail = detail;
  }
}

function quote(name) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) {
    throw new Error(`Unsafe SQL identifier: ${name}`);
  }
  return `"${name}"`;
}

function stageName(table) {
  return `stage_${table}`;
}

function sourcePath() {
  const arg = process.argv[2];
  if (arg) return path.resolve(process.cwd(), arg);
  if (process.env.DB_FILE) return path.resolve(process.cwd(), process.env.DB_FILE);
  return path.join(__dirname, '..', 'optical.db');
}

function columnsOf(sqlite, table) {
  return sqlite.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
}

function sourceTableExists(sqlite, table) {
  return Boolean(
    sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
  );
}

async function insertRows(client, target, columns, rows, onConflict = false) {
  if (!rows.length) return 0;
  const columnList = columns.map(quote).join(', ');
  let inserted = 0;
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const batch = rows.slice(start, start + BATCH_SIZE);
    const values = [];
    const tuples = batch.map((row) => {
      const placeholders = columns.map((column) => {
        let value = row[column];
        if (Buffer.isBuffer(value)) value = value.toString('utf8');
        values.push(value === undefined ? null : value);
        return `$${values.length}`;
      });
      return `(${placeholders.join(', ')})`;
    });
    const sql =
      `INSERT INTO ${target} (${columnList}) VALUES ${tuples.join(', ')}` +
      (onConflict ? ' ON CONFLICT DO NOTHING' : '');
    const result = await client.query(sql, values);
    inserted += result.rowCount;
  }
  return inserted;
}

// Tell serial/identity ids apart from other id strategies (for example a
// manually assigned id or a text key). Only serial/identity ids need setval.
async function idStrategy(client, table) {
  const { rows } = await client.query(
    `SELECT is_identity, column_default
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'id'`,
    [table]
  );
  if (!rows.length) {
    throw new Error(`Table ${table} has no id column in PostgreSQL. Run db:migrate first.`);
  }
  const usesSequence =
    rows[0].is_identity === 'YES' || /^nextval\(/i.test(String(rows[0].column_default || ''));
  return {
    usesSequence,
    reason: usesSequence ? 'serial/identity' : 'id does not use a sequence'
  };
}

async function uniqueKeys(client, table) {
  const { rows } = await client.query(
    `SELECT tc.constraint_type AS type, tc.constraint_name AS name,
            array_agg(kcu.column_name::text ORDER BY kcu.ordinal_position)::text[] AS columns
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON kcu.constraint_schema = tc.constraint_schema
        AND kcu.constraint_name = tc.constraint_name
        AND kcu.table_name = tc.table_name
      WHERE tc.table_schema = 'public' AND tc.table_name = $1
        AND tc.constraint_type IN ('PRIMARY KEY', 'UNIQUE')
      GROUP BY tc.constraint_type, tc.constraint_name
      ORDER BY tc.constraint_type, tc.constraint_name`,
    [table]
  );
  return rows;
}

/*
 * Compare source rows (held in a temporary stage table) with the destination.
 * Throws on the first conflict type found, before any destination row changes.
 * Only counts and ids are used in messages; record contents are never printed.
 */
async function detectConflicts(client, table, columns) {
  const target = quote(table);
  const stage = quote(stageName(table));

  const extra = (
    await client.query(
      `SELECT COUNT(*)::int AS count, MIN(d.id) AS first_id
         FROM ${target} d
        WHERE NOT EXISTS (SELECT 1 FROM ${stage} s WHERE s.id = d.id)`
    )
  ).rows[0];
  if (extra.count > 0) {
    throw new MigrationConflictError(table, 'destination-only row', {
      count: extra.count,
      firstId: extra.first_id
    });
  }

  // Unique keys first: this names the exact clash when a key moved to another
  // id. The stricter content check below covers every other difference.
  for (const key of await uniqueKeys(client, table)) {
    if (key.type === 'PRIMARY KEY') continue;
    if (!key.columns.every((column) => columns.includes(column))) {
      console.log(
        `${table.padEnd(26)} unique key ${key.name} skipped: source has no column ${key.columns
          .filter((column) => !columns.includes(column))
          .join(', ')}`
      );
      continue;
    }
    const on = key.columns.map((column) => `d.${quote(column)} = s.${quote(column)}`).join(' AND ');
    const clash = (
      await client.query(
        `SELECT COUNT(*)::int AS count
           FROM ${stage} s JOIN ${target} d ON ${on}
          WHERE d.id <> s.id`
      )
    ).rows[0];
    if (clash.count > 0) {
      throw new MigrationConflictError(table, 'unique key used by another id', {
        constraint: key.name,
        count: clash.count
      });
    }
  }

  const contentPredicate =
    columns
      .filter((column) => column !== 'id')
      .map((column) => `s.${quote(column)} IS DISTINCT FROM d.${quote(column)}`)
      .join(' OR ') || 'false';
  const changed = (
    await client.query(
      `SELECT COUNT(*)::int AS count, MIN(d.id) AS first_id
         FROM ${stage} s JOIN ${target} d ON d.id = s.id
        WHERE ${contentPredicate}`
    )
  ).rows[0];
  if (changed.count > 0) {
    throw new MigrationConflictError(table, 'same id with different content', {
      count: changed.count,
      firstId: changed.first_id
    });
  }
}

async function createStage(client, table, columns) {
  const stage = quote(stageName(table));
  await client.query(`DROP TABLE IF EXISTS ${stage}`);
  await client.query(
    `CREATE TEMP TABLE ${stage} AS SELECT ${columns.map(quote).join(', ')}
       FROM ${quote(table)} WITH NO DATA`
  );
}

async function resetSequences(client) {
  const report = [];
  for (const table of ALL_TABLES) {
    const strategy = await idStrategy(client, table);
    if (!strategy.usesSequence) {
      report.push({ table, reset: false, reason: strategy.reason });
      continue;
    }
    const sequence = (
      await client.query('SELECT pg_get_serial_sequence($1, $2) AS name', [table, 'id'])
    ).rows[0].name;
    if (!sequence) {
      throw new Error(`Table ${table} uses a serial id but has no sequence. Run db:migrate first.`);
    }
    await client.query(
      `SELECT setval(pg_get_serial_sequence($1, 'id'),
         COALESCE((SELECT MAX(id) FROM ${quote(table)}), 0) + 1, false)`,
      [table]
    );
    report.push({ table, reset: true });
  }
  return report;
}

async function main() {
  require('dotenv').config();
  const file = sourcePath();
  if (!fs.existsSync(file)) throw new Error(`SQLite source not found: ${file}`);

  const sqlite = new Database(file, { readonly: true, fileMustExist: true });
  const client = new Client(clientConfig('migration'));
  await client.connect();

  const summary = [];
  try {
    await client.query('BEGIN');

    for (const table of TABLES) {
      if (!sourceTableExists(sqlite, table)) {
        summary.push({ table, source: 0, inserted: 0, note: 'missing in source' });
        console.log(`${table.padEnd(26)} missing in source, skipped`);
        continue;
      }

      const rows = sqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
      const columns = columnsOf(sqlite, table);
      const stage = quote(stageName(table));
      let inserted = 0;

      await createStage(client, table, columns);
      await insertRows(client, stage, columns, rows);
      await detectConflicts(client, table, columns);

      if (table === 'post_comments') {
        // Insert comments without parent_id first so a forward reference cannot
        // violate the self-referencing foreign key. A parent_id that differs
        // from the source is rejected above, so this only fills new rows.
        const parentValues = rows.map((row) => [row.id, row.parent_id ?? null]);
        const withoutParent = columns.filter((column) => column !== 'parent_id');
        const baseRows = rows.map((row) => {
          const copy = { ...row };
          delete copy.parent_id;
          return copy;
        });
        inserted = await insertRows(client, quote(table), withoutParent, baseRows, true);
        for (const [id, parentId] of parentValues) {
          if (parentId !== null) {
            await client.query(
              `UPDATE ${quote(table)} d SET parent_id = s.parent_id
                 FROM ${stage} s
                WHERE d.id = $1 AND d.id = s.id
                  AND d.parent_id IS DISTINCT FROM s.parent_id`,
              [id]
            );
          }
        }
      } else {
        inserted = await insertRows(client, quote(table), columns, rows, true);
      }

      await client.query(`DROP TABLE IF EXISTS ${stage}`);

      summary.push({ table, source: rows.length, inserted });
      console.log(
        `${table.padEnd(26)} source=${String(rows.length).padStart(6)} inserted=${String(inserted).padStart(6)}`
      );
    }

    const sequences = await resetSequences(client);
    await client.query('COMMIT');

    const resetCount = sequences.filter((entry) => entry.reset).length;
    for (const entry of sequences.filter((item) => !item.reset)) {
      console.log(`sequence ${entry.table}: skipped (${entry.reason})`);
    }

    const hasSessions = sourceTableExists(sqlite, 'sessions');
    const skippedSessions = hasSessions
      ? sqlite.prepare('SELECT COUNT(*) AS count FROM sessions').get().count
      : 0;
    const missing = summary.filter((entry) => entry.note === 'missing in source').length;
    console.log(`\nSequences reset for ${resetCount} serial/identity tables.`);
    if (missing > 0) console.log(`Tables missing in source and skipped: ${missing}.`);
    console.log(`Sessions intentionally not imported: ${skippedSessions}.`);
    console.log('Import complete.');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw error;
  } finally {
    sqlite.close();
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}

module.exports = {
  TABLES,
  ALL_TABLES,
  MigrationConflictError,
  detectConflicts,
  idStrategy,
  insertRows,
  quote,
  resetSequences,
  sourceTableExists,
  stageName
};
