'use strict';

/*
 * Set or change the administrator login from the terminal.
 *
 *   node scripts/set-admin.js --email admin@example.com --password "long-unique-password"
 *
 * Works with both SQLite and PostgreSQL (set DATABASE_URL for Postgres).
 * The password is stored as a bcrypt hash, never in plain text. If the email
 * already belongs to an account, that account is promoted to admin and its
 * password is replaced.
 */

require('dotenv').config({ quiet: true });
const bcrypt = require('bcryptjs');
const db = require('../db');

function readArg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : '';
}

(async () => {
  const email = readArg('email').trim().toLowerCase();
  const password = readArg('password');

  if (!email || !password) {
    console.error('Usage: node scripts/set-admin.js --email admin@example.com --password "long-unique-password"');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('The password must be at least 8 characters.');
    process.exit(1);
  }

  const bcryptRounds = Math.min(
    14,
    Math.max(10, Number.parseInt(process.env.BCRYPT_ROUNDS, 10) || 12)
  );
  const passwordHash = await bcrypt.hash(password, bcryptRounds);
  const now = new Date().toISOString();

  await db.init();

  const existing = await db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    await db
      .prepare(
        'UPDATE users SET password_hash = ?, is_admin = 1, is_blocked = 0, blocked_reason = NULL, updated_at = ? WHERE id = ?'
      )
      .run(passwordHash, now, existing.id);
    console.log(`Admin credentials updated for ${email}`);
  } else {
    await db
      .prepare(
        `INSERT INTO users (name, email, role, password_hash, is_admin)
         VALUES ('Platform Administrator', ?, 'company', ?, 1)`
      )
      .run(email, passwordHash);
    console.log(`Admin account created for ${email}`);
  }

  await db.close?.();
  process.exit(0);
})().catch((error) => {
  console.error(error && error.message ? error.message : error);
  process.exit(1);
});
