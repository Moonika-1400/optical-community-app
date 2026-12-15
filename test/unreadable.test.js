'use strict';

/*
 * Per-record handling of unreadable encrypted messages, previews and
 * notifications. Uses a temporary SQLite database and a test-only key.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const FIXTURE = path.join(__dirname, 'support', 'unreadable-fixture.js');
const KEY = 'a'.repeat(64);
const DB_FILE = path.join(
  os.tmpdir(),
  `optical-unreadable-${process.pid}-${Date.now()}.db`
);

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
      UPLOAD_DIR: path.join(path.dirname(DB_FILE), 'unreadable-uploads'),
      APP_ORIGIN: baseUrl,
      APP_ENCRYPTION_KEY: KEY
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on('data', (chunk) => { serverOutput += chunk.toString(); });

  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited during startup.\n${serverOutput}`);
    }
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
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(DB_FILE + suffix, { force: true });
  }
  fs.rmSync(path.dirname(DB_FILE) + path.sep + 'unreadable-uploads', {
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
    /* non-JSON response */
  }
  return { status: response.status, json, text, cookie: readCookie(response) };
}

async function login(email) {
  const result = await api('/api/login', {
    method: 'POST',
    body: { email, password: 'Password123' }
  });
  assert.equal(result.status, 200, result.text);
  assert.ok(result.cookie, 'login returned a session cookie');
  return result.cookie;
}

test('unreadable encrypted records stay isolated', async (t) => {
  t.after(async () => {
    await stopServer();
    removeDb();
  });

  const built = spawnSync(process.execPath, [FIXTURE, DB_FILE, KEY], {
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
  const outsider = await login('outsider@test.local');
  const leaked = [];

  await t.test('one corrupted notification does not break the list', async () => {
    const result = await api('/api/notifications', { cookie: owner });
    leaked.push(result.text);
    assert.equal(result.status, 200);
    const list = result.json.notifications;
    assert.equal(list.length, 4);
    assert.deepEqual(list.map((item) => item.id), [4, 3, 2, 1]);

    const byId = new Map(list.map((item) => [item.id, item]));
    assert.equal(byId.get(1).body, 'Encrypted notice body');
    assert.equal(byId.get(1).unreadable, false);
    assert.equal(byId.get(2).unreadable, true);
    assert.equal(byId.get(2).body, '');
    assert.equal(byId.get(3).body, 'Legacy notice body');
    assert.equal(byId.get(3).unreadable, false);
    assert.equal(byId.get(4).body, 'Read notice body');
  });

  await t.test('notification unread count is unchanged', async () => {
    const result = await api('/api/notifications/unread-count', { cookie: owner });
    leaked.push(result.text);
    assert.equal(result.status, 200);
    assert.equal(result.json.count, 2);
  });

  await t.test('one corrupted preview does not hide conversations', async () => {
    const result = await api('/api/chat/conversations', { cookie: owner });
    leaked.push(result.text);
    assert.equal(result.status, 200);
    assert.equal(result.json.conversations.length, 2);
    const byId = new Map(result.json.conversations.map((item) => [item.id, item]));

    assert.equal(byId.get(1).lastMessage, 'Valid message two');
    assert.equal(byId.get(1).lastMessageUnreadable, false);
    assert.equal(byId.get(2).lastMessageUnreadable, true);
    assert.equal(byId.get(2).lastMessage, '');
    assert.equal(result.json.unreadTotal, 5);
  });

  await t.test('one corrupted message does not break the thread', async () => {
    const result = await api('/api/chat/conversations/1/messages', { cookie: owner });
    leaked.push(result.text);
    assert.equal(result.status, 200);
    assert.deepEqual(result.json.messages.map((item) => item.id), [1, 2, 3, 4]);

    const byId = new Map(result.json.messages.map((item) => [item.id, item]));
    assert.equal(byId.get(1).body, 'Valid message one');
    assert.equal(byId.get(1).unreadable, false);
    assert.equal(byId.get(2).unreadable, true);
    assert.equal(byId.get(2).body, '');
    assert.equal(byId.get(3).body, 'Legacy plain text');
    assert.equal(byId.get(3).unreadable, false);
    assert.equal(byId.get(4).body, 'Valid message two');
    assert.equal(result.json.conversation.id, 1);
    assert.equal(result.json.conversation.lastMessageUnreadable, false);
  });

  await t.test('pagination keeps ordering and the marker', async () => {
    const afterTwo = await api('/api/chat/conversations/1/messages?after=2', {
      cookie: owner
    });
    leaked.push(afterTwo.text);
    assert.equal(afterTwo.status, 200);
    assert.deepEqual(afterTwo.json.messages.map((item) => item.id), [3, 4]);
    assert.equal(afterTwo.json.messages.every((item) => item.unreadable === false), true);

    const afterOne = await api('/api/chat/conversations/1/messages?after=1', {
      cookie: owner
    });
    leaked.push(afterOne.text);
    assert.equal(afterOne.status, 200);
    assert.deepEqual(afterOne.json.messages.map((item) => item.id), [2, 3, 4]);
    assert.equal(afterOne.json.messages[0].unreadable, true);
    assert.equal(afterOne.json.messages[0].body, '');
  });

  await t.test('authorization is checked before content', async () => {
    const denied = await api('/api/chat/conversations/1/messages', { cookie: outsider });
    leaked.push(denied.text);
    assert.equal(denied.status, 403);
    assert.equal(denied.text.includes('Valid message one'), false);
    assert.equal(denied.text.includes('enc:v1:'), false);

    const anonymous = await api('/api/chat/conversations/1/messages');
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.text.includes('Valid message one'), false);

    const list = await api('/api/chat/conversations', { cookie: outsider });
    leaked.push(list.text);
    assert.equal(list.status, 200);
    assert.equal(list.json.conversations.length, 1);
    assert.equal(list.json.conversations[0].id, 2);
  });

  await t.test('sending still works and does not change the bad row', async () => {
    const sent = await api('/api/chat/conversations/1/messages', {
      method: 'POST',
      cookie: owner,
      body: { body: 'New valid message' }
    });
    leaked.push(sent.text);
    assert.equal(sent.status, 201);
    assert.equal(sent.json.message.body, 'New valid message');
    assert.equal(sent.json.message.unreadable, false);

    const result = await api('/api/chat/conversations/1/messages', { cookie: owner });
    leaked.push(result.text);
    assert.equal(result.status, 200);
    assert.equal(result.json.messages.length, 5);
    assert.equal(result.json.messages.find((item) => item.id === 2).unreadable, true);
  });

  await t.test('no ciphertext, key or internal error appears in responses', () => {
    const combined = leaked.join('\n');
    assert.equal(combined.includes(KEY), false, 'response contains the key');
    assert.equal(combined.includes('enc:v1:'), false, 'response contains ciphertext');
    assert.equal(combined.includes('MESSAGE_DECRYPTION_FAILED'), false);
    assert.equal(serverOutput.includes(KEY), false, 'server log contains the key');
    assert.equal(serverOutput.includes('enc:v1:'), false, 'server log contains ciphertext');
  });
});
