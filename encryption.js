'use strict';

/*
 * Shared encryption-key handling and AES-256-GCM field helpers.
 *
 * The server and the read-only diagnostic command use this module, so key
 * parsing and decryption behave the same in both places. No function prints or
 * returns the key.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ENCRYPTION_PREFIX = 'enc:v1:';

// Fixed, non-sensitive value stored encrypted in app_metadata. A key that can
// decrypt it is the key that created it.
const KEY_CHECK_NAME = 'encryption_key_check';
const KEY_CHECK_PLAINTEXT = 'optical-community-encryption-key-check:v1';

function parseEncryptionKey(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  let key = null;
  try {
    key = /^[a-f0-9]{64}$/i.test(value)
      ? Buffer.from(value, 'hex')
      : Buffer.from(value, 'base64');
  } catch {
    key = null;
  }
  return key && key.length === 32 ? key : null;
}

function localEncryptionKeyFile() {
  const configured = String(process.env.DB_FILE || '').trim();
  const baseDir =
    configured && configured !== ':memory:'
      ? path.dirname(path.resolve(process.cwd(), configured))
      : __dirname;
  return path.join(baseDir, '.app-encryption-key');
}

function loadOrCreateLocalEncryptionKey() {
  const file = localEncryptionKeyFile();
  try {
    if (fs.existsSync(file)) {
      const stored = parseEncryptionKey(fs.readFileSync(file, 'utf8'));
      if (stored) return { key: stored, file, created: false };
    }
    const key = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, key.toString('hex'), { mode: 0o600 });
    return { key, file, created: true };
  } catch {
    throw new Error('Could not read or create the local development encryption key.');
  }
}

/*
 * Resolve the key the same way the server always has.
 * - production: environment variable only, no fallback.
 * - development: environment variable, else a local key file.
 * createLocal=false never writes a key file (used by the diagnostic command).
 */
function loadEncryptionKey({ production = false, createLocal = true } = {}) {
  const raw = String(process.env.APP_ENCRYPTION_KEY || '').trim();
  const configuredKey = parseEncryptionKey(raw);
  const warnings = [];

  if (configuredKey) {
    return { key: configuredKey, source: 'env', warnings, error: null };
  }

  if (production) {
    return {
      key: null,
      source: null,
      warnings,
      error: new Error(
        'APP_ENCRYPTION_KEY is required in production. Set a 32-byte key as 64 hex characters or base64. The server will not start without it.'
      )
    };
  }

  if (raw) {
    warnings.push(
      'APP_ENCRYPTION_KEY is invalid. Use 32 bytes as 64 hex characters or base64. A local development key will be used instead.'
    );
  }

  if (!createLocal) {
    return {
      key: null,
      source: null,
      warnings,
      error: new Error('APP_ENCRYPTION_KEY is not set and no local key was created.')
    };
  }

  try {
    const local = loadOrCreateLocalEncryptionKey();
    if (local.created) {
      warnings.push(`No APP_ENCRYPTION_KEY set. Created a local development key at ${local.file}.`);
    }
    return { key: local.key, source: 'local', warnings, error: null };
  } catch (error) {
    return { key: null, source: null, warnings, error };
  }
}

// The complete structure produced by encryptValue below:
//   enc:v1:<iv 12 bytes hex>:<tag 16 bytes hex>:<ciphertext hex>
// IV = 24 lowercase hex characters, tag = 32, payload = whole bytes (even
// length, at least one byte). Text that only starts with "enc:v1:" is ordinary
// plain text and must not be mistaken for ciphertext.
const ENCRYPTED_VALUE_PATTERN = /^enc:v1:[0-9a-f]{24}:[0-9a-f]{32}:(?:[0-9a-f]{2})+$/;

function isEncryptedValue(value) {
  return typeof value === 'string' && ENCRYPTED_VALUE_PATTERN.test(value);
}

function encryptValue(key, value) {
  if (value === null || value === undefined) return value;
  const text = String(value);
  if (!text || !key || isEncryptedValue(text)) return text;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENCRYPTION_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

/*
 * Returns { ok, value } and never throws. Plain text passes through unchanged.
 * This is the one place a decryption failure becomes a boolean.
 */
function decryptOnce(key, value) {
  if (value === null || value === undefined) return { ok: true, value };
  const text = String(value);
  if (!isEncryptedValue(text)) return { ok: true, value: text };
  if (!key) return { ok: false, value: null };
  const parts = text.slice(ENCRYPTION_PREFIX.length).split(':');
  if (parts.length !== 3) return { ok: false, value: null };
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const payload = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return {
      ok: true,
      value: Buffer.concat([decipher.update(payload), decipher.final()]).toString('utf8')
    };
  } catch {
    return { ok: false, value: null };
  }
}

// Lenient helper used by field reads: a failure becomes an empty string, as
// before. The diagnostic and the key check use decryptOnce instead.
function decryptValue(key, value) {
  const result = decryptOnce(key, value);
  return result.ok ? result.value : '';
}

function digitsOf(value) {
  return String(value || '').replace(/\D/g, '');
}

// One-way lookup value for mobile-number sign-in. The phone number itself stays
// encrypted; this HMAC only lets the server confirm an exact match.
function phoneLookupHash(key, phone) {
  const digits = digitsOf(phone);
  if (!digits || !key) return null;
  return crypto.createHmac('sha256', key).update(digits).digest('hex');
}

// A member may type the same mobile number with a country code, a leading zero
// or neither. Every common form is checked, so the number always finds the
// account that was created with a different form of the same number.
function phoneLookupHashes(key, phone) {
  const digits = digitsOf(phone);
  if (!digits) return [];
  const local = digits.replace(/^0+/, '');
  const forms = new Set([digits, local]);
  if (local.length === 10) forms.add(`91${local}`);
  if (local.length === 12 && local.startsWith('91')) forms.add(local.slice(2));
  return [...forms].filter(Boolean).map((form) => phoneLookupHash(key, form));
}

// Strict helper used for message content: a failure throws.
function decryptMessageValue(key, value) {
  const result = decryptOnce(key, value);
  if (!result.ok) throw new Error('MESSAGE_DECRYPTION_FAILED');
  return result.value;
}

module.exports = {
  ENCRYPTION_PREFIX,
  KEY_CHECK_NAME,
  KEY_CHECK_PLAINTEXT,
  decryptMessageValue,
  decryptOnce,
  decryptValue,
  encryptValue,
  isEncryptedValue,
  loadEncryptionKey,
  parseEncryptionKey,
  phoneLookupHash,
  phoneLookupHashes
};
