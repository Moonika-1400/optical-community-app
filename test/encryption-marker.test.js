'use strict';

/*
 * Encryption-marker validation tests. Temporary SQLite databases and a
 * test-only key are used. No production resource is touched.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');

const {
  decryptOnce,
  decryptValue,
  encryptValue,
  isEncryptedValue
} = require('../encryption');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const FIXTURE = path.join(__dirname, 'support', 'marker-fixture.js');
const KEY_HEX = 'a'.repeat(64);
const KEY = Buffer.from(KEY_HEX, 'hex');
const OTHER_KEY = Buffer.from('b'.repeat(64), 'hex');
const DB_FILE = path.join(
  os.tmpdir(),
  `optical-marker-${process.pid}-${Date.now()}.db`
);
const LEGACY_MARKER = 'enc:v1: legacy message text: keep exactly';
const NEW_MARKER = 'enc:v1: my own words: colons and all';
const NOTE_MARKER = 'enc:v1: moderation note from before the fix';

let child = null;
let baseUrl = '';
let serverOutput = '';
const leaked = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getFreePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function startServer() {
  const port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'test',
      DATABASE_URL: '',
      SUPABASE_DB_URL: '',
      DATABASE_MIGRATION_URL: '',
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      DB_FILE,
      UPLOAD_DIR: path.join(path.dirname(DB_FILE), 'marker-uploads'),
      APP_ORIGIN: baseUrl,
      APP_ENCRYPTION_KEY: KEY_HEX
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on('data', (chunk) => { serverOutput += chunk.toString(); });

  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited.\n${serverOutput}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      /* still starting */
    }
    await sleep(100);
  }
  throw new Error(`Server did not become ready.\n${serverOutput}`);
}

async function stopServer() {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await Promise.race([exited, sleep(5000)]);
  if (child.exitCode === null) {
    child.kill('SIGKILL');
    await Promise.race([exited, sleep(2000)]);
  }
}

function removeDb() {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_FILE + suffix, { force: true });
  fs.rmSync(path.join(path.dirname(DB_FILE), 'marker-uploads'), {
    recursive: true,
    force: true
  });
}

function readCookie(response) {
  const values =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  for (const value of values) {
    if (value.startsWith('oc_session=')) return value.split(';')[0];
  }
  return '';
}

async function api(pathname, { method, body, cookie } = {}) {
  const headers = { Origin: baseUrl };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: method || (body !== undefined ? 'POST' : 'GET'),
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  leaked.push(text);
  return { status: response.status, json, text, cookie: readCookie(response) };
}

async function login(email) {
  const result = await api('/api/login', {
    method: 'POST',
    body: { email, password: 'Password123' }
  });
  assert.equal(result.status, 200, result.text);
  assert.ok(result.cookie);
  return result.cookie;
}

