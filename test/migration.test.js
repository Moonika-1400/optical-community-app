'use strict';

/*
 * Migration-integrity tests that need no PostgreSQL server.
 *
 * They cover the table lists, parent-before-child ordering, older SQLite
 * backups, conflict classification and exact row comparison. The live import
 * and sequence behaviour are exercised only with a disposable PostgreSQL
 * database (see TEST_DATABASE_URL in test/postgres.test.js).
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const importer = require('../scripts/import-sqlite');
const verifier = require('../scripts/verify-migration');

const NEW_TABLES = ['activity_events', 'job_requirements', 'job_application_answers'];

function tempFile(name) {
  return path.join(os.tmpdir(), `optical-${name}-${process.pid}-${Date.now()}.db`);
}

test('both scripts list the three mentor tables', () => {
  for (const table of NEW_TABLES) {
    assert.ok(importer.TABLES.includes(table), `importer missing ${table}`);
    assert.ok(verifier.TABLES.includes(table), `verifier missing ${table}`);
  }
  assert.deepEqual(importer.TABLES, verifier.TABLES);
  assert.deepEqual(importer.ALL_TABLES, importer.TABLES.concat(['sessions']));
});

test('import order puts every parent before its child', () => {
  const file = tempFile('order');
  process.env.DB_FILE = file;
  const db = require('../db.sqlite.js');
  try {
    const position = new Map(importer.TABLES.map((table, index) => [table, index]));
    for (const table of importer.TABLES) {
      const parents = db.prepare(`PRAGMA foreign_key_list(${table})`).all();
      for (const parent of parents) {
        if (parent.table === table) continue; // self reference is handled in code
        assert.ok(position.has(parent.table), `${table} parent ${parent.table} not imported`);
        assert.ok(
          position.get(parent.table) < position.get(table),
          `${parent.table} must come before ${table}`
        );
      }
    }
  } finally {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
  }
});

test('an older SQLite backup without the new tables is reported, not fatal', () => {
  const Database = require('better-sqlite3');
  const file = tempFile('old');
  const db = new Database(file);
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
    CREATE TABLE jobs (id INTEGER PRIMARY KEY, title TEXT);
    CREATE TABLE job_applications (id INTEGER PRIMARY KEY, job_id INTEGER);
  `);
  try {
    assert.equal(importer.sourceTableExists(db, 'users'), true);
    for (const table of NEW_TABLES) {
      assert.equal(importer.sourceTableExists(db, table), false);
      assert.equal(verifier.sourceTableExists(db, table), false);
    }
  } finally {
    db.close();
    fs.rmSync(file, { force: true });
  }
});

test('quote() accepts table identifiers and rejects anything else', () => {
  assert.equal(importer.quote('job_requirements'), '"job_requirements"');
  assert.throws(() => importer.quote('users; DROP TABLE users'), /Unsafe/);
});

test('exact row comparison reports the id and column, never the value', () => {
  const columns = ['id', 'label', 'position'];
  const source = [{ id: 1, label: 'Degree', position: 0 }];
  assert.equal(verifier.compareRows(source, [{ id: 1, label: 'Degree', position: 0 }], columns), null);
  const changed = verifier.compareRows(
    source,
    [{ id: 1, label: 'Other', position: 0 }],
    columns
  );
  assert.deepEqual(changed, { id: 1, reason: 'column label differs' });
  assert.equal(changed.reason.includes('Other'), false);
  assert.deepEqual(verifier.compareRows([], [{ id: 4 }], columns), {
    id: 4,
    reason: 'extra destination row'
  });
  assert.deepEqual(verifier.compareRows(source, [], columns), {
    id: 1,
    reason: 'missing destination row'
  });
});

test('id strategy: serial, identity and non-sequence ids', async () => {
  const cases = [
    [{ is_identity: 'YES', column_default: null }, true],
    [{ is_identity: 'NO', column_default: "nextval('users_id_seq'::regclass)" }, true],
    [{ is_identity: 'NO', column_default: null }, false]
  ];
  for (const [column, expected] of cases) {
    const client = { async query() { return { rows: [column] }; } };
    const strategy = await importer.idStrategy(client, 'users');
    assert.equal(strategy.usesSequence, expected);
  }
  const missing = { async query() { return { rows: [] }; } };
  await assert.rejects(() => importer.idStrategy(missing, 'users'), /no id column/);
});

function queueClient(responses) {
  const calls = [];
  return {
    calls,
    async query(text) {
      calls.push(text);
      if (!responses.length) throw new Error(`Unexpected query: ${text}`);
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return next;
    }
  };
}

test('conflict: a destination-only row aborts', async () => {
  const client = queueClient([
    { rows: [{ count: 1, first_id: 7 }] }
  ]);
  await assert.rejects(
    () => importer.detectConflicts(client, 'users', ['id', 'email']),
    (error) => {
      assert.equal(error.name, 'MigrationConflictError');
      assert.equal(error.table, 'users');
      assert.equal(error.conflictType, 'destination-only row');
      assert.match(error.message, /No data was written/);
      return true;
    }
  );
});

test('conflict: same id with different content aborts without values', async () => {
  const client = queueClient([
    { rows: [{ count: 0 }] },
    { rows: [{ type: 'PRIMARY KEY', name: 'users_pkey', columns: ['id'] }] },
    { rows: [{ count: 1, first_id: 2 }] }
  ]);
  await assert.rejects(
    () => importer.detectConflicts(client, 'users', ['id', 'email']),
    (error) => {
      assert.equal(error.conflictType, 'same id with different content');
      assert.equal(error.detail.firstId, 2);
      assert.equal(error.message.includes('secret@test.local'), false);
      return true;
    }
  );
});

test('conflict: a unique key used by another id aborts and names the key', async () => {
  const client = queueClient([
    { rows: [{ count: 0 }] },
    {
      rows: [
        { type: 'PRIMARY KEY', name: 'users_pkey', columns: ['id'] },
        { type: 'UNIQUE', name: 'users_email_key', columns: ['email'] }
      ]
    },
    { rows: [{ count: 1 }] }
  ]);
  await assert.rejects(
    () => importer.detectConflicts(client, 'users', ['id', 'email']),
    (error) => {
      assert.equal(error.conflictType, 'unique key used by another id');
      assert.equal(error.detail.constraint, 'users_email_key');
      return true;
    }
  );
});

test('no conflict returns normally and checks unique keys before content', async () => {
  const client = queueClient([
    { rows: [{ count: 0 }] },
    {
      rows: [
        { type: 'PRIMARY KEY', name: 'activity_events_pkey', columns: ['id'] },
        { type: 'UNIQUE', name: 'activity_events_target', columns: ['target_type', 'target_id'] }
      ]
    },
    { rows: [{ count: 0 }] },
    { rows: [{ count: 0 }] }
  ]);
  await importer.detectConflicts(client, 'activity_events', [
    'id',
    'user_id',
    'action',
    'target_type',
    'target_id'
  ]);
  assert.equal(client.calls.length, 4);
});

test('unique key columns missing from the source are skipped safely', async () => {
  const client = queueClient([
    { rows: [{ count: 0 }] },
    {
      rows: [{ type: 'UNIQUE', name: 'users_phone_hash_key', columns: ['phone_hash'] }]
    },
    { rows: [{ count: 0 }] }
  ]);
  await importer.detectConflicts(client, 'users', ['id', 'email']);
  assert.equal(client.calls.length, 3);
});
