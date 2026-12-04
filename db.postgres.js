'use strict';

const fs = require('fs');
const { Pool } = require('pg');

const databaseUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || '';

// Extract the SQLite schema by running the existing schema builder against an
// in-memory database, then convert the resulting DDL to PostgreSQL.
const originalDbFile = process.env.DB_FILE;
process.env.DB_FILE = ':memory:';
const sqlite = require('./db.sqlite');
if (originalDbFile === undefined) {
  delete process.env.DB_FILE;
} else {
  process.env.DB_FILE = originalDbFile;
}

function convertSchema(sql) {
  return String(sql || '')
    .replace(/INTEGER PRIMARY KEY AUTOINCREMENT/gi, 'SERIAL PRIMARY KEY')
    .replace(/\bAUTOINCREMENT\b/gi, '');
}

const tableRows = sqlite
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL")
  .all();
const indexRows = sqlite
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
  .all();

const schemaSql = [
  ...tableRows.map((row) => convertSchema(row.sql)),
  ...indexRows.map((row) => convertSchema(row.sql))
]
  .filter(Boolean)
  .join(';\n') + ';';

function postgresSslConfig() {
  const caValue = process.env.DATABASE_SSL_CA || process.env.SUPABASE_CA_CERT || '';
  const caFile = process.env.DATABASE_SSL_CA_FILE || process.env.SUPABASE_CA_CERT_FILE || '';
  let ca = caValue.trim();
  if (!ca && caFile) {
    try {
      ca = fs.readFileSync(caFile, 'utf8');
    } catch {
      ca = '';
    }
  }
  // Certificate verification is required for non-local databases. Callers may
  // supply the Supabase/Postgres CA through DATABASE_SSL_CA or ..._FILE.
  return ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true };
}

let pool = null;

function convertPlaceholders(sql) {
  let result = '';
  let paramIndex = 0;
  let inSingle = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      inSingle = !inSingle;
      result += ch;
    } else if (!inSingle && ch === '?') {
      paramIndex += 1;
      result += `$${paramIndex}`;
    } else {
      result += ch;
    }
  }
  return result;
}

function wrapStatement(sql) {
  return {
    get: (...params) => adapter.get(sql, ...params),
    all: (...params) => adapter.all(sql, ...params),
    run: (...params) => adapter.run(sql, ...params)
  };
}

const adapter = {
  async init() {
    const migrationUrl = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_ADMIN_URL || databaseUrl;
    const sslFor = (url) => (url.includes('localhost') || url.includes('127.0.0.1')) ? false : postgresSslConfig();

    pool = new Pool({
      connectionString: databaseUrl,
      ssl: sslFor(databaseUrl)
    });

    const migrationPool = migrationUrl === databaseUrl
      ? pool
      : new Pool({ connectionString: migrationUrl, ssl: sslFor(migrationUrl) });

    await migrationPool.query(schemaSql);

    const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const adminPassword = String(process.env.ADMIN_PASSWORD || '');
    if (adminEmail && adminPassword) {
      const existingResult = await migrationPool.query(
        convertPlaceholders('SELECT id, is_admin FROM users WHERE email = ?'),
        [adminEmail]
      );
      const existing = existingResult.rows[0];
      if (existing) {
        if (!existing.is_admin) {
          await migrationPool.query(
            convertPlaceholders('UPDATE users SET is_admin = 1 WHERE id = ?'),
            [existing.id]
          );
        }
      } else {
        const bcrypt = require('bcryptjs');
        const bcryptRounds = Math.min(14, Math.max(10, Number.parseInt(process.env.BCRYPT_ROUNDS, 10) || 12));
        const hash = bcrypt.hashSync(adminPassword, bcryptRounds);
        await migrationPool.query(
          convertPlaceholders(
            `INSERT INTO users (name, email, role, password_hash, is_admin)
             VALUES (?, ?, 'company', ?, 1)`
          ),
          ['Platform Administrator', adminEmail, hash]
        );
      }
    }

    if (migrationPool !== pool) {
      await migrationPool.end();
    }
  },

  prepare(sql) {
    return wrapStatement(sql);
  },

  async get(sql, ...params) {
    const result = await pool.query(convertPlaceholders(sql), params);
    return result.rows[0];
  },

  async all(sql, ...params) {
    const result = await pool.query(convertPlaceholders(sql), params);
    return result.rows;
  },

  async run(sql, ...params) {
    let text = convertPlaceholders(sql);
    const isInsert = /^\s*INSERT\b/i.test(text);
    if (isInsert && !/\bRETURNING\b/i.test(text)) {
      text += ' RETURNING id';
    }
    const result = await pool.query(text, params);
    const lastInsertRowid =
      result.rows && result.rows[0] ? result.rows[0].id : null;
    return {
      lastInsertRowid,
      changes: result.rowCount || 0
    };
  },

  async exec(sql) {
    await pool.query(sql);
  },

  transaction(fn) {
    return async () => fn();
  },

  databaseFile: null
};

module.exports = adapter;
