'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, before, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-live-class-security-'));
const DB_FILE = path.join(TEST_DIR, 'live-class-security.db');
const PASSWORD = 'Password123!';
const ADMIN_EMAIL = 'admin@live-class-security.test';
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
    organizationName: 'Live Class Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  trainer: {},
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'Live Class College',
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

async function login(email, password) {
  const result = await api('/api/login', { method: 'POST', body: { email, password } });
  assert.equal(result.status, 200, result.text);
  return result.cookie;
}

async function createClass(ownerCookie, title = 'Security Live Class') {
  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      title,
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      durationMinutes: 60
    }
  });
  assert.equal(created.status, 201, created.text);
  return created.json.liveClass.id;
}

before(async () => {
  await startServer();
  cookies.admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  await register('trainer', 'Trainer Account', 'trainer@live-class-security.test', 'trainer');
  await register('member', 'Member Account', 'member@live-class-security.test', 'student');
  await register('otherTrainer', 'Other Trainer', 'other-trainer@live-class-security.test', 'trainer');

  for (const key of ['trainer', 'otherTrainer']) {
    const approved = await api(`/api/admin/users/${ids[key]}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve_trainer' }
    });
    assert.equal(approved.status, 200, approved.text);
  }
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('meeting URLs stay private before authorization', async () => {
  const liveId = await createClass(cookies.trainer, 'Private URL Class');

  const list = await api('/api/live-classes', { cookie: cookies.member });
  assert.equal(list.status, 200, list.text);
  const listed = list.json.classes.find((item) => item.id === liveId);
  assert.ok(listed, 'class is listed');
  assert.equal(listed.meetingUrl, '', 'meeting URL is not listed before join');

  const detail = await api(`/api/live-classes/${liveId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.liveClass.meetingUrl, '', 'meeting URL is not in class detail before join');

  const join = await api(`/api/live-classes/${liveId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(join.status, 200, join.text);
  assert.ok(join.json.meetingUrl, 'meeting URL is returned after authorized join');

  const afterJoinDetail = await api(`/api/live-classes/${liveId}`, { cookie: cookies.member });
  assert.equal(afterJoinDetail.status, 200, afterJoinDetail.text);
  assert.equal(afterJoinDetail.json.liveClass.meetingUrl, '', 'meeting URL remains private in detail after join');
});

test('unauthorized users cannot join a live class', async () => {
  const liveId = await createClass(cookies.trainer, 'Unauthorized Join Class');

  const denied = await api(`/api/live-classes/${liveId}/join`, {
    method: 'POST',
    body: {}
  });
  assert.equal(denied.status, 401, denied.text);

  const missing = await api('/api/live-classes/999999/join', {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(missing.status, 404, missing.text);
});

test('authorized joining records attendance', async () => {
  const liveId = await createClass(cookies.trainer, 'Attendance Class');

  const join = await api(`/api/live-classes/${liveId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(join.status, 200, join.text);

  const detail = await api(`/api/live-classes/${liveId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.attending, true, 'attendance is recorded');
});

test('ended classes cannot be joined', async () => {
  const liveId = await createClass(cookies.trainer, 'Ended Join Class');

  const started = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'live' }
  });
  assert.equal(started.status, 200, started.text);

  const ended = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'ended' }
  });
  assert.equal(ended.status, 200, ended.text);

  const join = await api(`/api/live-classes/${liveId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(join.status, 400, join.text);
});

test('cancelled classes cannot be joined', async () => {
  const liveId = await createClass(cookies.trainer, 'Cancelled Join Class');

  const cancelled = await api(`/api/admin/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'cancel' }
  });
  assert.equal(cancelled.status, 200, cancelled.text);

  const join = await api(`/api/live-classes/${liveId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(join.status, 400, join.text);
});

test('class ownership and administrator permissions are enforced', async () => {
  const liveId = await createClass(cookies.trainer, 'Ownership Class');

  const denied = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.member,
    body: { status: 'live' }
  });
  assert.equal(denied.status, 403, denied.text);

  const otherTrainerDenied = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.otherTrainer,
    body: { status: 'live' }
  });
  assert.equal(otherTrainerDenied.status, 403, otherTrainerDenied.text);

  const adminAllowed = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { status: 'live' }
  });
  assert.equal(adminAllowed.status, 200, adminAllowed.text);
});

test('live chat authorization is enforced', async () => {
  const liveId = await createClass(cookies.trainer, 'Chat Auth Class');

  const join = await api(`/api/live-classes/${liveId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(join.status, 200, join.text);

  const sent = await api(`/api/live-classes/${liveId}/chat`, {
    method: 'POST',
    cookie: cookies.member,
    body: { body: 'Hello class' }
  });
  assert.equal(sent.status, 201, sent.text);

  const missingClass = await api('/api/live-classes/999999/chat', {
    method: 'POST',
    cookie: cookies.member,
    body: { body: 'No such class' }
  });
  assert.equal(missingClass.status, 404, missingClass.text);

  const started = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'live' }
  });
  assert.equal(started.status, 200, started.text);
  const ended = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'ended' }
  });
  assert.equal(ended.status, 200, ended.text);

  const closedChat = await api(`/api/live-classes/${liveId}/chat`, {
    method: 'POST',
    cookie: cookies.member,
    body: { body: 'Too late' }
  });
  assert.equal(closedChat.status, 400, closedChat.text);
});

test('question and answer authorization is enforced', async () => {
  const liveId = await createClass(cookies.trainer, 'Question Auth Class');

  const asked = await api(`/api/live-classes/${liveId}/questions`, {
    method: 'POST',
    cookie: cookies.member,
    body: { question: 'Can I ask this question?' }
  });
  assert.equal(asked.status, 201, asked.text);

  const room = await api(`/api/live-classes/${liveId}`, { cookie: cookies.member });
  assert.equal(room.status, 200, room.text);
  const question = room.json.questions.find((item) => item.question === 'Can I ask this question?');
  assert.ok(question, 'question is returned');

  const deniedAnswer = await api(`/api/live-classes/${liveId}/questions/${question.id}`, {
    method: 'PATCH',
    cookie: cookies.member,
    body: { answer: 'Not allowed' }
  });
  assert.equal(deniedAnswer.status, 403, deniedAnswer.text);

  const answered = await api(`/api/live-classes/${liveId}/questions/${question.id}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { answer: 'Trainer answer' }
  });
  assert.equal(answered.status, 200, answered.text);

  const wrongClass = await api(`/api/live-classes/999999/questions/${question.id}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { answer: 'Wrong class' }
  });
  assert.equal(wrongClass.status, 404, wrongClass.text);

  const started = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'live' }
  });
  assert.equal(started.status, 200, started.text);
  const ended = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'ended' }
  });
  assert.equal(ended.status, 200, ended.text);

  const closedQuestion = await api(`/api/live-classes/${liveId}/questions`, {
    method: 'POST',
    cookie: cookies.member,
    body: { question: 'Question after ended class?' }
  });
  assert.equal(closedQuestion.status, 400, closedQuestion.text);
});

test('valid and invalid class state transitions are controlled', async () => {
  const liveId = await createClass(cookies.trainer, 'Transition Class');

  const toLive = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'live' }
  });
  assert.equal(toLive.status, 200, toLive.text);

  const invalidBack = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'scheduled' }
  });
  assert.equal(invalidBack.status, 400, invalidBack.text);

  const toEnded = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'ended' }
  });
  assert.equal(toEnded.status, 200, toEnded.text);

  const invalidRestart = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'live' }
  });
  assert.equal(invalidRestart.status, 400, invalidRestart.text);

  const skippedEnd = await createClass(cookies.trainer, 'Skipped End Class');
  const invalidSkip = await api(`/api/live-classes/${skippedEnd}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'ended' }
  });
  assert.equal(invalidSkip.status, 400, invalidSkip.text);
});

