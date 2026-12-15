'use strict';

/*
 * Test helper. Builds a temporary SQLite database and uses the real key-check
 * code. Prints only a small JSON result; never prints keys or record values.
 *
 * Usage: node encryption-fixture.js <db-file> <64-hex-key> <mode>
 * Modes: canary-only | encrypted-canary | encrypted-no-canary |
 *        plaintext-canary | plaintext-no-canary
 */

const file = process.argv[2];
const keyHex = process.argv[3];
const mode = process.argv[4] || 'canary-only';

if (!file || !keyHex) {
  console.error('missing arguments');
  process.exit(2);
}

process.env.DB_FILE = file;

const db = require('../../db');
const encryption = require('../../encryption');
const encryptionHealth = require('../../encryption-health');

async function main() {
  const key = Buffer.from(keyHex, 'hex');
  await db.init();

  if (mode !== 'canary-only') {
    const phoneText = '+1 555 010 2030';
    const phone = mode.startsWith('plaintext')
      ? phoneText
      : encryption.encryptValue(key, phoneText);
    const phoneHash = mode.includes('phonehash')
      ? encryption.phoneLookupHashes(key, phoneText)[0]
      : null;
    await db
      .prepare(
        `INSERT INTO users (id, name, email, role, password_hash, phone, phone_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        1,
        'Member',
        'member@test.local',
        'student',
        '$2b$10$abcdefghijklmnopqrstuv',
        phone,
        phoneHash
      );
  }

  if (mode.endsWith('no-canary')) {
    console.log(JSON.stringify({ seeded: true, canary: false }));
    return;
  }

  const result = await encryptionHealth.ensureKeyCheck(db, key);
  console.log(
    JSON.stringify({
      created: result.created,
      ok: result.ok,
      reason: result.reason,
      canary: result.canary,
      failed: result.failed
    })
  );
}

main().catch((error) => {
  // Stack only: this helper never prints keys or record values.
  console.error(error && error.stack ? error.stack : 'fixture failed');
  process.exitCode = 1;
});
