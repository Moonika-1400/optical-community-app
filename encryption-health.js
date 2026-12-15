'use strict';

/*
 * Encryption-key verification for stored data.
 *
 * - inspectKey(db, key): read-only. Checks the canary (if present) and samples
 *   encrypted values in each known column. Prints nothing.
 * - ensureKeyCheck(db, key): startup use. Verifies the canary, or bootstraps it
 *   only after the supplied key proves it can read existing encrypted data.
 *
 * No function writes record contents, and no function logs a value.
 */

const {
  KEY_CHECK_NAME,
  KEY_CHECK_PLAINTEXT,
  decryptOnce,
  encryptValue,
  isEncryptedValue,
  phoneLookupHashes
} = require('./encryption');

// Every column that can contain an enc:v1: value. Table and column names are a
// fixed list, never user input. `notifications.body` also holds plain text for
// other notification types; only encrypted values are sampled.
const ENCRYPTED_COLUMNS = [
  { table: 'users', column: 'phone' },
  { table: 'users', column: 'blocked_reason' },
  { table: 'jobs', column: 'contact_phone' },
  { table: 'users', column: 'eyeconnect_profession_other' },
  { table: 'users', column: 'eyeconnect_qualification_other' },
  { table: 'users', column: 'eyeconnect_workplace_other' },
  { table: 'users', column: 'eyeconnect_work_name' },
  { table: 'users', column: 'eyeconnect_study_college' },
  { table: 'users', column: 'eyeconnect_about' },
  { table: 'messages', column: 'body' },
  { table: 'notifications', column: 'body' }
];

const SAMPLE_LIMIT = 25;
const PHONE_HASH_LIMIT = 25;
const PREFIX_LIKE = 'enc:v1:%';
const SAMPLE_SCAN_LIMIT = 1000;
const SAMPLE_BATCH_SIZE = 100;

function quote(name) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error(`Unsafe SQL identifier: ${name}`);
  return `"${name}"`;
}

function isMissingRelation(error) {
  return /no such table|no such column|does not exist|undefined table/i.test(
    String(error && error.message ? error.message : '')
  );
}

async function readCanary(db) {
  try {
    const row = await db
      .prepare(`SELECT value FROM ${quote('app_metadata')} WHERE name = ?`)
      .get(KEY_CHECK_NAME);
    return { exists: Boolean(row), value: row ? row.value : null, tableMissing: false };
  } catch (error) {
    if (isMissingRelation(error)) {
      return { exists: false, value: null, tableMissing: true };
    }
    throw error;
  }
}

/*
 * Read up to `limit` values that match the full ciphertext structure. Rows that
 * only start with the prefix are plain text and are skipped. The scan is capped
 * so a column full of marker-like text cannot block the check.
 */
async function encryptedSampleRows(db, table, column, limit) {
  const rows = [];
  let lastId = 0;
  let scanned = 0;
  while (rows.length < limit && scanned < SAMPLE_SCAN_LIMIT) {
    const batch = await db
      .prepare(
        `SELECT id, ${quote(column)} AS value FROM ${quote(table)}
          WHERE ${quote(column)} LIKE ? AND id > ?
          ORDER BY id ASC LIMIT ?`
      )
      .all(PREFIX_LIKE, lastId, SAMPLE_BATCH_SIZE);
    if (!batch.length) break;
    for (const row of batch) {
      lastId = row.id;
      scanned += 1;
      if (isEncryptedValue(row.value)) rows.push(row);
      if (rows.length >= limit || scanned >= SAMPLE_SCAN_LIMIT) break;
    }
    if (batch.length < SAMPLE_BATCH_SIZE) break;
  }
  return rows;
}

/*
 * Read up to `limit` encrypted values per column and try the key on each.
 * A missing column (older schema) is reported as skipped, not as a failure.
 */
async function sampleColumns(db, key, limit = SAMPLE_LIMIT) {
  const results = [];
  for (const field of ENCRYPTED_COLUMNS) {
    const entry = {
      table: field.table,
      column: field.column,
      checked: 0,
      failed: 0,
      skipped: false
    };
    try {
      const rows = await encryptedSampleRows(db, field.table, field.column, limit);
      entry.checked = rows.length;
      for (const row of rows) {
        if (!decryptOnce(key, row.value).ok) entry.failed += 1;
      }
    } catch (error) {
      if (!isMissingRelation(error)) throw error;
      entry.skipped = true;
    }
    results.push(entry);
  }
  return results;
}

/*
 * phone_hash is an HMAC made with the same key, so it can verify a key even
 * when the phone itself is still plain text. Up to `limit` rows are checked.
 * A hash without a phone value cannot be verified and is only counted.
 * No phone number or hash is returned or printed.
 */
