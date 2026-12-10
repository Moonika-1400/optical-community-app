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
 * - Resets every PostgreSQL sequence to max(id) + 1 afterwards.
 * - Safe to re-run: inserts use ON CONFLICT DO NOTHING.
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { Client } = require('pg');
const { clientConfig } = require('./pg-config');

// Parent tables before child tables. sessions is intentionally omitted.
const TABLES = [
  'users',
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
  'job_applications',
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

function sourcePath() {
  const arg = process.argv[2];
  if (arg) return path.resolve(process.cwd(), arg);
  if (process.env.DB_FILE) return path.resolve(process.cwd(), process.env.DB_FILE);
  return path.join(__dirname, '..', 'optical.db');
}

function columnsOf(sqlite, table) {
  return sqlite.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
}

async function insertRows(client, table, columns, rows) {
  if (!rows.length) return 0;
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
    const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')} ON CONFLICT DO NOTHING`;
    const result = await client.query(sql, values);
    inserted += result.rowCount;
  }
  return inserted;
}

async function main() {
  const file = sourcePath();
  if (!fs.existsSync(file)) throw new Error(`SQLite source not found: ${file}`);

  const sqlite = new Database(file, { readonly: true, fileMustExist: true });
  const client = new Client(clientConfig('migration'));
  await client.connect();

  const summary = [];
  try {
    await client.query('BEGIN');

    for (const table of TABLES) {
      const exists = sqlite
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      if (!exists) {
        summary.push({ table, source: 0, inserted: 0, note: 'missing in source' });
        continue;
      }

      const rows = sqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
      const columns = columnsOf(sqlite, table);
      let inserted = 0;

      if (table === 'post_comments') {
        // Insert comments without parent_id first so a forward reference cannot
        // violate the self-referencing foreign key.
        const parentValues = rows.map((row) => [row.id, row.parent_id ?? null]);
        const withoutParent = columns.filter((column) => column !== 'parent_id');
        const baseRows = rows.map((row) => {
          const copy = { ...row };
          delete copy.parent_id;
          return copy;
        });
        inserted = await insertRows(client, table, withoutParent, baseRows);
        for (const [id, parentId] of parentValues) {
          if (parentId !== null) {
            await client.query('UPDATE post_comments SET parent_id = $1 WHERE id = $2', [
              parentId,
              id
            ]);
          }
        }
      } else {
        inserted = await insertRows(client, table, columns, rows);
      }

      summary.push({ table, source: rows.length, inserted });
      console.log(
        `${table.padEnd(26)} source=${String(rows.length).padStart(6)} inserted=${String(inserted).padStart(6)}`
      );
    }

    await client.query('COMMIT');

    // Reset sequences after the data transaction commits.
    for (const table of ALL_TABLES) {
      await client.query(
        `SELECT setval(
           pg_get_serial_sequence($1, 'id'),
           COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1,
           false
         )`,
        [table]
      );
    }

    const hasSessions = sqlite
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'")
      .get();
    const skippedSessions = hasSessions
      ? sqlite.prepare('SELECT COUNT(*) AS count FROM sessions').get().count
      : 0;
    console.log(`\nSequences reset for ${ALL_TABLES.length} tables.`);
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

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
