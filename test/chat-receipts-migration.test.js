'use strict';

/*
 * P1 Stage 1: SQLite upgrade test for existing databases.
 * Builds a database with the pre-receipt chat schema, opens it through the app
 * schema upgrade, and checks the columns and the conservative backfill.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const Database = require('better-sqlite3');

const ROOT = path.resolve(__dirname, '..');
const DB_MODULE = path.join(ROOT, 'db.sqlite.js');

test('existing SQLite database gains receipt columns with a safe backfill', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-receipts-migration-'));
  const file = path.join(dir, 'legacy.db');

  const legacy = new Database(file);
  legacy.exec(`
    CREATE TABLE conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      title TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE conversation_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      last_read_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(conversation_id, user_id)
    );
    CREATE TABLE messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      attachment_path TEXT,
      attachment_type TEXT,
      attachment_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    INSERT INTO conversations (id, type) VALUES (1, 'direct');
    INSERT INTO conversation_members (conversation_id, user_id, last_read_at)
      VALUES (1, 1, '2026-01-01T10:05:00.000Z');
    INSERT INTO conversation_members (conversation_id, user_id, last_read_at)
      VALUES (1, 2, NULL);
    INSERT INTO messages (conversation_id, user_id, body, created_at) VALUES
      (1, 2, 'first',  '2026-01-01 10:00:00'),
      (1, 2, 'second', '2026-01-01 10:05:00'),
      (1, 2, 'third',  '2026-01-01 10:10:00');
  `);
  legacy.close();

  process.env.DB_FILE = file;
  const first = require(DB_MODULE);
  const columns = first
    .prepare('PRAGMA table_info(conversation_members)')
    .all()
    .map((column) => column.name);
  assert.ok(columns.includes('last_delivered_message_id'));
  assert.ok(columns.includes('last_read_message_id'));

  const rows = first
    .prepare(
      `SELECT user_id, last_read_at, last_delivered_message_id, last_read_message_id
       FROM conversation_members ORDER BY user_id`
    )
    .all();
  assert.equal(rows[0].last_delivered_message_id, 3, 'old history is delivered');
  assert.equal(rows[0].last_read_message_id, 1, 'only messages strictly before last_read_at are read');
  assert.equal(rows[1].last_delivered_message_id, 3);
  assert.equal(rows[1].last_read_message_id, null, 'no read state without evidence');
  first.close();

  // A second start must not change the backfilled values.
  delete require.cache[require.resolve(DB_MODULE)];
  const second = require(DB_MODULE);
  const again = second
    .prepare('SELECT user_id, last_delivered_message_id, last_read_message_id FROM conversation_members ORDER BY user_id')
    .all();
  assert.deepEqual(
    again.map((row) => [row.user_id, row.last_delivered_message_id, row.last_read_message_id]),
    [[1, 3, 1], [2, 3, null]]
  );
  second.close();

  delete require.cache[require.resolve(DB_MODULE)];
  fs.rmSync(dir, { recursive: true, force: true });
});