function readDatabase(sql, ...params) {
  const db = new Database(DB_FILE, { readonly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------
// Unit tests: the marker check itself
// ---------------------------------------------------------------------------

test('complete ciphertext structure is recognized', () => {
  const stored = encryptValue(KEY, 'existing encrypted value');
  assert.equal(isEncryptedValue(stored), true);
  assert.match(stored, /^enc:v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
  assert.equal(decryptOnce(KEY, stored).value, 'existing encrypted value');
  assert.equal(decryptOnce(OTHER_KEY, stored).ok, false);
  assert.equal(encryptValue(KEY, stored), stored, 'valid ciphertext is not encrypted twice');
});

test('text that only starts with the marker is treated as plain text', () => {
  const samples = [
    'enc:v1:',
    'enc:v1:hello',
    'enc:v1: notes for the team',
    'enc:v1:aaaa',
    `enc:v1:${'a'.repeat(24)}:${'b'.repeat(32)}`,
    `enc:v1:${'a'.repeat(23)}:${'b'.repeat(32)}:deadbeef`,
    `enc:v1:${'a'.repeat(24)}:${'b'.repeat(31)}:deadbeef`,
    `enc:v1:${'A'.repeat(24)}:${'b'.repeat(32)}:deadbeef`,
    `enc:v1:${'a'.repeat(24)}:${'b'.repeat(32)}:abc`
  ];
  for (const value of samples) {
    assert.equal(isEncryptedValue(value), false, value);
    const decoded = decryptOnce(KEY, value);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.value, value);
    const stored = encryptValue(KEY, value);
    assert.notEqual(stored, value);
    assert.equal(isEncryptedValue(stored), true);
    assert.equal(decryptOnce(KEY, stored).value, value);
  }
});

test('legacy plain text stays readable', () => {
  assert.equal(isEncryptedValue('plain legacy value'), false);
  assert.equal(decryptOnce(KEY, 'plain legacy value').value, 'plain legacy value');
  assert.equal(decryptValue(KEY, LEGACY_MARKER), LEGACY_MARKER);
});

test('a structurally complete lookalike is treated as ciphertext', () => {
  // This can only happen if a user types an exact 24/32/hex structure. The
  // application cannot tell it apart from real ciphertext, so it is documented.
  const lookalike = `enc:v1:${'0'.repeat(24)}:${'0'.repeat(32)}:deadbeef`;
  assert.equal(isEncryptedValue(lookalike), true);
  assert.equal(decryptOnce(KEY, lookalike).ok, false);
  assert.equal(encryptValue(KEY, lookalike), lookalike);
});

// ---------------------------------------------------------------------------
// Integration: message, notification and moderation paths
// ---------------------------------------------------------------------------

test('marker-like user text works end to end', async (t) => {
  t.after(async () => {
    await stopServer();
    removeDb();
  });

  const built = spawnSync(process.execPath, [FIXTURE, DB_FILE, KEY_HEX], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60000,
    env: {
      ...process.env,
      APP_ENCRYPTION_KEY: '',
      DATABASE_URL: '',
      SUPABASE_DB_URL: '',
      DATABASE_MIGRATION_URL: ''
    }
  });
  assert.equal(built.status, 0, built.stderr || built.stdout);

  await startServer();
  const owner = await login('owner@test.local');
  const member = await login('member@test.local');
  const admin = await login('admin@test.local');

  await t.test('legacy marker-like message is readable', async () => {
    const result = await api('/api/chat/conversations/1/messages', { cookie: owner });
    assert.equal(result.status, 200);
    const byId = new Map(result.json.messages.map((item) => [item.id, item]));
    assert.equal(byId.get(1).body, LEGACY_MARKER);
    assert.equal(byId.get(1).unreadable, false);
    assert.equal(byId.get(2).body, 'Existing encrypted message');
    assert.equal(byId.get(2).unreadable, false);
  });

  let sentId = null;
  await t.test('new marker-like message is encrypted and reads back exactly', async () => {
    const sent = await api('/api/chat/conversations/1/messages', {
      method: 'POST',
      cookie: owner,
      body: { body: NEW_MARKER }
    });
    assert.equal(sent.status, 201, sent.text);
    assert.equal(sent.json.message.body, NEW_MARKER);
    assert.equal(sent.json.message.unreadable, false);
    sentId = sent.json.message.id;

    const rows = readDatabase('SELECT body FROM messages WHERE id = ?', sentId);
    assert.equal(isEncryptedValue(rows[0].body), true, 'stored as real ciphertext');
    assert.equal(decryptOnce(KEY, rows[0].body).value, NEW_MARKER);
    assert.notEqual(rows[0].body, NEW_MARKER);

    const thread = await api('/api/chat/conversations/1/messages', { cookie: owner });
    const found = thread.json.messages.find((item) => item.id === sentId);
    assert.equal(found.body, NEW_MARKER);
    assert.equal(found.unreadable, false);
  });

  await t.test('notification preview keeps the same text', async () => {
    const result = await api('/api/notifications', { cookie: member });
    assert.equal(result.status, 200);
    const notification = result.json.notifications.find(
      (item) => item.type === 'message' && item.body === NEW_MARKER
    );
    assert.ok(notification, result.text);
    assert.equal(notification.unreadable, false);
  });

  await t.test('startup encryption fixes a marker-like moderation note', async () => {
    const rows = readDatabase('SELECT blocked_reason FROM users WHERE id = 3');
    assert.equal(isEncryptedValue(rows[0].blocked_reason), true);
    assert.equal(decryptOnce(KEY, rows[0].blocked_reason).value, NOTE_MARKER);

    const result = await api('/api/admin/users', { cookie: admin });
    assert.equal(result.status, 200);
    const adminRow = result.json.users.find((item) => item.id === 3);
    assert.equal(adminRow.blockedReason, NOTE_MARKER);
  });

  await t.test('responses and logs do not contain the key or stored ciphertext', () => {
    const combined = leaked.join('\n') + serverOutput;
    assert.equal(combined.includes(KEY_HEX), false);
    const stored = readDatabase('SELECT body FROM messages WHERE id = ?', sentId);
    assert.equal(combined.includes(stored[0].body), false, 'ciphertext did not leak');
  });
});
