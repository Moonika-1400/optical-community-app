'use strict';

/*
 * P1 Stage 2: chat receipt UI integration tests.
 *
 * Part 1 checks the receipt helpers that the messages page uses (indicator
 * rules, aggregate labels and the sequential delivery queue).
 * Part 2 runs the real server against a throwaway SQLite database and checks
 * the same flows end to end: receive, acknowledge, read, reopen.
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
const Receipts = require(path.join(ROOT, 'public', 'js', 'chat-receipts.js'));

const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-receipts-ui-'));
const DB_FILE = path.join(TEST_DIR, 'ui.db');
const PASSWORD = 'Password123!';
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

// ---------------------------------------------------------------------------
// Part 1: receipt helpers
// ---------------------------------------------------------------------------

test('a personal message shows sent, then delivered, then read', () => {
  const sent = { totalRecipients: 1, deliveredCount: 0, readCount: 0 };
  const delivered = { totalRecipients: 1, deliveredCount: 1, readCount: 0 };
  const read = { totalRecipients: 1, deliveredCount: 1, readCount: 1 };

  assert.equal(Receipts.statusFor(sent), 'sent');
  assert.equal(Receipts.ticksFor('sent'), '✓');
  assert.equal(Receipts.labelFor(sent, false), 'Sent');

  assert.equal(Receipts.statusFor(delivered), 'delivered');
  assert.equal(Receipts.ticksFor('delivered'), '✓✓');
  assert.equal(Receipts.labelFor(delivered, false), 'Delivered');

  assert.equal(Receipts.statusFor(read), 'read');
  assert.equal(Receipts.labelFor(read, false), 'Read');
  // Read and delivered share the double tick; the status class and colour tell
  // them apart on screen.
  assert.equal(Receipts.ticksFor('read'), '✓✓');
  assert.notEqual(Receipts.statusFor(read), Receipts.statusFor(delivered));
});

test('a group message stays delivered until every recipient reads it', () => {
  const partial = { totalRecipients: 3, deliveredCount: 3, readCount: 2 };
  assert.equal(Receipts.statusFor(partial), 'delivered');
  assert.equal(Receipts.labelFor(partial, true), '3/3 delivered · 2/3 read');

  const complete = { totalRecipients: 3, deliveredCount: 3, readCount: 3 };
  assert.equal(Receipts.statusFor(complete), 'read');
  assert.equal(Receipts.labelFor(complete, true), '3/3 delivered · 3/3 read');

  const waiting = { totalRecipients: 3, deliveredCount: 2, readCount: 1 };
  assert.equal(Receipts.statusFor(waiting), 'sent');
  assert.equal(Receipts.labelFor(waiting, true), '2/3 delivered · 1/3 read');
});

test('missing or odd counts never show a false read state', () => {
  assert.equal(Receipts.statusFor({}), 'sent');
  assert.equal(Receipts.statusFor(null), 'sent');
  assert.equal(Receipts.statusFor({ totalRecipients: 0, readCount: 5 }), 'sent');
  assert.equal(Receipts.labelFor({ totalRecipients: 2, readCount: 1 }, false), 'Read');
});

test('read acknowledgements only move forward to displayed messages', () => {
  assert.equal(Receipts.nextReadTarget(0, [1, 2, 3]), 3);
  assert.equal(Receipts.nextReadTarget(3, [1, 2, 3]), null);
  assert.equal(Receipts.nextReadTarget(3, [1, 2, 3, 4]), 4);
  assert.equal(Receipts.nextReadTarget(4, [2, 3]), null);
  assert.equal(Receipts.nextReadTarget(null, []), null);
});

function fakeDeliveryServer(startWatermark) {
  const state = { watermark: startWatermark, requests: [] };
  async function post(messageId) {
    state.requests.push(messageId);
    if (messageId <= state.watermark) return { ok: true, messageId, unchanged: true };
    const expected = state.watermark + 1;
    if (messageId !== expected) {
      const error = new Error('Acknowledge messages in order.');
      error.status = 409;
      error.data = { expectedMessageId: expected };
      throw error;
    }
    state.watermark = messageId;
    return { ok: true, messageId };
  }
  return { state, post };
}

test('received messages are acknowledged one by one in order', async () => {
  const server = fakeDeliveryServer(4);
  const queue = Receipts.createDeliveryQueue({ post: server.post });

  await queue.push([7, 5, 6]);
  assert.deepEqual(server.state.requests, [5, 6, 7]);
  assert.equal(server.state.watermark, 7);
  assert.equal(queue.ackedThrough(), 7);
  assert.deepEqual(queue.pending(), []);
});

test('a later message id cannot acknowledge earlier undelivered messages', async () => {
  const server = fakeDeliveryServer(0);
  const queue = Receipts.createDeliveryQueue({ post: server.post });

  await queue.push([3]);
  assert.deepEqual(server.state.requests, [3], 'the jump is refused, not retried as proof');
  assert.equal(server.state.watermark, 0);
  assert.deepEqual(queue.pending(), [3], 'the message stays pending until the gap is filled');
  assert.equal(queue.isBlocked(), true);

  // Once the earlier message arrives the queue continues from the correct id.
  await queue.push([1, 2]);
  assert.equal(server.state.watermark, 3);
  assert.deepEqual(server.state.requests, [3, 1, 2, 3]);
  assert.deepEqual(queue.pending(), []);
});

test('duplicate acknowledgements have no duplicate effect', async () => {
  const server = fakeDeliveryServer(0);
  const queue = Receipts.createDeliveryQueue({ post: server.post });

  await Promise.all([queue.push([1, 2, 3]), queue.push([1, 2, 3])]);
  await queue.push([1, 2, 3]);

  assert.deepEqual(server.state.requests, [1, 2, 3]);
  assert.equal(server.state.watermark, 3);
  assert.deepEqual(queue.pending(), []);
});

// ---------------------------------------------------------------------------
// Part 2: real server integration
// ---------------------------------------------------------------------------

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
    organizationName: 'Receipts UI Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'Receipts UI College',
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

async function sendMessage(conversationId, cookie, body, extra = {}) {
  const result = await api(`/api/chat/conversations/${conversationId}/messages`, {
    method: 'POST',
    cookie,
    body: { body, ...extra }
  });
  assert.equal(result.status, 201, result.text);
  return result.json.message;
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

function read(conversationId, messageId, cookie) {
  return api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie,
    body: { messageId }
  });
}

before(async () => {
  await startServer();
  await register('sender', 'Sender Account', 'sender@receipts-ui.test', 'optometrist');
  await register('reader', 'Reader Account', 'reader@receipts-ui.test', 'student');
  await register('third', 'Third Account', 'third@receipts-ui.test', 'student');

  const created = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.sender,
    body: { type: 'direct', memberIds: [ids.reader] }
  });
  assert.equal(created.status, 201, created.text);
  state.directId = created.json.conversation.id;
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('the recipient receives a message, acknowledges it, and the sender sees delivered', async () => {
  const conversationId = state.directId;
  const message = await sendMessage(conversationId, cookies.sender, 'Hello from the UI test');
  state.firstMessage = message.id;

  // The send response is not delivery: the sender still sees "sent".
  const beforeReceive = await receipts(conversationId, message.id, cookies.sender);
  assert.equal(beforeReceive.status, 200, beforeReceive.text);
  assert.equal(Receipts.statusFor(beforeReceive.json), 'sent');

  // The recipient's client fetches the thread, then acknowledges what it got.
  const thread = await api(`/api/chat/conversations/${conversationId}/messages`, {
    cookie: cookies.reader
  });
  assert.equal(thread.status, 200, thread.text);
  assert.deepEqual(
    thread.json.messages.map((row) => row.id),
    [message.id]
  );

  const ack = await deliver(conversationId, message.id, cookies.reader);
  assert.equal(ack.status, 200, ack.text);

  const afterAck = await receipts(conversationId, message.id, cookies.sender);
  assert.equal(Receipts.statusFor(afterAck.json), 'delivered');
  assert.equal(afterAck.json.deliveredCount, 1);
  assert.equal(afterAck.json.readCount, 0);
  assert.deepEqual(afterAck.json.deliveredBy.map((row) => row.id), [ids.reader]);
});

test('the sender sees read after the recipient opens the displayed message', async () => {
  const conversationId = state.directId;
  const opened = await read(conversationId, state.firstMessage, cookies.reader);
  assert.equal(opened.status, 200, opened.text);

  const summary = await receipts(conversationId, state.firstMessage, cookies.sender);
  assert.equal(Receipts.statusFor(summary.json), 'read');
  assert.equal(summary.json.readCount, 1);
  assert.deepEqual(summary.json.readBy.map((row) => row.id), [ids.reader]);
});

test('repeated delivery acknowledgements change nothing', async () => {
  const conversationId = state.directId;
  const again = await deliver(conversationId, state.firstMessage, cookies.reader);
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.unchanged, true);

  const second = await api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.reader,
    body: { messageId: state.firstMessage }
  });
  assert.equal(second.status, 200, second.text);

  const summary = await receipts(conversationId, state.firstMessage, cookies.sender);
  assert.equal(summary.json.deliveredCount, 1);
  assert.equal(summary.json.readCount, 1);
});

test('partial reading keeps newer messages unread', async () => {
  const conversationId = state.directId;
  const second = await sendMessage(conversationId, cookies.sender, 'Second UI message');
  const third = await sendMessage(conversationId, cookies.sender, 'Third UI message');
  state.secondMessage = second.id;
  state.thirdMessage = third.id;

  const thread = await api(`/api/chat/conversations/${conversationId}/messages?after=${state.firstMessage}`, {
    cookie: cookies.reader
  });
  assert.equal(thread.status, 200, thread.text);
  assert.deepEqual(
    thread.json.messages.map((row) => row.id),
    [second.id, third.id],
    'polling returns only newer messages'
  );

  await deliver(conversationId, second.id, cookies.reader);
  await deliver(conversationId, third.id, cookies.reader);
  const partial = await read(conversationId, second.id, cookies.reader);
  assert.equal(partial.status, 200, partial.text);

  const secondSummary = await receipts(conversationId, second.id, cookies.sender);
  const thirdSummary = await receipts(conversationId, third.id, cookies.sender);
  assert.equal(secondSummary.json.readCount, 1);
  assert.equal(thirdSummary.json.readCount, 0, 'the newer message is still unread');
  assert.equal(Receipts.statusFor(secondSummary.json), 'read');
  assert.equal(Receipts.statusFor(thirdSummary.json), 'delivered');

  const unread = await api('/api/chat/unread-count', { cookie: cookies.reader });
  assert.equal(unread.json.count, 1, 'unread count keeps the newer message');

  await read(conversationId, third.id, cookies.reader);
  const unreadAfter = await api('/api/chat/unread-count', { cookie: cookies.reader });
  assert.equal(unreadAfter.json.count, 0);

  const newest = await receipts(conversationId, third.id, cookies.sender);
  assert.equal(Receipts.statusFor(newest.json), 'read');
});

test('group counts are aggregated and only the sender sees names', async () => {
  const created = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.sender,
    body: { type: 'group', title: 'Receipts UI Group', memberIds: [ids.reader, ids.third] }
  });
  assert.equal(created.status, 201, created.text);
  const groupId = created.json.conversation.id;
  state.groupId = groupId;

  const message = await sendMessage(groupId, cookies.sender, 'Group receipt message');
  state.groupMessage = message.id;

  const fresh = await receipts(groupId, message.id, cookies.sender);
  assert.equal(fresh.json.totalRecipients, 2);
  assert.equal(Receipts.statusFor(fresh.json), 'sent');
  assert.equal(Receipts.labelFor(fresh.json, true), '0/2 delivered · 0/2 read');

  await deliver(groupId, message.id, cookies.reader);
  const oneDelivered = await receipts(groupId, message.id, cookies.sender);
  assert.equal(oneDelivered.json.deliveredCount, 1);
  assert.equal(Receipts.statusFor(oneDelivered.json), 'sent');

  await deliver(groupId, message.id, cookies.third);
  await read(groupId, message.id, cookies.reader);
  const partiallyRead = await receipts(groupId, message.id, cookies.sender);
  assert.equal(partiallyRead.json.deliveredCount, 2);
  assert.equal(partiallyRead.json.readCount, 1);
  assert.equal(Receipts.statusFor(partiallyRead.json), 'delivered');
  assert.equal(Receipts.labelFor(partiallyRead.json, true), '2/2 delivered · 1/2 read');
  assert.deepEqual(partiallyRead.json.readBy.map((row) => row.id), [ids.reader]);

  await read(groupId, message.id, cookies.third);
  const complete = await receipts(groupId, message.id, cookies.sender);
  assert.equal(Receipts.statusFor(complete.json), 'read');

  // Another member may read the counts but never the member names.
  const asMember = await receipts(groupId, message.id, cookies.reader);
  assert.equal(asMember.status, 200, asMember.text);
  assert.equal(asMember.json.deliveredCount, 2);
  assert.equal(asMember.json.readCount, 2);
  assert.equal(asMember.json.deliveredBy, undefined);
  assert.equal(asMember.json.readBy, undefined);
});

test('reopening the conversation keeps the same indicators', async () => {
  const conversationId = state.directId;
  const thread = await api(`/api/chat/conversations/${conversationId}/messages`, {
    cookie: cookies.sender
  });
  assert.equal(thread.status, 200, thread.text);
  const ordered = thread.json.messages.map((row) => row.id);
  assert.deepEqual(ordered, [...ordered].sort((a, b) => a - b), 'message order is unchanged');

  const first = await receipts(conversationId, state.firstMessage, cookies.sender);
  const newest = await receipts(conversationId, state.thirdMessage, cookies.sender);
  assert.equal(Receipts.statusFor(first.json), 'read');
  assert.equal(Receipts.statusFor(newest.json), 'read');
  assert.equal(first.json.deliveredBy.length, 1);
});

test('attachments and unread counts still work', async () => {
  const conversationId = state.directId;
  await read(conversationId, state.thirdMessage, cookies.reader);

  const withAttachment = await sendMessage(conversationId, cookies.sender, 'A photo', {
    attachment: { name: 'dot.png', dataUrl: PNG_DATA_URL }
  });
  state.attachmentMessage = withAttachment.id;
  assert.ok(withAttachment.attachment, 'the sender gets the attachment back');
  assert.equal(withAttachment.attachment.type, 'image');

  const unread = await api('/api/chat/unread-count', { cookie: cookies.reader });
  assert.equal(unread.json.count, 1, 'the new message is unread for the recipient');

  const thread = await api(`/api/chat/conversations/${conversationId}/messages?after=${state.thirdMessage}`, {
    cookie: cookies.reader
  });
  assert.equal(thread.status, 200, thread.text);
  assert.equal(thread.json.messages.length, 1);
  assert.equal(thread.json.messages[0].attachment.name, 'dot.png');
  assert.equal(thread.json.messages[0].mine, false, 'a received message has no receipt indicator');

  await deliver(conversationId, withAttachment.id, cookies.reader);
  const deliveredSummary = await receipts(conversationId, withAttachment.id, cookies.sender);
  assert.equal(Receipts.statusFor(deliveredSummary.json), 'delivered');

  await read(conversationId, withAttachment.id, cookies.reader);
  const summary = await receipts(conversationId, withAttachment.id, cookies.sender);
  assert.equal(Receipts.statusFor(summary.json), 'read');

  const unreadAfter = await api('/api/chat/unread-count', { cookie: cookies.reader });
  assert.equal(unreadAfter.json.count, 0);
});
