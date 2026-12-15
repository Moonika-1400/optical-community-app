'use strict';

/*
 * Test helper for encryption-marker validation.
 *
 * Creates a temporary SQLite database with:
 * - a valid canary;
 * - a legacy plain-text message that starts with "enc:v1:";
 * - a real encrypted message;
 * - an administrator moderation note that starts with "enc:v1:".
 *
 * Prints only a JSON summary. No key or message content is printed.
 *
 * Usage: node marker-fixture.js <db-file> <64-hex-key>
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
const LEGACY_MARKER = 'enc:v1: legacy message text: keep exactly';
const NOTE_MARKER = 'enc:v1: moderation note from before the fix';

async function main() {
  await db.init();
  const hash = bcrypt.hashSync('Password123', 10);

  const insertUser = await db.prepare(
    `INSERT INTO users (id, name, email, role, password_hash, is_admin, blocked_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  await insertUser.run(1, 'Owner', 'owner@test.local', 'student', hash, 0, null);
  await insertUser.run(2, 'Member', 'member@test.local', 'student', hash, 0, null);
  await insertUser.run(3, 'Admin', 'admin@test.local', 'company', hash, 1, NOTE_MARKER);

  await db
    .prepare(
      `INSERT INTO conversations (id, type, title, created_by, created_at, updated_at)
       VALUES (1, 'direct', NULL, 1, '2026-01-01 09:00:00', '2026-01-01 09:00:00')`
    )
    .run();
  await db
    .prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (1, 1)')
    .run();
  await db
    .prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (1, 2)')
    .run();

  // Create the canary before any real ciphertext exists.
  const check = await encryptionHealth.ensureKeyCheck(db, key);
  if (!check.ok) throw new Error(`canary setup failed: ${check.reason}`);

  const insertMessage = await db.prepare(
    `INSERT INTO messages (id, conversation_id, user_id, body, created_at)
     VALUES (?, 1, 2, ?, ?)`
  );
  await insertMessage.run(1, LEGACY_MARKER, '2026-01-01 09:10:00');
  await insertMessage.run(
    2,
    encryption.encryptValue(key, 'Existing encrypted message'),
    '2026-01-01 09:11:00'
  );

  console.log(JSON.stringify({ ok: true, canary: check.created ? 'created' : 'verified' }));
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : 'fixture failed');
  process.exitCode = 1;
});
