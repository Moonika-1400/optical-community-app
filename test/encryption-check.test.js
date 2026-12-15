'use strict';

/*
 * Encryption key canary and diagnostic tests. They use temporary SQLite
 * databases and test-only keys. No production data or key is touched.
 */

const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const FIXTURE = path.join(__dirname, 'support', 'encryption-fixture.js');
const CHECK_SCRIPT = path.join(ROOT, 'scripts', 'check-encryption.js');
const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const PHONE = '+1 555 010 2030';

function tempDb(label) {
  return path.join(os.tmpdir(), `optical-enc-${label}-${process.pid}-${Date.now()}.db`);
}

function removeDb(file) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
      return;
    } catch (error) {
      // A just-killed child can hold the file for a moment on Windows.
      if (error.code !== 'EPERM' && error.code !== 'EBUSY') throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

function runFixture(file, key, mode) {
  return spawnSync(process.execPath, [FIXTURE, file, key, mode], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
    env: {
      ...process.env,
      APP_ENCRYPTION_KEY: '',
      DATABASE_URL: '',
      SUPABASE_DB_URL: '',
      DATABASE_MIGRATION_URL: ''
    }
  });
}

function readRows(file, sql, ...params) {
  const db = new Database(file, { readonly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

function canaryRows(file) {
  return readRows(file, 'SELECT name, value FROM app_metadata ORDER BY name');
}

function snapshot(file) {
  return {
    users: readRows(file, 'SELECT * FROM users ORDER BY id'),
    metadata: canaryRows(file),
    messages: readRows(file, 'SELECT * FROM messages ORDER BY id'),
    notifications: readRows(file, 'SELECT * FROM notifications ORDER BY id')
  };
}

function runCheck(file, key, extraEnv = {}) {
  return spawnSync(process.execPath, [CHECK_SCRIPT], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DB_FILE: file,
      APP_ENCRYPTION_KEY: key,
      DATABASE_URL: '',
      SUPABASE_DB_URL: '',
      DATABASE_MIGRATION_URL: '',
      ...extraEnv
    }
  });
}

function assertNoSecrets(output, keys = [KEY_A, KEY_B]) {
  for (const key of keys) assert.equal(output.includes(key), false, 'output contains a key');
  assert.equal(output.includes('enc:v1:'), false, 'output contains ciphertext');
  assert.equal(output.includes('5550102030'), false, 'output contains a phone number');
  assert.equal(output.includes('member@test.local'), false, 'output contains an email');
}

test('first initialization creates exactly one canary', () => {
  const file = tempDb('first');
  try {
    const result = runFixture(file, KEY_A, 'canary-only');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"created":true/);
    assert.equal(canaryRows(file).length, 1);
  } finally {
    removeDb(file);
  }
});

test('restart with the same key succeeds and keeps one canary', () => {
  const file = tempDb('restart');
  try {
    assert.equal(runFixture(file, KEY_A, 'canary-only').status, 0);
    const before = canaryRows(file);
    const second = runFixture(file, KEY_A, 'canary-only');
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /"created":false/);
    assert.match(second.stdout, /"reason":"verified"/);
    assert.deepEqual(canaryRows(file), before);
  } finally {
    removeDb(file);
  }
});

test('a different valid-format key does not overwrite the canary', () => {
  const file = tempDb('other');
  try {
    assert.equal(runFixture(file, KEY_A, 'canary-only').status, 0);
    const before = canaryRows(file);
    const result = runFixture(file, KEY_B, 'canary-only');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"ok":false/);
    assert.match(result.stdout, /"reason":"canary-mismatch"/);
    assert.deepEqual(canaryRows(file), before);
  } finally {
    removeDb(file);
  }
});

test('legacy encrypted data with a wrong key never gets a trusted canary', () => {
  const file = tempDb('legacy-wrong');
  try {
    assert.equal(runFixture(file, KEY_A, 'encrypted-no-canary').status, 0);
    const result = runFixture(file, KEY_B, 'canary-only');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"ok":false/);
    assert.match(result.stdout, /"reason":"legacy-data-mismatch"/);
    assert.equal(canaryRows(file).length, 0);
  } finally {
    removeDb(file);
  }
});

test('legacy database with no encrypted data initializes safely', () => {
  const file = tempDb('legacy-plain');
  try {
    const result = runFixture(file, KEY_A, 'plaintext-canary');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"created":true/);
    assert.equal(canaryRows(file).length, 1);
    const rows = readRows(file, 'SELECT phone FROM users ORDER BY id');
    assert.equal(rows[0].phone, PHONE, 'plain text row is left unchanged');
  } finally {
    removeDb(file);
  }
});

test('legacy plain-text phone hashes reject a wrong key', () => {
  const file = tempDb('phonehash-wrong');
  try {
    assert.equal(runFixture(file, KEY_A, 'plaintext-phonehash-no-canary').status, 0);
    const result = runFixture(file, KEY_B, 'canary-only');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"reason":"legacy-phone-hash-mismatch"/);
    assert.equal(canaryRows(file).length, 0);
  } finally {
    removeDb(file);
  }
});

test('legacy plain-text phone hashes accept the right key', () => {
  const file = tempDb('phonehash-right');
  try {
    assert.equal(runFixture(file, KEY_A, 'plaintext-phonehash-no-canary').status, 0);
    const result = runFixture(file, KEY_A, 'canary-only');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"created":true/);
    assert.equal(canaryRows(file).length, 1);
  } finally {
    removeDb(file);
  }
});

