'use strict';

/*
 * PostgreSQL adapter for Optical Community.
 *
 * The application SQL is written in the SQLite dialect: `?` placeholders,
 * named `@name` placeholders and TEXT timestamps. This module keeps those
 * queries working on PostgreSQL by compiling placeholders to `$1..$n` and
 * flattening array/object parameter styles.
 *
 * Schema creation is deliberately NOT performed here. Run `npm run db:migrate`
 * with DATABASE_MIGRATION_URL before starting the app.
 */

const fs = require('fs');
const { Pool, types } = require('pg');

const databaseUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || '';
if (!databaseUrl) {
  throw new Error('DATABASE_URL (or SUPABASE_DB_URL) is required when the PostgreSQL driver is selected.');
}

// int8 (COUNT/SUM) and numeric values are strings by default in pg. The app
// treats counters and small money amounts as numbers. BIGSERIAL is not used,
// so this does not turn IDs into imprecise values.
types.setTypeParser(20, (value) => Number(value));
types.setTypeParser(1700, (value) => Number(value));

function readCa() {
  const inline = process.env.DATABASE_SSL_CA || process.env.SUPABASE_CA_CERT || '';
  const file = process.env.DATABASE_SSL_CA_FILE || process.env.SUPABASE_CA_CERT_FILE || '';
  let ca = String(inline || '').replace(/\\n/g, '\n').trim();
  if (!ca && file) {
    try {
      ca = fs.readFileSync(file, 'utf8');
    } catch {
      ca = '';
    }
  }
  return ca;
}

function sslFor(url) {
  if (/localhost|127\.0\.0\.1|\[::1\]/i.test(url)) return false;
  const mode = String(process.env.DATABASE_SSL_MODE || 'require').toLowerCase();
  if (mode === 'disable' || mode === 'off') return false;
  const ca = readCa();
  const rejectUnauthorized =
    process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'false' ? false : true;
  return ca ? { ca, rejectUnauthorized } : { rejectUnauthorized };
}

function poolConfig() {
  const max = Math.min(20, Math.max(1, Number.parseInt(process.env.DB_POOL_MAX, 10) || 5));
  return {
    connectionString: databaseUrl,
    ssl: sslFor(databaseUrl),
    max,
    idleTimeoutMillis: Math.max(1000, Number.parseInt(process.env.DB_IDLE_TIMEOUT_MS, 10) || 30000),
    connectionTimeoutMillis:
      Math.max(1000, Number.parseInt(process.env.DB_CONNECT_TIMEOUT_MS, 10) || 10000),
    keepAlive: true,
    allowExitOnIdle: false,
    application_name: 'optical-community'
  };
}

const { compiled, buildValues } = require('./db.postgres.sql');

function createExecutor(queryFn) {
  const executor = {
    prepare(sql) {
      return {
        get: (...params) => executor.get(sql, ...params),
        all: (...params) => executor.all(sql, ...params),
        run: (...params) => executor.run(sql, ...params)
      };
    },

    async get(sql, ...params) {
      const { text, slots } = compiled(sql);
      const result = await queryFn(text, buildValues(slots, params));
      return result.rows[0];
    },

    async all(sql, ...params) {
      const { text, slots } = compiled(sql);
      const result = await queryFn(text, buildValues(slots, params));
      return result.rows;
    },

    async run(sql, ...params) {
      const { text, slots } = compiled(sql);
      let statement = text.trimEnd();
      if (statement.endsWith(';')) statement = statement.slice(0, -1).trimEnd();
      if (/^\s*INSERT\b/i.test(statement) && !/\bRETURNING\b/i.test(statement)) {
        statement += ' RETURNING id';
      }
      const result = await queryFn(statement, buildValues(slots, params));
      return {
        lastInsertRowid: result.rows && result.rows[0] ? result.rows[0].id : null,
        changes: result.rowCount || 0
      };
    },

    async exec(sql) {
      await queryFn(sql, []);
    }
  };
  return executor;
}

let pool = null;
const poolExecutor = createExecutor(async (text, values) => pool.query(text, values));

const adapter = {
  dialect: 'postgres',
  databaseFile: null,

  async init() {
    if (pool) return;
    pool = new Pool(poolConfig());
    pool.on('error', (error) => {
      console.error('PostgreSQL pool error:', error && error.message ? error.message : error);
    });

    try {
      await pool.query('SELECT 1');
    } catch (error) {
      await adapter.close();
      throw new Error(
        `Could not connect to PostgreSQL. Check DATABASE_URL and SSL settings. ${error.message || ''}`.trim()
      );
    }

    // Seed/promote the first administrator only when explicitly configured.
    const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const adminPassword = String(process.env.ADMIN_PASSWORD || '');
    if (adminEmail && adminPassword) {
      let existing;
      try {
        existing = await adapter.prepare('SELECT id, is_admin FROM users WHERE email = ?').get(adminEmail);
      } catch (error) {
        await adapter.close();
        throw new Error(
          `The PostgreSQL schema is not ready. Run "npm run db:migrate" before starting the app. ${error.message || ''}`.trim()
        );
      }
      if (existing) {
        if (!existing.is_admin) {
          await adapter.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(existing.id);
        }
      } else {
        const bcrypt = require('bcryptjs');
        const rounds = Math.min(
          14,
          Math.max(10, Number.parseInt(process.env.BCRYPT_ROUNDS, 10) || 12)
        );
        const hash = await bcrypt.hash(adminPassword, rounds);
        await adapter
          .prepare(
            `INSERT INTO users (name, email, role, password_hash, is_admin)
             VALUES ('Platform Administrator', ?, 'company', ?, 1)`
          )
          .run(adminEmail, hash);
      }
    }
  },

  prepare: (sql) => poolExecutor.prepare(sql),
  get: (sql, ...params) => poolExecutor.get(sql, ...params),
  all: (sql, ...params) => poolExecutor.all(sql, ...params),
  run: (sql, ...params) => poolExecutor.run(sql, ...params),
  exec: (sql) => poolExecutor.exec(sql),

  async transaction(fn) {
    const client = await pool.connect();
    const executor = createExecutor((text, values) => client.query(text, values));
    try {
      await client.query('BEGIN');
      const result = await fn(executor);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* ignore rollback failure */
      }
      throw error;
    } finally {
      client.release();
    }
  },

  isUniqueViolation(error) {
    return Boolean(error && (error.code === '23505' || error.code === '23P01'));
  },

  async close() {
    if (!pool) return;
    const current = pool;
    pool = null;
    await current.end();
  }
};

module.exports = adapter;
