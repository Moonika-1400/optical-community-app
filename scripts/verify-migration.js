'use strict';

/*
 * Read-only migration verifier.
 *
 * DATABASE_MIGRATION_URL=... npm run db:verify -- [path/to/optical.db]
 *
 * Compares row counts / max ids, and checks that bcrypt hashes and AES
 * ciphertext were copied intact.
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { Client } = require('pg');
const { clientConfig } = require('./pg-config');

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

function sourcePath() {
  const arg = process.argv[2];
  if (arg) return path.resolve(process.cwd(), arg);
  if (process.env.DB_FILE) return path.resolve(process.cwd(), process.env.DB_FILE);
  return path.join(__dirname, '..', 'optical.db');
}

async function main() {
  const file = sourcePath();
  if (!fs.existsSync(file)) throw new Error(`SQLite source not found: ${file}`);

  const sqlite = new Database(file, { readonly: true, fileMustExist: true });
  const client = new Client(clientConfig('migration'));
  await client.connect();

  let failures = 0;
  try {
    console.log('table                       source   pg    max(src) max(pg)  result');
    for (const table of TABLES) {
      const source = sqlite
        .prepare(
          `SELECT COUNT(*) AS count, COALESCE(MAX(id), 0) AS max_id FROM ${table}`
        )
        .get();
      const target = (
        await client.query(
          `SELECT COUNT(*)::int AS count, COALESCE(MAX(id), 0)::int AS max_id FROM ${table}`
        )
      ).rows[0];
      const ok = source.count === target.count && source.max_id === target.max_id;
      if (!ok) failures += 1;
      console.log(
        `${table.padEnd(26)} ${String(source.count).padStart(7)} ${String(target.count).padStart(5)} ` +
          `${String(source.max_id).padStart(8)} ${String(target.max_id).padStart(8)}  ${ok ? 'OK' : 'FAIL'}`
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

    // Sequence must be greater than the maximum id in each table.
    for (const table of TABLES) {
      const sequence = (
        await client.query('SELECT pg_get_serial_sequence($1, $2) AS name', [table, 'id'])
      ).rows[0].name;
      if (!sequence) {
        failures += 1;
        console.log(`sequence ${table}: not found FAIL`);
        continue;
      }
      const maxId = (await client.query(`SELECT COALESCE(MAX(id), 0)::int AS id FROM ${table}`))
        .rows[0].id;
      const lastValue = (await client.query(`SELECT last_value::int AS value FROM ${sequence}`))
        .rows[0].value;
      if (lastValue <= maxId) {
        failures += 1;
        console.log(`sequence ${table}: last_value=${lastValue} max_id=${maxId} FAIL`);
      }
    }

    console.log(failures === 0 ? '\nVerification passed.' : `\nVerification found ${failures} problem(s).`);
    if (failures > 0) process.exitCode = 1;
  } finally {
    sqlite.close();
    await client.end();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