test('production startup with a different key stops before listening', () => {
  const file = tempDb('prod');
  try {
    assert.equal(runFixture(file, KEY_A, 'encrypted-canary').status, 0);
    const before = canaryRows(file);
    const result = spawnSync(process.execPath, [path.join(ROOT, 'server.js')], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: '3199',
        APP_ORIGIN: 'https://example.test',
        APP_ENCRYPTION_KEY: KEY_B,
        DATABASE_URL: '',
        SUPABASE_DB_URL: '',
        DATABASE_MIGRATION_URL: '',
        DB_FILE: file
      }
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const output = result.stdout + result.stderr;
    assert.match(output, /Encryption key check failed/);
    assertNoSecrets(output);
    assert.deepEqual(canaryRows(file), before);
  } finally {
    removeDb(file);
  }
});

test('development warns on a mismatch, keeps running, and writes no canary', async () => {
  const file = tempDb('dev-wrong');
  const { spawn } = require('node:child_process');
  let child = null;
  try {
    assert.equal(runFixture(file, KEY_A, 'encrypted-no-canary').status, 0);
    let output = '';
    child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: '3217',
        APP_ORIGIN: 'http://127.0.0.1:3217',
        APP_ENCRYPTION_KEY: KEY_B,
        DATABASE_URL: '',
        SUPABASE_DB_URL: '',
        DATABASE_MIGRATION_URL: '',
        DB_FILE: file
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout.on('data', (chunk) => { output += chunk.toString(); });
    child.stderr.on('data', (chunk) => { output += chunk.toString(); });

    let health = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      try {
        health = await fetch('http://127.0.0.1:3217/api/health');
        break;
      } catch {
        /* server is still starting */
      }
    }
    assert.ok(health, `server did not start: ${output}`);
    assert.equal(health.status, 200);
    assert.match(output, /Encryption key check failed/);
    assertNoSecrets(output);
    assert.equal(canaryRows(file).length, 0, 'no trusted canary was created');
  } finally {
    if (child) {
      child.kill('SIGKILL');
      await new Promise((resolve) => {
        child.once('exit', resolve);
        setTimeout(resolve, 3000);
      });
    }
    removeDb(file);
  }
});

test('diagnostic verifies the canary and samples, and prints counts only', () => {
  const file = tempDb('check-ok');
  try {
    assert.equal(runFixture(file, KEY_A, 'encrypted-canary').status, 0);
    const result = runCheck(file, KEY_A);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /canary: verified/);
    assert.match(result.stdout, /users\.phone: checked=1 failed=0/);
    assert.match(result.stdout, /result: OK/);
    assertNoSecrets(result.stdout + result.stderr);
  } finally {
    removeDb(file);
  }
});

test('diagnostic exits nonzero on a key mismatch and changes nothing', () => {
  const file = tempDb('check-bad');
  try {
    assert.equal(runFixture(file, KEY_A, 'encrypted-canary').status, 0);
    const before = snapshot(file);
    const result = runCheck(file, KEY_B);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /canary: FAILED/);
    assert.match(result.stdout, /users\.phone: checked=1 failed=1/);
    assertNoSecrets(result.stdout + result.stderr);
    assert.deepEqual(snapshot(file), before);
  } finally {
    removeDb(file);
  }
});

test('diagnostic checks phone hashes and reports only counts', () => {
  const file = tempDb('phonehash-check');
  try {
    assert.equal(runFixture(file, KEY_A, 'plaintext-phonehash-canary').status, 0);
    const right = runCheck(file, KEY_A);
    assert.equal(right.status, 0, right.stdout + right.stderr);
    assert.match(right.stdout, /users\.phone_hash: checked=1 failed=0 unverifiable=0/);
    const wrong = runCheck(file, KEY_B);
    assert.equal(wrong.status, 1, wrong.stdout + wrong.stderr);
    assert.match(wrong.stdout, /users\.phone_hash: checked=1 failed=1/);
    assertNoSecrets(wrong.stdout + wrong.stderr);
  } finally {
    removeDb(file);
  }
});

test('diagnostic does not create schema in an empty SQLite database', () => {
  const file = tempDb('empty');
  try {
    new Database(file).close();
    const result = runCheck(file, KEY_A);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, /Encryption metadata table is missing/);
    const tables = readRows(
      file,
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
    );
    assert.deepEqual(tables, [], 'read-only check created no tables');
  } finally {
    removeDb(file);
  }
});

test('diagnostic reports a missing canary without creating one', () => {
  const file = tempDb('check-missing');
  try {
    assert.equal(runFixture(file, KEY_A, 'encrypted-no-canary').status, 0);
    const result = runCheck(file, KEY_A);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /canary: not initialized/);
    assert.match(result.stdout, /result: OK, but the canary is not initialized/);
    assert.equal(canaryRows(file).length, 0);
    assertNoSecrets(result.stdout + result.stderr);
  } finally {
    removeDb(file);
  }
});

test('diagnostic without a key exits nonzero without printing anything secret', () => {
  const file = tempDb('check-nokey');
  try {
    assert.equal(runFixture(file, KEY_A, 'canary-only').status, 0);
    const result = runCheck(file, '', { NODE_ENV: 'production' });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const output = result.stdout + result.stderr;
    assert.match(output, /APP_ENCRYPTION_KEY is required/);
    assertNoSecrets(output);
  } finally {
    removeDb(file);
  }
});
