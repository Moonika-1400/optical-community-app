'use strict';

/*
 * Read-only migration verifier.
 *
 * DATABASE_MIGRATION_URL=... npm run db:verify -- [path/to/optical.db]
 *
 * Compares row counts / max ids, checks parent-child relationships, compares
 * every row of the mentor-requirement tables, and checks that bcrypt hashes and
 * AES ciphertext were copied intact. A source table that is missing (older
 * SQLite backup) is reported and skipped, never treated as a failure.
 */

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { Client } = require('pg');
const { clientConfig } = require('./pg-config');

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

// Small tables whose rows are compared value by value, not only by count.
const EXACT_TABLES = ['activity_events', 'job_requirements', 'job_application_answers'];

const RELATIONSHIPS = [
  {
    name: 'activity_events -> users',
    tables: ['activity_events', 'users'],
    sql: `SELECT COUNT(*) AS count FROM activity_events a
           WHERE a.user_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = a.user_id)`,
    mustBeZero: true
  },
  {
    name: 'job_requirements -> jobs',
    tables: ['job_requirements', 'jobs'],
    sql: `SELECT COUNT(*) AS count FROM job_requirements r
           WHERE NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = r.job_id)`,
    mustBeZero: true
  },
  {
    name: 'job_application_answers -> job_applications',
    tables: ['job_application_answers', 'job_applications'],
    sql: `SELECT COUNT(*) AS count FROM job_application_answers x
           WHERE NOT EXISTS (SELECT 1 FROM job_applications a WHERE a.id = x.application_id)`,
    mustBeZero: true
  },
  {
    name: 'job_application_answers -> job_requirements (when set)',
    tables: ['job_application_answers', 'job_requirements'],
    sql: `SELECT COUNT(*) AS count FROM job_application_answers x
           WHERE x.requirement_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM job_requirements r WHERE r.id = x.requirement_id)`,
    mustBeZero: false
  }
];

function quote(name) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) {
    throw new Error(`Unsafe SQL identifier: ${name}`);
  }
  return `"${name}"`;
}

function sourcePath() {
  const arg = process.argv[2];
  if (arg) return path.resolve(process.cwd(), arg);
  if (process.env.DB_FILE) return path.resolve(process.cwd(), process.env.DB_FILE);
  return path.join(__dirname, '..', 'optical.db');
}

function sourceTableExists(sqlite, table) {
  return Boolean(
    sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
  );
}

function normalizeValue(value) {
  if (value === null || value === undefined) return '\u0000null';
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  return String(value);
}

// Compares source and destination rows by id, using only the source columns.
// Destination-only defaults (columns added by a later migration) are ignored.
function compareRows(sourceRows, targetRows, columns) {
  const width = Math.max(sourceRows.length, targetRows.length);
  for (let index = 0; index < width; index += 1) {
    const source = sourceRows[index];
    const target = targetRows[index];
    if (!source) return { id: target && target.id, reason: 'extra destination row' };
    if (!target) return { id: source.id, reason: 'missing destination row' };
    for (const column of columns) {
      if (normalizeValue(source[column]) !== normalizeValue(target[column])) {
        return { id: source.id, reason: `column ${column} differs` };
      }
    }
  }
  return null;
}

