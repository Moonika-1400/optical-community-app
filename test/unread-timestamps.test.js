'use strict';

/*
 * Unread-count timestamp comparison.
 *
 * Chat rows store timestamps as TEXT. Reading writes ISO-8601
 * ("2026-12-14T10:31:00.123Z") and message rows keep the SQL form
 * ("2026-12-14 10:31:00"), so the unread fallback must compare them as time,
 * not as plain text.
 *
 * The suite runs against a throwaway SQLite database. When TEST_DATABASE_URL
 * points at a disposable PostgreSQL database, the same scenarios run on
 * PostgreSQL too.
 */

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, before, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const LIVE_DATABASE_URL = process.env.TEST_DATABASE_URL || '';
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-unread-timestamps-'));
const DB_FILE = path.join(TEST_DIR, 'unread.db');
const PASSWORD = 'Password123!';
const EMAIL_SUFFIX = `${process.pid}${Date.now()}`;

let child = null;
let baseUrl = '';
let serverOutput = '';
const cookies = {};
const ids = {};
const state = {};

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
  const env = {
    ...process.env,
    PORT: String(port),
    NODE_ENV: 'test',
    DATABASE_URL: '',
    SUPABASE_DB_URL: '',
    DATABASE_MIGRATION_URL: '',
    SUPABASE_URL: '',
    SUPABASE_SERVICE_ROLE_KEY: '',
    SUPABASE_SERVICE_KEY: '',
    DB_FILE,
    UPLOAD_DIR: path.join(TEST_DIR, 'uploads'),
    APP_ORIGIN: baseUrl,
    BCRYPT_ROUNDS: '10',
    APP_ENCRYPTION_KEY: '',
    ADMIN_EMAIL: '',
    ADMIN_PASSWORD: ''
  };
  if (LIVE_DATABASE_URL) env.DATABASE_URL = LIVE_DATABASE_URL;
  child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on('data', (chunk) => { serverOutput += chunk.toString(); });

  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited.\n${serverOutput}`);
    try {
      if ((await fetch(`${baseUrl}/api/health`)).ok) return;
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
  child.kill('SIGTERM');
  await Promise.race([exited, sleep(5000)]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

function cookieOf(response) {
  const values =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  for (const value of values) {
    if (value.startsWith('oc_session=')) return value.split(';')[0];
  }
  return '';
}

async function api(pathname, { method = 'GET', body, cookie, headers = {} } = {}) {
  const requestHeaders = { ...headers, Origin: baseUrl };
  if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';
  if (cookie) requestHeaders.Cookie = cookie;
  const response = await fetch(baseUrl + pathname, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: response.status, json, text, cookie: cookieOf(response) };
}

const PROFESSION = {
  optometrist: {
    profession: 'optometrist',
    qualifications: ['Bachelor of Optometry'],
    workplaceType: 'eye_hospital',
    organizationName: 'Unread Eye Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'Unread College',
    studyState: 'Maharashtra',
    studyCity: 'Pune',
    workState: 'Maharashtra',
    workCity: 'Pune'
  }
};

async function register(key, name, email, role) {
  const result = await api('/api/register', {
    method: 'POST',
    body: {
      name,
      email,
      role,
      password: PASSWORD,
      confirmPassword: PASSWORD,
      ...PROFESSION[role]
    }
  });
  assert.equal(result.status, 201, result.text);
  ids[key] = result.json.user.id;
  cookies[key] = result.cookie;
}

async function sendMessage(conversationId, cookie, body) {
  const result = await api(`/api/chat/conversations/${conversationId}/messages`, {
    method: 'POST',
    cookie,
    body: { body }
  });
  assert.equal(result.status, 201, result.text);
  return result.json.message.id;
}

async function unreadTotal(cookie) {
  const result = await api('/api/chat/unread-count', { cookie });
  assert.equal(result.status, 200, result.text);
  return result.json.count;
}

async function conversationUnread(cookie, conversationId) {
  const result = await api('/api/chat/conversations', { cookie });
  assert.equal(result.status, 200, result.text);
  const conversation = (result.json.conversations || []).find((row) => row.id === conversationId);
  assert.ok(conversation, `conversation ${conversationId} not listed`);
  return conversation.unreadCount;
}

// ---------------------------------------------------------------------------
// Fixture access: writes test rows directly, the way legacy data can look.
// ---------------------------------------------------------------------------

let fixture = null;

function makeSqliteFixture() {
  const Database = require('better-sqlite3');
  const db = new Database(DB_FILE);
  db.pragma('busy_timeout = 5000');
  return {
    async all(sql, params = []) {
      return db.prepare(sql).all(...params);
    },
    async run(sql, params = []) {
      db.prepare(sql).run(...params);
    },
    async close() {
      db.close();
    }
  };
}

async function makePostgresFixture() {
  const { Client } = require('pg');
  const { sslFor } = require('../scripts/pg-config');
  const client = new Client({ connectionString: LIVE_DATABASE_URL, ssl: sslFor(LIVE_DATABASE_URL) });
  await client.connect();
  function positional(sql) {
    let index = 0;
    return sql.replace(/\?/g, () => `$${(index += 1)}`);
  }
  return {
    async all(sql, params = []) {
      const result = await client.query(positional(sql), params);
      return result.rows;
    },
    async run(sql, params = []) {
      await client.query(positional(sql), params);
    },
    async close() {
      await client.end();
    }
  };
}

async function insertMessage(conversationId, userId, body, createdAt) {
  await fixture.run(
    'INSERT INTO messages (conversation_id, user_id, body, created_at) VALUES (?, ?, ?, ?)',
    [conversationId, userId, body, createdAt]
  );
  const rows = await fixture.all(
    'SELECT MAX(id) AS id FROM messages WHERE conversation_id = ?',
    [conversationId]
  );
  return Number(rows[0].id);
}

async function setMembership(conversationId, userId, { lastReadAt = null, watermark = null }) {
  await fixture.run(
    `UPDATE conversation_members
     SET last_read_at = ?, last_read_message_id = ?
     WHERE conversation_id = ? AND user_id = ?`,
    [lastReadAt, watermark, conversationId, userId]
  );
}

before(async () => {
  if (LIVE_DATABASE_URL) {
    // The PostgreSQL schema is created by the migration script, not by the app.
    const migration = spawnSync(process.execPath, ['scripts/migrate.js'], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_MIGRATION_URL: LIVE_DATABASE_URL, DATABASE_URL: '' },
      encoding: 'utf8'
    });
    assert.equal(migration.status, 0, migration.stderr || migration.stdout);
  }
  await startServer();
  fixture = LIVE_DATABASE_URL ? await makePostgresFixture() : makeSqliteFixture();

  await register('alice', 'Alice Unread', `alice-${EMAIL_SUFFIX}@unread.test`, 'optometrist');
  await register('bob', 'Bob Unread', `bob-${EMAIL_SUFFIX}@unread.test`, 'student');
  await register('carol', 'Carol Unread', `carol-${EMAIL_SUFFIX}@unread.test`, 'student');

  const direct = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.alice,
    body: { type: 'direct', memberIds: [ids.bob] }
  });
  assert.equal(direct.status, 201, direct.text);
  state.directWithBob = direct.json.conversation.id;

  const second = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.alice,
    body: { type: 'direct', memberIds: [ids.carol] }
  });
  assert.equal(second.status, 201, second.text);
  state.directWithCarol = second.json.conversation.id;

  const group = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.alice,
    body: { type: 'group', title: 'Unread Group', memberIds: [ids.bob, ids.carol] }
  });
  assert.equal(group.status, 201, group.text);
  state.group = group.json.conversation.id;
});

after(async () => {
  try {
    if (fixture) await fixture.close();
  } finally {
    await stopServer();
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
});

test('a message that arrives after the sender last wrote counts as unread', async () => {
  const conversationId = state.directWithBob;

  // Sending writes last_read_at in ISO form for Alice.
  const first = await sendMessage(conversationId, cookies.alice, 'From Alice');
  assert.ok(first > 0);
  // Message rows keep whole seconds, so wait until the next second before Bob
  // replies. A reply in the same second is treated as read on purpose.
  await sleep(1100);
  const second = await sendMessage(conversationId, cookies.bob, 'From Bob, later');

  // Before the fix this was 0: "2026-12-14 10:31:00" compared as text against
  // "2026-12-14T10:30:00.000Z" and looked older.
  assert.equal(await unreadTotal(cookies.alice), 1);
  assert.equal(await conversationUnread(cookies.alice, conversationId), 1);

  const read = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.alice,
    body: { messageId: second }
  });
  assert.equal(read.status, 200, read.text);
  assert.equal(await unreadTotal(cookies.alice), 0);

  const again = await sendMessage(conversationId, cookies.bob, 'One more');
  assert.equal(await unreadTotal(cookies.alice), 1);

  await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.alice,
    body: { messageId: again }
  });
  assert.equal(await unreadTotal(cookies.alice), 0);
});

test('ISO and SQL timestamps compare chronologically around last_read_at', async () => {
  const conversationId = state.directWithCarol;

  // Alice has never read here, so the timestamp fallback decides.
  await setMembership(conversationId, ids.alice, {
    lastReadAt: '2026-12-14T10:30:00.000Z',
    watermark: null
  });

  await insertMessage(conversationId, ids.carol, 'before, SQL form', '2026-12-14 10:29:59');
  await insertMessage(conversationId, ids.carol, 'same second, SQL form', '2026-12-14 10:30:00');
  await insertMessage(conversationId, ids.carol, 'after, SQL form', '2026-12-14 10:30:01');
  await insertMessage(conversationId, ids.carol, 'after, ISO form', '2026-12-14T10:30:01.500Z');
  await insertMessage(conversationId, ids.carol, 'before, ISO form', '2026-12-14T10:29:59.999Z');

  assert.equal(await conversationUnread(cookies.alice, conversationId), 2);
  assert.equal(await unreadTotal(cookies.alice), 2);

  // The same rows must give the same answer when the read time is stored in
  // the SQL form instead of the ISO form.
  await setMembership(conversationId, ids.alice, {
    lastReadAt: '2026-12-14 10:30:00',
    watermark: null
  });
  assert.equal(await conversationUnread(cookies.alice, conversationId), 2);
  assert.equal(await unreadTotal(cookies.alice), 2);

  // A read time in ISO form with milliseconds keeps sub-second ordering.
  await setMembership(conversationId, ids.alice, {
    lastReadAt: '2026-12-14T10:30:01.200Z',
    watermark: null
  });
  assert.equal(
    await conversationUnread(cookies.alice, conversationId),
    1,
    'only the message after 10:30:01.200 stays unread'
  );

  // Restore the first read time for the later tests.
  await setMembership(conversationId, ids.alice, {
    lastReadAt: '2026-12-14T10:30:00.000Z',
    watermark: null
  });
  assert.equal(await unreadTotal(cookies.alice), 2);
});

test('the read watermark still wins over timestamps', async () => {
  const conversationId = state.group;

  const future = await insertMessage(
    conversationId,
    ids.bob,
    'future timestamp, already read by id',
    '2030-01-01 00:00:00'
  );
  const old = await insertMessage(
    conversationId,
    ids.bob,
    'old timestamp, not read yet',
    '2000-01-01 00:00:00'
  );
  state.groupOld = old;

  await setMembership(conversationId, ids.alice, {
    lastReadAt: '2030-01-01 00:00:00',
    watermark: future
  });

  assert.equal(
    await conversationUnread(cookies.alice, conversationId),
    1,
    'the id watermark decides, not the timestamp'
  );
  assert.equal(await unreadTotal(cookies.alice), 3);
  assert.ok(old > future, 'the unread message has a higher id but an older timestamp');
});

test('partial reads keep newer messages and other conversations unread', async () => {
  const conversationId = state.group;
  const newer = await sendMessage(conversationId, cookies.bob, 'Newer group message');

  // Reading only the older message must not clear the newer one.
  const partial = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.alice,
    body: { messageId: state.groupOld }
  });
  assert.equal(partial.status, 200, partial.text);

  assert.equal(await conversationUnread(cookies.alice, conversationId), 1);
  assert.equal(await conversationUnread(cookies.alice, state.directWithCarol), 2);
  assert.equal(await conversationUnread(cookies.alice, state.directWithBob), 0);
  assert.equal(await unreadTotal(cookies.alice), 3);

  // A stale read of an older id cannot clear the newer message either.
  const stale = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.alice,
    body: { messageId: state.groupOld }
  });
  assert.equal(stale.status, 200, stale.text);
  assert.equal(await conversationUnread(cookies.alice, conversationId), 1);

  const full = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.alice,
    body: { messageId: newer }
  });
  assert.equal(full.status, 200, full.text);
  assert.equal(await conversationUnread(cookies.alice, conversationId), 0);
  assert.equal(await unreadTotal(cookies.alice), 2);
});
