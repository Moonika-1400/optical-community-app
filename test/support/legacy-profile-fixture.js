'use strict';

/*
 * Test helper for startup encryption of the six EyeConnect profile fields.
 *
 * Creates one user with plain-text values in all six fields and a second user
 * with empty, NULL, valid ciphertext and marker-like values. A valid canary is
 * created first. Prints only a JSON summary.
 *
 * Usage: node legacy-profile-fixture.js <db-file> <64-hex-key>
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

const LEGACY = {
  eyeconnect_profession_other: 'Legacy profession other',
  eyeconnect_qualification_other: 'Legacy qualification other',
  eyeconnect_workplace_other: 'Legacy workplace other',
  eyeconnect_work_name: 'Legacy Organization',
  eyeconnect_study_college: 'Legacy College',
  eyeconnect_about: 'Legacy about text'
};

const MARKER = 'enc:v1: my own note: keep this';
const ALREADY = 'Already encrypted college';

async function main() {
  await db.init();
  const hash = bcrypt.hashSync('Password123', 10);
  const columns = [
    'id',
    'name',
    'email',
    'role',
    'password_hash',
    'eyeconnect_profession_other',
    'eyeconnect_qualification_other',
    'eyeconnect_workplace_other',
    'eyeconnect_work_name',
    'eyeconnect_study_college',
    'eyeconnect_about'
  ];

  const insert = await db.prepare(
    `INSERT INTO users (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
  );

  await insert.run(
    1,
    'Legacy Profile',
    'legacy@test.local',
    'student',
    hash,
    LEGACY.eyeconnect_profession_other,
    LEGACY.eyeconnect_qualification_other,
    LEGACY.eyeconnect_workplace_other,
    LEGACY.eyeconnect_work_name,
    LEGACY.eyeconnect_study_college,
    LEGACY.eyeconnect_about
  );

  await insert.run(
    2,
    'Edge Profile',
    'edge@test.local',
    'student',
    hash,
    '', // empty stays empty
    null, // NULL stays NULL
    encryption.encryptValue(key, ALREADY), // valid ciphertext is untouched
    MARKER, // marker-like plain text is encrypted
    null,
    '' // empty stays empty
  );

  // Canary first, so a valid ciphertext in user 2 is verified before use.
  const check = await encryptionHealth.ensureKeyCheck(db, key);
  if (!check.ok) throw new Error(`canary setup failed: ${check.reason}`);

  console.log(
    JSON.stringify({ ok: true, canary: check.created ? 'created' : 'verified' })
  );
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : 'fixture failed');
  process.exitCode = 1;
});