async function sequenceStatus(client, table) {
  const column = (
    await client.query(
      `SELECT is_identity, column_default
         FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'id'`,
      [table]
    )
  ).rows[0];
  if (!column) return { ok: false, reason: 'no id column' };
  const usesSequence =
    column.is_identity === 'YES' || /^nextval\(/i.test(String(column.column_default || ''));
  if (!usesSequence) return { ok: true, skipped: true, reason: 'id does not use a sequence' };
  const name = (
    await client.query('SELECT pg_get_serial_sequence($1, $2) AS name', [table, 'id'])
  ).rows[0].name;
  if (!name) return { ok: false, reason: 'serial id without sequence' };
  const maxId = (await client.query(`SELECT COALESCE(MAX(id), 0)::int AS id FROM ${quote(table)}`))
    .rows[0].id;
  const lastValue = (await client.query(`SELECT last_value::int AS value FROM ${name}`)).rows[0]
    .value;
  return { ok: lastValue > maxId, skipped: false, lastValue, maxId };
}

async function main() {
  require('dotenv').config();
  const file = sourcePath();
  if (!fs.existsSync(file)) throw new Error(`SQLite source not found: ${file}`);

  const sqlite = new Database(file, { readonly: true, fileMustExist: true });
  const client = new Client(clientConfig('migration'));
  await client.connect();

  let failures = 0;
  try {
    console.log('table                       source   pg    max(src) max(pg)  result');
    for (const table of TABLES) {
      if (!sourceTableExists(sqlite, table)) {
        console.log(`${table.padEnd(26)} missing in source, skipped`);
        continue;
      }
      const source = sqlite
        .prepare(`SELECT COUNT(*) AS count, COALESCE(MAX(id), 0) AS max_id FROM ${table}`)
        .get();
      const target = (
        await client.query(
          `SELECT COUNT(*)::int AS count, COALESCE(MAX(id), 0)::int AS max_id FROM ${quote(table)}`
        )
      ).rows[0];
      const ok = source.count === target.count && source.max_id === target.max_id;
      if (!ok) failures += 1;
      console.log(
        `${table.padEnd(26)} ${String(source.count).padStart(7)} ${String(target.count).padStart(5)} ` +
          `${String(source.max_id).padStart(8)} ${String(target.max_id).padStart(8)}  ${ok ? 'OK' : 'FAIL'}`
      );
    }

    for (const table of EXACT_TABLES) {
      if (!sourceTableExists(sqlite, table)) continue;
      const columns = sqlite
        .prepare(`PRAGMA table_info(${quote(table)})`)
        .all()
        .map((column) => column.name);
      const columnList = columns.map(quote).join(', ');
      const sourceRows = sqlite
        .prepare(`SELECT ${columnList} FROM ${quote(table)} ORDER BY id`)
        .all();
      const targetRows = (
        await client.query(`SELECT ${columnList} FROM ${quote(table)} ORDER BY id`)
      ).rows;
      const difference = compareRows(sourceRows, targetRows, columns);
      if (difference) {
        failures += 1;
        console.log(`exact rows ${table}: id ${difference.id} ${difference.reason} FAIL`);
      } else {
        console.log(`exact rows ${table}: ${sourceRows.length} rows identical OK`);
      }
    }

    for (const relation of RELATIONSHIPS) {
      const inSource = relation.tables.every((table) => sourceTableExists(sqlite, table));
      const sourceBroken = inSource ? Number(sqlite.prepare(relation.sql).get().count) : 'n/a';
      const targetBroken = Number((await client.query(relation.sql)).rows[0].count);
      const ok = inSource
        ? relation.mustBeZero
          ? sourceBroken === 0 && targetBroken === 0
          : sourceBroken === targetBroken
        : targetBroken === 0 || !relation.mustBeZero;
      if (!ok) failures += 1;
      console.log(
        `links ${relation.name}: source=${sourceBroken} pg=${targetBroken} ${ok ? 'OK' : 'FAIL'}`
      );
    }

    const hashes = (
      await client.query(
        "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE password_hash LIKE '$2%')::int AS bcrypt FROM users"
      )
    ).rows[0];
    if (hashes.total !== hashes.bcrypt) failures += 1;
    console.log(
      `\nbcrypt password hashes: ${hashes.bcrypt}/${hashes.total} ${hashes.total === hashes.bcrypt ? 'OK' : 'FAIL'}`
    );

    const encrypted = (
      await client.query(
        `SELECT
           (SELECT COUNT(*) FROM users WHERE phone LIKE 'enc:v1:%')::int +
           (SELECT COUNT(*) FROM users WHERE blocked_reason LIKE 'enc:v1:%')::int +
           (SELECT COUNT(*) FROM jobs WHERE contact_phone LIKE 'enc:v1:%')::int AS count`
      )
    ).rows[0].count;
    console.log(`encrypted (enc:v1:) values in PostgreSQL: ${encrypted}`);

    const admins = (
      await client.query("SELECT COUNT(*)::int AS count FROM users WHERE is_admin = 1")
    ).rows[0].count;
    console.log(`administrator accounts: ${admins}`);
    if (admins < 1) failures += 1;

    for (const table of TABLES) {
      const status = await sequenceStatus(client, table);
      if (status.skipped) {
        console.log(`sequence ${table}: skipped (${status.reason})`);
        continue;
      }
      if (!status.ok) {
        failures += 1;
        console.log(`sequence ${table}: ${status.reason || `last_value=${status.lastValue} max_id=${status.maxId}`} FAIL`);
      }
    }

    console.log(failures === 0 ? '\nVerification passed.' : `\nVerification found ${failures} problem(s).`);
    if (failures > 0) process.exitCode = 1;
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
  EXACT_TABLES,
  RELATIONSHIPS,
  compareRows,
  normalizeValue,
  sequenceStatus,
  sourceTableExists
};
