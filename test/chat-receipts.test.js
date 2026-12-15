'use strict';

/*
 * P1 Stage 1: delivery and read receipt backend tests.
 * Throwaway SQLite database, temporary uploads, test-only accounts.
 */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, before, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-receipts-'));
const DB_FILE = path.join(TEST_DIR, 'receipts.db');
const PASSWORD = 'Password123!';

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
      SUPABASE_SERVICE_KEY: '',
      DB_FILE,
      UPLOAD_DIR: path.join(TEST_DIR, 'uploads'),
      APP_ORIGIN: baseUrl,
      BCRYPT_ROUNDS: '10',
      APP_ENCRYPTION_KEY: '',
      ADMIN_EMAIL: '',
      ADMIN_PASSWORD: ''
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on('data', (chunk) => { serverOutput += chunk.toString(); });

  for (let attempt = 0; attempt < 100; attempt += 1) {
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
    organizationName: 'Receipts Eye Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'Receipts College',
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

function receipts(conversationId, messageId, cookie) {
  return api(`/api/chat/conversations/${conversationId}/messages/${messageId}/receipts`, {
    cookie
  });
}

function deliver(conversationId, messageId, cookie) {
  return api(`/api/chat/conversations/${conversationId}/delivered`, {
    method: 'POST',
    cookie,
    body: { messageId }
  });
}

before(async () => {
  await startServer();
  await register('sender', 'Sender Account', 'sender@receipts.test', 'optometrist');
  await register('reader', 'Reader Account', 'reader@receipts.test', 'student');
  await register('outsider', 'Outsider Account', 'outsider@receipts.test', 'student');

  const created = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.sender,
    body: { type: 'direct', memberIds: [ids.reader] }
  });
  assert.equal(created.status, 201, created.text);
  state.conversationId = created.json.conversation.id;

  const group = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.sender,
    body: { type: 'group', title: 'Receipts Foreign Message', memberIds: [ids.reader] }
  });
  assert.equal(group.status, 201, group.text);
  state.groupId = group.json.conversation.id;
  state.foreignMessage = await sendMessage(state.groupId, cookies.sender, 'Other conversation message');
  // Clear the group's unread state so the unread assertions below cover only
  // the direct conversation.
  const groupRead = await api(`/api/chat/conversations/${state.groupId}/read`, {
    method: 'POST',
    cookie: cookies.reader
  });
  assert.equal(groupRead.status, 200, groupRead.text);
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('delivery acknowledgement requires authentication, membership and a real message', async () => {
  const conversationId = state.conversationId;
  state.message1 = await sendMessage(conversationId, cookies.sender, 'First receipt message');

  const anonymous = await deliver(conversationId, state.message1, '');
  assert.equal(anonymous.status, 401, anonymous.text);

  const outsider = await deliver(conversationId, state.message1, cookies.outsider);
  assert.equal(outsider.status, 403, outsider.text);

  const missing = await deliver(conversationId, 999999, cookies.reader);
  assert.equal(missing.status, 404, missing.text);

  const badShape = await deliver(conversationId, '12abc', cookies.reader);
  assert.equal(badShape.status, 400, badShape.text);

  const zero = await deliver(conversationId, 0, cookies.reader);
  assert.equal(zero.status, 400, zero.text);

  const foreign = await deliver(conversationId, state.foreignMessage, cookies.reader);
  assert.equal(foreign.status, 404, foreign.text);

  const ok = await deliver(conversationId, state.message1, cookies.reader);
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.messageId, state.message1);
});

test('sender sees member names, other members see counts only', async () => {
  const conversationId = state.conversationId;
  const asSender = await receipts(conversationId, state.message1, cookies.sender);
  assert.equal(asSender.status, 200, asSender.text);
  assert.equal(asSender.json.totalRecipients, 1);
  assert.equal(asSender.json.deliveredCount, 1);
  assert.equal(asSender.json.readCount, 0);
  assert.deepEqual(asSender.json.deliveredBy.map((row) => row.id), [ids.reader]);
  assert.deepEqual(asSender.json.readBy, []);

  const asReader = await receipts(conversationId, state.message1, cookies.reader);
  assert.equal(asReader.status, 200, asReader.text);
  assert.equal(asReader.json.deliveredCount, 1);
  assert.equal(asReader.json.readCount, 0);
  assert.equal(asReader.json.deliveredBy, undefined);
  assert.equal(asReader.json.readBy, undefined);

  const outsider = await receipts(conversationId, state.message1, cookies.outsider);
  assert.equal(outsider.status, 403, outsider.text);

  const anonymous = await receipts(conversationId, state.message1, '');
  assert.equal(anonymous.status, 401, anonymous.text);
});

