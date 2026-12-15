'use strict';

/*
 * Startup encryption for the six older EyeConnect profile fields.
 * Temporary SQLite databases and a test-only key are used.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');

const { decryptOnce, encryptValue, isEncryptedValue } = require('../encryption');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const FIXTURE = path.join(__dirname, 'support', 'legacy-profile-fixture.js');
const KEY_HEX = 'a'.repeat(64);
const OTHER_KEY_HEX = 'b'.repeat(64);
const KEY = Buffer.from(KEY_HEX, 'hex');

const FIELDS = [
  'eyeconnect_profession_other',
  'eyeconnect_qualification_other',
  'eyeconnect_workplace_other',
  'eyeconnect_work_name',
  'eyeconnect_study_college',
  'eyeconnect_about'
];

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

let child = null;
let baseUrl = '';
let serverOutput = '';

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

async function startServer(dbFile, keyHex = KEY_HEX) {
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
      DB_FILE: dbFile,
      UPLOAD_DIR: path.join(path.dirname(dbFile), 'legacy-profile-uploads'),
      APP_ORIGIN: baseUrl,
      APP_ENCRYPTION_KEY: keyHex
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
  child = null;
}

function removeDb(file) {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
  fs.rmSync(path.join(path.dirname(file), 'legacy-profile-uploads'), {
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
  return { status: response.status, json, text, cookie: readCookie(response) };
}

async function login(email) {
  const result = await api('/api/login', {
    method: 'POST',
    body: { email, password: 'Password123' }
  });
  assert.equal(result.status, 200, result.text);
  return result.cookie;
}

function readRows(file, sql, ...params) {
  const db = new Database(file, { readonly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

function readProfiles(file) {
  return readRows(
    file,
    `SELECT id, ${FIELDS.join(', ')} FROM users ORDER BY id`
  );
}

function buildFixture(file) {
  return spawnSync(process.execPath, [FIXTURE, file, KEY_HEX], {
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
}

const DB_FILE = path.join(
  os.tmpdir(),
  `optical-legacy-profile-${process.pid}-${Date.now()}.db`
);
const WRONG_KEY_DB = path.join(
  os.tmpdir(),
  `optical-legacy-key-${process.pid}-${Date.now()}.db`
);

test('startup encrypts older profile fields', async (t) => {
  t.after(async () => {
    await stopServer();
    removeDb(DB_FILE);
    removeDb(WRONG_KEY_DB);
  });

  const built = buildFixture(DB_FILE);
  assert.equal(built.status, 0, built.stderr || built.stdout);

  const before = readProfiles(DB_FILE);
  assert.equal(before[0][FIELDS[4]], LEGACY.eyeconnect_study_college);
  const storedCollege = before[1].eyeconnect_workplace_other;
  assert.equal(isEncryptedValue(storedCollege), true);

  await startServer(DB_FILE);
  const cookie = await login('legacy@test.local');

  await t.test('all six plain-text fields are encrypted and readable', async () => {
    const result = await api('/api/me', { cookie });
    assert.equal(result.status, 200, result.text);
    const professional = result.json.user.professional;
    assert.equal(professional.professionOther, LEGACY.eyeconnect_profession_other);
    assert.equal(professional.qualificationOther, LEGACY.eyeconnect_qualification_other);
    assert.equal(professional.workplaceOther, LEGACY.eyeconnect_workplace_other);
    assert.equal(professional.organizationName, LEGACY.eyeconnect_work_name);
    assert.equal(professional.studyCollege, LEGACY.eyeconnect_study_college);
    assert.equal(professional.about, LEGACY.eyeconnect_about);

    const rows = readProfiles(DB_FILE);
    for (const field of FIELDS) {
      assert.equal(isEncryptedValue(rows[0][field]), true, `${field} is ciphertext`);
      assert.equal(decryptOnce(KEY, rows[0][field]).value, LEGACY[field]);
      assert.notEqual(rows[0][field], LEGACY[field]);
    }
  });

  await t.test('empty, NULL, valid ciphertext and marker text are correct', async () => {
    const rows = readProfiles(DB_FILE);
    const edge = rows[1];
    assert.equal(edge.eyeconnect_profession_other, '');
    assert.equal(edge.eyeconnect_qualification_other, null);
    assert.equal(edge.eyeconnect_workplace_other, storedCollege, 'valid ciphertext unchanged');
    assert.equal(edge.eyeconnect_study_college, null);
    assert.equal(edge.eyeconnect_about, '');
    assert.equal(isEncryptedValue(edge.eyeconnect_work_name), true);
    assert.equal(decryptOnce(KEY, edge.eyeconnect_work_name).value, MARKER);

    const edgeCookie = await login('edge@test.local');
    const result = await api('/api/me', { cookie: edgeCookie });
    assert.equal(result.status, 200, result.text);
    const professional = result.json.user.professional;
    assert.equal(professional.professionOther, '');
    assert.equal(professional.qualificationOther, '');
    assert.equal(professional.workplaceOther, ALREADY);
    assert.equal(professional.organizationName, MARKER);
    assert.equal(professional.studyCollege, '');
    assert.equal(professional.about, '');
  });

  await t.test('a second startup does not encrypt anything twice', async () => {
    const first = readProfiles(DB_FILE);
    await stopServer();
    await startServer(DB_FILE);
    const second = readProfiles(DB_FILE);
    assert.deepEqual(second, first);
  });
});

test('a wrong key prevents startup encryption writes', async () => {
  const built = buildFixture(WRONG_KEY_DB);
  assert.equal(built.status, 0, built.stderr || built.stdout);

  const before = readProfiles(WRONG_KEY_DB);
  const result = spawnSync(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: '3198',
      APP_ORIGIN: 'https://example.test',
      DATABASE_URL: '',
      SUPABASE_DB_URL: '',
      DATABASE_MIGRATION_URL: '',
      DB_FILE: WRONG_KEY_DB,
      APP_ENCRYPTION_KEY: OTHER_KEY_HEX
    }
  });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /Encryption key check failed/);

  const after = readProfiles(WRONG_KEY_DB);
  assert.deepEqual(after, before, 'profile fields were not rewritten');
  assert.equal(after[0].eyeconnect_about, LEGACY.eyeconnect_about);
  assert.equal(after[0].eyeconnect_study_college, LEGACY.eyeconnect_study_college);

  const output = result.stdout + result.stderr;
  assert.equal(output.includes(KEY_HEX), false);
  assert.equal(output.includes(OTHER_KEY_HEX), false);
  assert.equal(output.includes('enc:v1:'), false);

  removeDb(WRONG_KEY_DB);
});

test('marker validation still accepts a real ciphertext value', () => {
  const stored = encryptValue(KEY, 'profile value');
  assert.equal(isEncryptedValue(stored), true);
  assert.equal(decryptOnce(KEY, stored).value, 'profile value');
});
