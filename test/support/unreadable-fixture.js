'use strict';

/*
 * Test helper. Builds a temporary SQLite database with:
 * - a valid encryption canary;
 * - valid encrypted, corrupted encrypted and legacy plain-text messages;
 * - valid, corrupted and plain-text notifications;
 * - two conversations, one with a corrupted last message.
 *
 * Prints only a JSON summary. No key, phone number or message content is printed.
 *
 * Usage: node unreadable-fixture.js <db-file> <64-hex-key>
 */

const file = process.argv[2];
const keyHex = process.argv[3];
if (!file || !keyHex) {
  console.error('missing arguments');
  process.exit(2);
}

process.env.DB_FILE = file;
delete process.env.ADMIN_EMAIL;
delete process.env.ADMIN_PASSWORD;

const bcrypt = require('bcryptjs');
const db = require('../../db');
const encryption = require('../../encryption');
const encryptionHealth = require('../../encryption-health');

const key = Buffer.from(keyHex, 'hex');
const CORRUPT = `enc:v1:${'00'.repeat(12)}:${'00'.repeat(16)}:deadbeef`;

async function main() {
  await db.init();
  const hash = bcrypt.hashSync('Password123', 10);

  const insertUser = await db.prepare(
    `INSERT INTO users (id, name, email, role, password_hash, phone)
     VALUES (?, ?, ?, 'student', ?, NULL)`
  );
  await insertUser.run(1, 'Owner', 'owner@test.local', hash);
  await insertUser.run(2, 'Member', 'member@test.local', hash);
  await insertUser.run(3, 'Outsider', 'outsider@test.local', hash);

  await db
    .prepare(
      `INSERT INTO conversations (id, type, title, created_by, created_at, updated_at)
       VALUES (?, 'direct', NULL, ?, ?, ?)`
    )
    .run(1, 1, '2026-01-01 09:00:00', '2026-01-01 10:03:00');
  await db
    .prepare(
      `INSERT INTO conversations (id, type, title, created_by, created_at, updated_at)
       VALUES (?, 'direct', NULL, ?, ?, ?)`
    )
    .run(2, 1, '2026-01-01 08:00:00', '2026-01-01 10:04:00');
  await db
    .prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)')
    .run(1, 1);
  await db
    .prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)')
    .run(1, 2);
  await db
    .prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)')
    .run(2, 1);
  await db
    .prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)')
    .run(2, 3);

  // Create the canary while no encrypted message exists yet, so the one
  // corrupted row below cannot block this fixture's one-time bootstrap.
  const check = await encryptionHealth.ensureKeyCheck(db, key);
  if (!check.ok) throw new Error(`canary setup failed: ${check.reason}`);

  const insertMessage = await db.prepare(
    `INSERT INTO messages (id, conversation_id, user_id, body, created_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  await insertMessage.run(1, 1, 2, encryption.encryptValue(key, 'Valid message one'), '2026-01-01 10:00:00');
  await insertMessage.run(2, 1, 2, CORRUPT, '2026-01-01 10:01:00');
  await insertMessage.run(3, 1, 2, 'Legacy plain text', '2026-01-01 10:02:00');
  await insertMessage.run(4, 1, 2, encryption.encryptValue(key, 'Valid message two'), '2026-01-01 10:03:00');
  await insertMessage.run(5, 2, 3, CORRUPT, '2026-01-01 10:04:00');

  const insertNotification = await db.prepare(
    `INSERT INTO notifications (id, user_id, actor_id, type, title, body, link, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  await insertNotification.run(1, 1, 2, 'message', 'Encrypted notice', encryption.encryptValue(key, 'Encrypted notice body'), '/messages', 0, '2026-01-01 09:00:00');
  await insertNotification.run(2, 1, 2, 'message', 'Corrupt notice', CORRUPT, '/messages', 1, '2026-01-01 09:01:00');
  await insertNotification.run(3, 1, 2, 'system', 'Legacy notice', 'Legacy notice body', '/home', 0, '2026-01-01 09:02:00');
  await insertNotification.run(4, 1, 2, 'system', 'Read notice', 'Read notice body', '/home', 1, '2026-01-01 09:03:00');

  console.log(JSON.stringify({ ok: true, canary: check.created ? 'created' : 'verified' }));
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : 'fixture failed');
  process.exitCode = 1;
});
