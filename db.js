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
    transaction: (fn) => sqlite.transaction(fn),
    databaseFile: sqlite.databaseFile
  };

  module.exports = adapter;
}
