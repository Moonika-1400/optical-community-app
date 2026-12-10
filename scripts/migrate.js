'use strict';

/*
 * Versioned SQL migration runner.
 *
 * Applies every migrations/*.sql file exactly once, in filename order, and
 * records it in schema_migrations. DDL must run with the migration/owner
 * connection (DATABASE_MIGRATION_URL), never with the runtime role.
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { clientConfig } = require('./pg-config');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

async function main() {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error('migrations directory not found.');
  }

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => /^\d+.*\.sql$/i.test(name))
    .sort();

  const client = new Client(clientConfig('migration'));
  await client.connect();

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'))
      )
    `);

    const applied = new Set(
      (await client.query('SELECT filename FROM schema_migrations')).rows.map((row) => row.filename)
    );

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`skip   ${file}`);
        continue;
      }
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      console.log(`apply  ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${error.message}`);
      }
    }

    console.log('Migrations complete.');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
