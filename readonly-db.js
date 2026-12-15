'use strict';

/*
 * Read-only database access for diagnostics.
 *
 * This module never loads db.js or db.sqlite.js, so it cannot create tables,
 * add columns, run migrations or seed accounts. SQLite is opened with the
 * driver's readonly flag. PostgreSQL runs in a read-only session and rejects
 * any write before it can reach a table.
 *
 * The adapter exposes only get/all. A run() call rejects.
 */

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

function sqliteFile() {
  const configured = String(process.env.DB_FILE || '').trim();
  if (!configured) return path.join(__dirname, 'optical.db');
  if (configured === ':memory:') {
    throw new Error('An in-memory database cannot be checked from a separate process.');
  }
  return path.resolve(process.cwd(), configured);
}

function openSqlite() {
  const file = sqliteFile();
  if (!fs.existsSync(file)) {
    throw new Error(`SQLite database not found: ${file}`);
  }
  const sqlite = new Database(file, { readonly: true, fileMustExist: true });
  const prepare = (sql) => ({
    get: (...params) => Promise.resolve(sqlite.prepare(sql).get(...params)),
    all: (...params) => Promise.resolve(sqlite.prepare(sql).all(...params)),
    run: () => Promise.reject(new Error('This connection is read-only.'))
  });
  return {
    dialect: 'sqlite',
    prepare,
    close: async () => sqlite.close()
  };
}

async function openPostgres() {
  const { Client } = require('pg');
  const { clientConfig } = require('./scripts/pg-config');
  const { compiled, buildValues } = require('./db.postgres.sql');
  const client = new Client(clientConfig('runtime'));
  await client.connect();
  try {
    await client.query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');
  } catch (error) {
    await client.end();
    throw error;
  }
  const execute = (sql, ...params) => {
    const { text, slots } = compiled(sql);
    return client.query(text, buildValues(slots, params));
  };
  return {
    dialect: 'postgres',
    prepare: (sql) => ({
      get: async (...params) => (await execute(sql, ...params)).rows[0],
      all: async (...params) => (await execute(sql, ...params)).rows,
      run: async () => {
        throw new Error('This connection is read-only.');
      }
    }),
    close: async () => client.end()
  };
}

async function openReadOnlyDatabase() {
  const url = String(process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || '').trim();
  return url ? openPostgres() : openSqlite();
}

module.exports = { openReadOnlyDatabase };