test('delivery advances in order, cannot skip ahead, and stays monotonic', async () => {
  const conversationId = state.conversationId;
  state.message2 = await sendMessage(conversationId, cookies.sender, 'Second receipt message');
  state.message3 = await sendMessage(conversationId, cookies.sender, 'Third receipt message');

  const skip = await deliver(conversationId, state.message3, cookies.reader);
  assert.equal(skip.status, 409, skip.text);
  assert.equal(skip.json.expectedMessageId, state.message2, 'a later id is not proof of earlier delivery');

  const next = await deliver(conversationId, state.message2, cookies.reader);
  assert.equal(next.status, 200, next.text);

  const newest = await deliver(conversationId, state.message3, cookies.reader);
  assert.equal(newest.status, 200, newest.text);

  const stale = await deliver(conversationId, state.message1, cookies.reader);
  assert.equal(stale.status, 200, stale.text);
  assert.equal(stale.json.unchanged, true, 'an older acknowledgement changes nothing');

  const summary = await receipts(conversationId, state.message3, cookies.sender);
  assert.equal(summary.json.deliveredCount, 1, 'older acknowledgement cannot move the watermark back');
  assert.deepEqual(summary.json.deliveredBy.map((row) => row.id), [ids.reader]);

  const senderRow = await receipts(conversationId, state.message3, cookies.sender);
  assert.equal(senderRow.json.totalRecipients, 1, 'the sender is not a recipient');

  const outsiderSummary = await receipts(conversationId, state.message3, cookies.outsider);
  assert.equal(outsiderSummary.status, 403, outsiderSummary.text);
});

test('partial read stays partial and the newest read clears unread', async () => {
  const conversationId = state.conversationId;

  const partial = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.reader,
    body: { messageId: state.message2 }
  });
  assert.equal(partial.status, 200, partial.text);

  const msg2 = await receipts(conversationId, state.message2, cookies.sender);
  assert.equal(msg2.json.readCount, 1, msg2.text);
  const msg3 = await receipts(conversationId, state.message3, cookies.sender);
  assert.equal(msg3.json.readCount, 0, 'a newer message must stay unread');

  const unread = await api('/api/chat/unread-count', { cookie: cookies.reader });
  assert.equal(unread.status, 200, unread.text);
  assert.equal(unread.json.count, 1, unread.text);

  const full = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.reader,
    body: { messageId: state.message3 }
  });
  assert.equal(full.status, 200, full.text);

  const msg3After = await receipts(conversationId, state.message3, cookies.sender);
  assert.equal(msg3After.json.readCount, 1, msg3After.text);

  const unreadAfter = await api('/api/chat/unread-count', { cookie: cookies.reader });
  assert.equal(unreadAfter.json.count, 0, unreadAfter.text);
});

test('read receipts are validated and never move backwards', async () => {
  const conversationId = state.conversationId;

  const anonymous = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    body: { messageId: state.message3 }
  });
  assert.equal(anonymous.status, 401, anonymous.text);

  const outsider = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.outsider,
    body: { messageId: state.message3 }
  });
  assert.equal(outsider.status, 403, outsider.text);

  const bad = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.reader,
    body: { messageId: 'nope' }
  });
  assert.equal(bad.status, 400, bad.text);

  const foreign = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.reader,
    body: { messageId: state.foreignMessage }
  });
  assert.equal(foreign.status, 404, foreign.text);

  const stale = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.reader,
    body: { messageId: state.message1 }
  });
  assert.equal(stale.status, 200, stale.text);
  const stillRead = await receipts(conversationId, state.message3, cookies.sender);
  assert.equal(stillRead.json.readCount, 1, 'an older read cannot clear a newer read');
});

test('read without messageId keeps the old behaviour', async () => {
  const conversationId = state.conversationId;
  state.message4 = await sendMessage(conversationId, cookies.sender, 'Legacy read message');

  const unreadBefore = await api('/api/chat/unread-count', { cookie: cookies.reader });
  assert.equal(unreadBefore.json.count, 1, unreadBefore.text);

  const legacy = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.reader
  });
  assert.equal(legacy.status, 200, legacy.text);
  assert.equal(legacy.json.messageId, state.message4);

  const unreadAfter = await api('/api/chat/unread-count', { cookie: cookies.reader });
  assert.equal(unreadAfter.json.count, 0, unreadAfter.text);

  const summary = await receipts(conversationId, state.message4, cookies.sender);
  assert.equal(summary.json.readCount, 1, summary.text);
});

test('a member added later sees old history as delivered, not read', async () => {
  const conversationId = state.conversationId;
  const created = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.sender,
    body: { type: 'group', title: 'Receipts Group', memberIds: [ids.reader] }
  });
  assert.equal(created.status, 201, created.text);
  const groupId = created.json.conversation.id;
  const oldMessage = await sendMessage(groupId, cookies.sender, 'Before the new member joined');

  const added = await api(`/api/chat/conversations/${groupId}/members`, {
    method: 'POST',
    cookie: cookies.sender,
    body: { userId: ids.outsider }
  });
  assert.equal(added.status, 201, added.text);

  const summary = await receipts(groupId, oldMessage, cookies.sender);
  assert.equal(summary.status, 200, summary.text);
  assert.equal(summary.json.totalRecipients, 2);
  assert.equal(summary.json.deliveredCount, 1, 'history is delivered for the new member');
  assert.deepEqual(summary.json.deliveredBy.map((row) => row.id), [ids.outsider]);
  assert.equal(summary.json.readCount, 0, 'history is not invented as read');
});