async function checkPhoneHashes(db, key, limit = PHONE_HASH_LIMIT) {
  let rows;
  try {
    rows = await db
      .prepare(
        `SELECT phone AS phone_value, phone_hash AS hash_value FROM ${quote('users')}
          WHERE phone_hash IS NOT NULL AND phone_hash <> ''
          ORDER BY id ASC LIMIT ?`
      )
      .all(limit);
  } catch (error) {
    if (!isMissingRelation(error)) throw error;
    return { checked: 0, failed: 0, unverifiable: 0, skipped: true };
  }

  let checked = 0;
  let failed = 0;
  let unverifiable = 0;
  for (const row of rows) {
    const phone = decryptOnce(key, row.phone_value);
    if (!phone.ok) {
      checked += 1;
      failed += 1;
      continue;
    }
    if (!phone.value) {
      unverifiable += 1;
      continue;
    }
    const candidates = phoneLookupHashes(key, phone.value);
    checked += 1;
    if (!candidates.includes(row.hash_value)) failed += 1;
  }
  return { checked, failed, unverifiable, skipped: false };
}

function summarize(results) {
  return results.reduce(
    (total, entry) => {
      total.checked += entry.checked;
      total.failed += entry.failed;
      return total;
    },
    { checked: 0, failed: 0 }
  );
}

// Read-only. Never inserts, updates or deletes a row.
async function inspectKey(db, key, { limit = SAMPLE_LIMIT } = {}) {
  const canary = await readCanary(db);
  let canaryState = 'missing';
  if (canary.exists) {
    const result = decryptOnce(key, canary.value);
    canaryState = result.ok && result.value === KEY_CHECK_PLAINTEXT ? 'verified' : 'mismatch';
  }
  const results = await sampleColumns(db, key, limit);
  const totals = summarize(results);
  const phoneHash = await checkPhoneHashes(db, key, limit);
  const contentOk = canaryState === 'verified' || (canaryState === 'missing' && totals.failed === 0);
  return {
    ok: contentOk && phoneHash.failed === 0,
    canary: canaryState,
    tableMissing: canary.tableMissing,
    checked: totals.checked,
    failed: totals.failed,
    results,
    phoneHash
  };
}

/*
 * Startup check.
 *
 * If the canary exists, only the canary decides. If it does not exist, the key
 * must first decrypt every sampled encrypted value before a canary is created,
 * so an incorrect key can never register itself as trusted. When no encrypted
 * data exists at all, the canary is created normally.
 */
async function ensureKeyCheck(db, key, { limit = SAMPLE_LIMIT } = {}) {
  const before = await inspectKey(db, key, { limit });
  if (before.tableMissing) {
    throw new Error('Encryption metadata table is missing. Run db:migrate first.');
  }
  if (before.canary === 'verified') {
    // The canary is the trusted key check. A phone-hash problem is reported by
    // the diagnostic but must not block a server whose key is proven correct.
    return { ...before, ok: true, created: false, reason: 'verified' };
  }
  if (before.canary === 'mismatch') {
    return { ok: false, created: false, reason: 'canary-mismatch', ...before };
  }

  // Legacy database without a canary: never trust the key until stored
  // encrypted data proves readable with it.
  if (before.failed > 0) {
    return { ok: false, created: false, reason: 'legacy-data-mismatch', ...before };
  }
  // Plain-text phones can still carry a keyed phone_hash. A wrong key fails
  // here even when no enc:v1: value exists yet.
  if (before.phoneHash && before.phoneHash.failed > 0) {
    return { ok: false, created: false, reason: 'legacy-phone-hash-mismatch', ...before };
  }

  const value = encryptValue(key, KEY_CHECK_PLAINTEXT);
  await db
    .prepare(
      // RETURNING keeps the PostgreSQL adapter from appending "RETURNING id"
      // to an INSERT on a table whose key is not called id. SQLite supports it.
      `INSERT INTO ${quote('app_metadata')} (name, value) VALUES (?, ?)
       ON CONFLICT (name) DO NOTHING
       RETURNING name`
    )
    .run(KEY_CHECK_NAME, value);

  // Re-read: another instance may have written the canary at the same time.
  const stored = await readCanary(db);
  if (stored.tableMissing || !stored.exists) {
    return { ok: false, created: false, reason: 'canary-write-failed', ...before };
  }
  const check = decryptOnce(key, stored.value);
  if (!check.ok || check.value !== KEY_CHECK_PLAINTEXT) {
    return { ok: false, created: false, reason: 'canary-conflict', ...before };
  }
  return { ok: true, created: true, reason: 'created', ...before };
}

module.exports = {
  ENCRYPTED_COLUMNS,
  PHONE_HASH_LIMIT,
  SAMPLE_LIMIT,
  checkPhoneHashes,
  encryptedSampleRows,
  ensureKeyCheck,
  inspectKey,
  readCanary,
  sampleColumns
};