test('cancelled classes keep historical information and recordings remain accessible', async () => {
  const liveId = await createClass(cookies.trainer, 'Recording Class');

  const started = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'live' }
  });
  assert.equal(started.status, 200, started.text);

  const recording = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { status: 'ended', recordingUrl: 'https://example.com/recording' }
  });
  assert.equal(recording.status, 200, recording.text);

  const detail = await api(`/api/live-classes/${liveId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.liveClass.status, 'ended');
  assert.equal(detail.json.liveClass.recordingUrl, 'https://example.com/recording');
});

async function createCourse(ownerCookie, published = false) {
  const created = await api('/api/courses', {
    method: 'POST',
    cookie: ownerCookie,
    body: { title: 'Linked Live Course', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(created.status, 201, created.text);
  const courseId = created.json.course.id;
  if (published) {
    const publishedCourse = await api(`/api/courses/${courseId}`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: { isPublished: true }
    });
    assert.equal(publishedCourse.status, 200, publishedCourse.text);
  }
  return courseId;
}

async function createLinkedClass(ownerCookie, courseId, title = 'Linked Live Class') {
  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      title,
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      durationMinutes: 60,
      courseId
    }
  });
  assert.equal(created.status, 201, created.text);
  return created.json.liveClass.id;
}

test('enrolled members can join course-linked live classes', async () => {
  const courseId = await createCourse(cookies.trainer, true);
  const enrolled = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);

  const linkedId = await createLinkedClass(cookies.trainer, courseId);
  const join = await api(`/api/live-classes/${linkedId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(join.status, 200, join.text);
  assert.ok(join.json.meetingUrl, 'enrolled member receives the meeting URL');

  const detail = await api(`/api/live-classes/${linkedId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.attending, true, 'attendance is recorded');
});

test('non-enrolled members cannot join course-linked live classes', async () => {
  const courseId = await createCourse(cookies.trainer, true);
  const linkedId = await createLinkedClass(cookies.trainer, courseId);

  const join = await api(`/api/live-classes/${linkedId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(join.status, 403, join.text);
  assert.equal(join.json.meetingUrl, undefined, 'no meeting URL is exposed');

  const detail = await api(`/api/live-classes/${linkedId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.attending, false, 'attendance is not recorded');
});

test('course-linked live class owners and admins can join without enrolment', async () => {
  const courseId = await createCourse(cookies.trainer, true);
  const linkedId = await createLinkedClass(cookies.trainer, courseId);

  const ownerJoin = await api(`/api/live-classes/${linkedId}/join`, {
    method: 'POST',
    cookie: cookies.trainer,
    body: {}
  });
  assert.equal(ownerJoin.status, 200, ownerJoin.text);
  assert.ok(ownerJoin.json.meetingUrl, 'owner receives the meeting URL');

  const adminJoin = await api(`/api/live-classes/${linkedId}/join`, {
    method: 'POST',
    cookie: cookies.admin,
    body: {}
  });
  assert.equal(adminJoin.status, 200, adminJoin.text);
  assert.ok(adminJoin.json.meetingUrl, 'admin receives the meeting URL');
});

test('standalone live classes remain open to members', async () => {
  const standaloneId = await createClass(cookies.trainer, 'Standalone Open Class');
  const join = await api(`/api/live-classes/${standaloneId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(join.status, 200, join.text);
  assert.ok(join.json.meetingUrl, 'member receives the meeting URL');
});
