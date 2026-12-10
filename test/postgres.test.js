'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { compileSql, buildValues } = require('../db.postgres.sql');

test('PostgreSQL placeholder compiler: positional parameters', () => {
  const { text, slots } = compileSql('SELECT * FROM users WHERE id = ? AND email = ?');
  assert.equal(text, 'SELECT * FROM users WHERE id = $1 AND email = $2');
  assert.deepEqual(buildValues(slots, [7, 'a@b.test']), [7, 'a@b.test']);
});

test('PostgreSQL placeholder compiler: named parameters are reused once', () => {
  const { text, slots } = compileSql(
    'SELECT * FROM users WHERE name LIKE @query OR email LIKE @query OR role = @role'
  );
  assert.equal(
    text,
    'SELECT * FROM users WHERE name LIKE $1 OR email LIKE $1 OR role = $2'
  );
  assert.deepEqual(buildValues(slots, [{ query: '%ann%', role: 'company' }]), [
    '%ann%',
    'company'
  ]);
});

test('PostgreSQL placeholder compiler: string literals, casts and comments are untouched', () => {
  const sql = `SELECT '? @notparam :: int' AS literal, created_at::text
    -- ? @inside
    FROM users /* ? :also */ WHERE id = ?`;
  const { text } = compileSql(sql);
  assert.ok(text.includes("'? @notparam :: int'"));
  assert.ok(text.includes('created_at::text'));
  assert.ok(text.includes('-- ? @inside'));
  assert.match(text, /id = \$1/);
});

test('PostgreSQL parameter binding: arrays and objects', () => {
  const positional = compileSql('SELECT * FROM posts WHERE user_id = ? AND id < ?');
  assert.deepEqual(buildValues(positional.slots, [[3, 99]]), [3, 99]);

  const named = compileSql('SELECT * FROM posts WHERE user_id = @author');
  assert.deepEqual(buildValues(named.slots, [{ author: 42 }]), [42]);
});

test('PostgreSQL parameter binding: missing named parameter fails clearly', () => {
  const { slots } = compileSql('SELECT * FROM posts WHERE user_id = @author');
  assert.throws(() => buildValues(slots, [{}]), /Missing named SQL parameter @author/);
});

const liveUrl = process.env.TEST_DATABASE_URL;

test(
  'live PostgreSQL: migrations create the full schema',
  { skip: !liveUrl },
  async () => {
    const root = path.join(__dirname, '..');
    const migration = spawnSync(process.execPath, ['scripts/migrate.js'], {
      cwd: root,
      env: {
        ...process.env,
        DATABASE_MIGRATION_URL: liveUrl,
        DATABASE_URL: ''
      },
      encoding: 'utf8'
    });
    assert.equal(migration.status, 0, migration.stderr || migration.stdout);

    const { Client } = require('pg');
    const { sslFor } = require('../scripts/pg-config');
    const client = new Client({ connectionString: liveUrl, ssl: sslFor(liveUrl) });
    await client.connect();
    try {
      const tables = await client.query(
        "SELECT COUNT(DISTINCT table_name)::int AS count FROM information_schema.tables WHERE table_schema = 'public'"
      );
      assert.ok(tables.rows[0].count >= 27, `expected at least 27 tables, got ${tables.rows[0].count}`);
      const users = await client.query(
        "SELECT COUNT(*)::int AS count FROM information_schema.columns WHERE table_name = 'users'"
      );
      assert.ok(users.rows[0].count >= 24);
    } finally {
      await client.end();
    }
  }
);
