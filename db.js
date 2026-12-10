'use strict';

const databaseUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || '';
const usePostgres = Boolean(databaseUrl);

if (usePostgres) {
  module.exports = require('./db.postgres');
} else {
  const sqlite = require('./db.sqlite');

  function wrapStatement(sql) {
    return {
      get: (...params) => Promise.resolve(sqlite.prepare(sql).get(...params)),
      all: (...params) => Promise.resolve(sqlite.prepare(sql).all(...params)),
      run: (...params) => {
        const info = sqlite.prepare(sql).run(...params);
        return Promise.resolve({
          lastInsertRowid: info.lastInsertRowid,
          changes: info.changes
        });
      }
    };
  }

  const adapter = {
    init: async () => {},
    prepare: (sql) => wrapStatement(sql),
    get: (sql, ...params) => Promise.resolve(sqlite.prepare(sql).get(...params)),
    all: (sql, ...params) => Promise.resolve(sqlite.prepare(sql).all(...params)),
    run: (sql, ...params) => {
      const info = sqlite.prepare(sql).run(...params);
      return Promise.resolve({
        lastInsertRowid: info.lastInsertRowid,
        changes: info.changes
      });
    },
    exec: (sql) => {
      sqlite.exec(sql);
      return Promise.resolve();
    },
    // Execute a real transaction. The callback receives an executor with the
    // same get/all/run/exec API so callers can write driver-neutral code.
    transaction: async (fn) => {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(adapter);
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {
          /* ignore rollback failure */
        }
        throw error;
      }
    },
    dialect: 'sqlite',
    isUniqueViolation: (error) => String(error?.code || '').startsWith('SQLITE_CONSTRAINT'),
    close: async () => {},
    databaseFile: sqlite.databaseFile
  };

  module.exports = adapter;
}
