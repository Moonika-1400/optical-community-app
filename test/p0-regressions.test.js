'use strict';

/*
 * Regression tests for the five P0 defects found in the read-only audit.
 * Uses a throwaway SQLite database, temporary uploads and test-only accounts.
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
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-p0-'));
const DB_FILE = path.join(TEST_DIR, 'p0.db');
const PASSWORD = 'Password123!';
const ADMIN_EMAIL = 'admin@p0.test';
const ADMIN_PASSWORD = 'AdminPass123!';

let child = null;
let baseUrl = '';
let serverOutput = '';
const cookies = {};
const ids = {};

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
      ADMIN_EMAIL,
      ADMIN_PASSWORD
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
    organizationName: 'P0 Eye Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'P0 College',
    studyState: 'Maharashtra',
    studyCity: 'Pune',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  trainer: {}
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

async function login(email, password) {
  const result = await api('/api/login', { method: 'POST', body: { email, password } });
  assert.equal(result.status, 200, result.text);
  return result.cookie;
}

before(async () => {
  await startServer();
  cookies.admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  await register('owner', 'Owner Account', 'owner@p0.test', 'optometrist');
  await register('member', 'Member Account', 'member@p0.test', 'student');
  await register('trainer', 'Trainer Account', 'trainer@p0.test', 'trainer');
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('new personal chat returns a usable conversation and reuses it', async () => {
  const created = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.member,
    body: { type: 'direct', memberIds: [ids.owner] }
  });
  assert.equal(created.status, 201, created.text);
  assert.ok(Number.isFinite(created.json.conversation.id), 'conversation id is a number');
  assert.equal(created.json.conversation.type, 'direct');
  assert.ok(created.json.conversation.members.length >= 2);

  const conversationId = created.json.conversation.id;
  const sent = await api(`/api/chat/conversations/${conversationId}/messages`, {
    method: 'POST',
    cookie: cookies.member,
    body: { body: 'Personal regression message' }
  });
  assert.equal(sent.status, 201, sent.text);
  assert.equal(sent.json.message.body, 'Personal regression message');

  const thread = await api(`/api/chat/conversations/${conversationId}/messages`, {
    cookie: cookies.owner
  });
  assert.equal(thread.status, 200, thread.text);
  assert.ok(thread.json.messages.some((item) => item.body === 'Personal regression message'));

  const reused = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.owner,
    body: { type: 'direct', memberIds: [ids.member] }
  });
  assert.equal(reused.status, 200, reused.text);
  assert.equal(reused.json.conversation.id, conversationId);
});

test('new group chat returns a usable conversation and works', async () => {
  const created = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.owner,
    body: {
      type: 'group',
      title: 'P0 Regression Group',
      memberIds: [ids.member, ids.trainer]
    }
  });
  assert.equal(created.status, 201, created.text);
  assert.ok(Number.isFinite(created.json.conversation.id), 'group id is a number');
  assert.equal(created.json.conversation.type, 'group');
  assert.equal(created.json.conversation.title, 'P0 Regression Group');
  assert.equal(created.json.conversation.members.length, 3);

  const groupId = created.json.conversation.id;
  const sent = await api(`/api/chat/conversations/${groupId}/messages`, {
    method: 'POST',
    cookie: cookies.trainer,
    body: { body: 'Group regression message' }
  });
  assert.equal(sent.status, 201, sent.text);

  const thread = await api(`/api/chat/conversations/${groupId}/messages`, {
    cookie: cookies.member
  });
  assert.equal(thread.status, 200, thread.text);
  assert.ok(thread.json.messages.some((item) => item.body === 'Group regression message'));
});

test('live-class room returns persisted questions and chat', async () => {
  const approved = await api(`/api/admin/users/${ids.trainer}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'approve_trainer' }
  });
  assert.equal(approved.status, 200, approved.text);

  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.trainer,
    body: {
      title: 'P0 Live Class',
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      durationMinutes: 60
    }
  });
  assert.equal(created.status, 201, created.text);
  const liveId = created.json.liveClass.id;

  const joined = await api(`/api/live-classes/${liveId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(joined.status, 200, joined.text);
  const chat = await api(`/api/live-classes/${liveId}/chat`, {
    method: 'POST',
    cookie: cookies.member,
    body: { body: 'Live room regression chat' }
  });
  assert.equal(chat.status, 201, chat.text);
  const question = await api(`/api/live-classes/${liveId}/questions`, {
    method: 'POST',
    cookie: cookies.member,
    body: { question: 'Live room regression question?' }
  });
  assert.equal(question.status, 201, question.text);

  const room = await api(`/api/live-classes/${liveId}`, { cookie: cookies.member });
  assert.equal(room.status, 200, room.text);
  assert.equal(room.json.liveClass.id, liveId);
  assert.ok(room.json.chat.some((item) => item.body === 'Live room regression chat'));
  const stored = room.json.questions.find(
    (item) => item.question === 'Live room regression question?'
  );
  assert.ok(stored, 'question is returned');
  assert.equal(stored.asker.id, ids.member);
  assert.equal(room.json.attending, true);
});

test('certificate detail returns data and bad codes return 404', async () => {
  const approved = await api(`/api/admin/users/${ids.trainer}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'approve_trainer' }
  });
  assert.equal(approved.status, 200, approved.text);

  const course = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.trainer,
    body: {
      title: 'P0 Certificate Course',
      summary: 'Regression course',
      category: 'Optometry',
      level: 'Beginner'
    }
  });
  assert.equal(course.status, 201, course.text);
  const courseId = course.json.course.id;
  const lesson = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.trainer,
    body: { title: 'P0 Lesson', kind: 'text', content: 'Lesson body' }
  });
  assert.equal(lesson.status, 201, lesson.text);
  const published = await api(`/api/courses/${courseId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { isPublished: true }
  });
  assert.equal(published.status, 200, published.text);

  const enrolled = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);
  const completed = await api(`/api/lessons/${lesson.json.lesson.id}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(completed.status, 200, completed.text);
  const certificate = completed.json.certificate;
  assert.ok(certificate && certificate.code, 'certificate is issued');

  const detail = await api(`/api/certificates/${certificate.code.toLowerCase()}`, {
    cookie: cookies.member
  });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.certificate.code, certificate.code);
  assert.equal(detail.json.certificate.courseTitle, 'P0 Certificate Course');
  assert.equal(detail.json.certificate.recipientName, 'Member Account');

  const missing = await api('/api/certificates/OC-DOES-NOT-EXIST', {
    cookie: cookies.member
  });
  assert.equal(missing.status, 404, missing.text);
  assert.match(missing.json.error, /not found/i);

  const stillAlive = await api('/api/health');
  assert.equal(stillAlive.status, 200, 'server still responds after an unknown code');
});

test('certificate lists return objects and empty lists stay empty', async () => {
  const mine = await api('/api/certificates/mine', { cookie: cookies.member });
  assert.equal(mine.status, 200, mine.text);
  assert.ok(Array.isArray(mine.json.certificates));
  assert.ok(mine.json.certificates.length >= 1);
  for (const item of mine.json.certificates) {
    assert.equal(typeof item, 'object');
    assert.ok(item.code, 'certificate code is present');
    assert.ok(item.courseTitle, 'certificate course title is present');
    assert.ok(item.recipientName, 'certificate recipient is present');
  }

  const empty = await api('/api/certificates/mine', { cookie: cookies.owner });
  assert.equal(empty.status, 200, empty.text);
  assert.deepEqual(empty.json.certificates, []);

  const courses = await api('/api/courses', { cookie: cookies.member });
  assert.equal(courses.status, 200, courses.text);
  assert.ok(courses.json.certificates.length >= 1);
  assert.ok(courses.json.certificates[0].code, 'course certificate code is present');

  const emptyCourses = await api('/api/courses', { cookie: cookies.owner });
  assert.equal(emptyCourses.status, 200, emptyCourses.text);
  assert.deepEqual(emptyCourses.json.certificates, []);
});

test('subscription returns real payments and an empty list safely', async () => {
  const empty = await api('/api/subscription', { cookie: cookies.owner });
  assert.equal(empty.status, 200, empty.text);
  assert.equal(empty.json.subscription.plan, 'free');
  assert.deepEqual(empty.json.payments, []);
  assert.ok(Array.isArray(empty.json.plans));

  const subscribed = await api('/api/subscription/subscribe', {
    method: 'POST',
    cookie: cookies.member,
    body: { plan: 'learner', reference: 'P0-REGRESSION' }
  });
  assert.equal(subscribed.status, 201, subscribed.text);
  assert.ok(subscribed.json.paymentId);

  const list = await api('/api/subscription', { cookie: cookies.member });
  assert.equal(list.status, 200, list.text);
  assert.equal(list.json.payments.length, 1);
  assert.equal(list.json.payments[0].plan, 'learner');
  assert.equal(list.json.payments[0].planName, 'Learner Plus');
  assert.equal(list.json.payments[0].reference, 'P0-REGRESSION');
  assert.equal(list.json.subscription.plan, 'learner');
});
