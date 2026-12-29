'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { test, before, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-stage10-regression-'));
const DB_FILE = path.join(TEST_DIR, 'stage10-regression.db');
const PASSWORD = 'Password123!';
const ADMIN_EMAIL = 'admin@stage10-regression.test';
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
    organizationName: 'Stage 10 Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'Stage 10 College',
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

async function approveTrainer(key) {
  const result = await api(`/api/admin/users/${ids[key]}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'approve_trainer' }
  });
  assert.equal(result.status, 200, result.text);
}

before(async () => {
  await startServer();
  cookies.admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  await register('approvedTrainer', 'Approved Trainer', 'approved-trainer@stage10.test', 'trainer');
  await register('unapprovedTrainer', 'Unapproved Trainer', 'unapproved-trainer@stage10.test', 'trainer');
  await register('otherTrainer', 'Other Trainer', 'other-trainer@stage10.test', 'trainer');
  await register('member', 'Member Account', 'member@stage10.test', 'student');
  await register('blockedUser', 'Blocked User', 'blocked@stage10.test', 'student');
  await approveTrainer('approvedTrainer');
  await approveTrainer('otherTrainer');
});

test('admin panel timestamp displays use formatAdminDate', () => {
  const source = fs.readFileSync(path.join(ROOT, 'public', 'admin-panel', 'assets', 'app.js'), 'utf8');
  assert.equal((source.match(/escapeHtml\(formatAdminDate\(a\.createdAt\)\)/g) || []).length, 2);
  assert.equal((source.match(/escapeHtml\(formatAdminDate\(c\.scheduledAt\)\)/g) || []).length, 1);
  assert.ok(!source.includes("escapeHtml(a.createdAt || '')"));
  assert.ok(!source.includes("escapeHtml(c.scheduledAt || '')"));

  const match = source.match(/function formatAdminDate\(value\) \{[\s\S]*?\n  \}/);
  assert.ok(match, 'formatAdminDate helper exists');
  const formatAdminDate = new Function('return ' + match[0].replace(/^function formatAdminDate/, 'function formatAdminDate'))();
  // evaluate in global scope by wrapping
  const fn = new Function(match[0] + '\nreturn formatAdminDate;')();
  assert.equal(fn(null), 'Not set');
  assert.equal(fn(undefined), 'Not set');
  assert.equal(fn('   '), 'Not set');
  assert.equal(fn('not-a-date'), 'not-a-date');
  assert.notEqual(fn('2026-01-02 03:04:05'), '2026-01-02 03:04:05');
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('course catalogue hides unpublished courses from non-managers', async () => {
  const unpublished = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Hidden Catalogue Course', summary: 'Hidden', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(unpublished.status, 201, unpublished.text);
  const unpublishedId = unpublished.json.course.id;
  await api(`/api/courses/${unpublishedId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { isPublished: false }
  });

  const published = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Visible Catalogue Course', summary: 'Visible', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(published.status, 201, published.text);
  const publishedId = published.json.course.id;
  await api(`/api/courses/${publishedId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { isPublished: true }
  });

  const memberList = await api('/api/courses', { cookie: cookies.member });
  assert.equal(memberList.status, 200, memberList.text);
  assert.ok(memberList.json.courses.some((course) => course.id === publishedId));
  assert.ok(!memberList.json.courses.some((course) => course.id === unpublishedId));

  const ownerList = await api('/api/courses', { cookie: cookies.approvedTrainer });
  assert.equal(ownerList.status, 200, ownerList.text);
  assert.ok(ownerList.json.courses.some((course) => course.id === unpublishedId));

  const adminList = await api('/api/courses', { cookie: cookies.admin });
  assert.equal(adminList.status, 200, adminList.text);
  assert.ok(adminList.json.courses.some((course) => course.id === unpublishedId));
});

test('expired memberships are rejected for paid course enrolment', async () => {
  const course = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Expired Membership Course', summary: 'Paid', category: 'Optometry', level: 'Beginner', price: 1000 }
  });
  assert.equal(course.status, 201, course.text);
  const courseId = course.json.course.id;
  await api(`/api/courses/${courseId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { isPublished: true }
  });

  const requested = await api('/api/subscription/subscribe', {
    method: 'POST',
    cookie: cookies.member,
    body: { plan: 'learner', reference: 'STAGE10-EXPIRED' }
  });
  assert.equal(requested.status, 201, requested.text);

  const subscriptions = await api('/api/admin/subscriptions', { cookie: cookies.admin });
  assert.equal(subscriptions.status, 200, subscriptions.text);
  const subscription = subscriptions.json.subscriptions.find((item) => item.userId === ids.member);
  assert.ok(subscription, 'member subscription exists');

  const activated = await api(`/api/admin/subscriptions/${subscription.id}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'activate' }
  });
  assert.equal(activated.status, 200, activated.text);

  const Database = require('better-sqlite3');
  const db = new Database(DB_FILE);
  db.prepare('UPDATE subscriptions SET expires_at = ? WHERE user_id = ?').run(
    new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    ids.member
  );
  db.close();

  const detail = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.course.membershipRequired, true);
  assert.equal(detail.json.course.canEnroll, false);

  const denied = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(denied.status, 403, denied.text);
});

test('video URLs and material metadata are hidden from non-enrolled users', async () => {
  const course = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Protected Media Course', summary: 'Media', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(course.status, 201, course.text);
  const courseId = course.json.course.id;
  await api(`/api/courses/${courseId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { isPublished: true }
  });

  const videoLesson = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: {
      title: 'Protected Video Lesson',
      kind: 'video',
      content: 'Video notes',
      videoUrl: 'https://example.com/protected-video.mp4'
    }
  });
  assert.equal(videoLesson.status, 201, videoLesson.text);

  const materialData = 'data:text/plain;base64,' + Buffer.from('Protected material').toString('base64');
  const materialLesson = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: {
      title: 'Protected Material Lesson',
      kind: 'material',
      content: 'Material notes',
      attachment: { name: 'protected.txt', dataUrl: materialData }
    }
  });
  assert.equal(materialLesson.status, 201, materialLesson.text);

  const hidden = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(hidden.status, 200, hidden.text);
  const hiddenVideo = hidden.json.lessons.find((lesson) => lesson.id === videoLesson.json.lesson.id);
  assert.equal(hiddenVideo.content, '');
  assert.equal(hiddenVideo.videoUrl, '');
  const hiddenMaterial = hidden.json.lessons.find((lesson) => lesson.id === materialLesson.json.lesson.id);
  assert.equal(hiddenMaterial.materialPath, '');
  assert.equal(hiddenMaterial.materialName, '');

  const enrolled = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);

  const visible = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(visible.status, 200, visible.text);
  const visibleVideo = visible.json.lessons.find((lesson) => lesson.id === videoLesson.json.lesson.id);
  assert.equal(visibleVideo.content, 'Video notes');
  assert.equal(visibleVideo.videoUrl, 'https://example.com/protected-video.mp4');
  const visibleMaterial = visible.json.lessons.find((lesson) => lesson.id === materialLesson.json.lesson.id);
  assert.ok(visibleMaterial.materialPath, 'enrolled student can see material path');
  assert.equal(visibleMaterial.materialName, 'protected.txt');
});

test('lesson progress is tracked and completion issues one certificate', async () => {
  const course = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Progress Certificate Course', summary: 'Progress', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(course.status, 201, course.text);
  const courseId = course.json.course.id;
  await api(`/api/courses/${courseId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { isPublished: true }
  });

  const firstLesson = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'First Progress Lesson', kind: 'text', content: 'First' }
  });
  assert.equal(firstLesson.status, 201, firstLesson.text);
  const secondLesson = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Second Progress Lesson', kind: 'text', content: 'Second' }
  });
  assert.equal(secondLesson.status, 201, secondLesson.text);

  const enrolled = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);

  const firstCompleted = await api(`/api/lessons/${firstLesson.json.lesson.id}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(firstCompleted.status, 200, firstCompleted.text);
  assert.equal(firstCompleted.json.certificate, null, 'certificate is not issued early');

  const midDetail = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(midDetail.status, 200, midDetail.text);
  assert.equal(midDetail.json.course.completedLessons, 1);
  assert.equal(midDetail.json.course.progress, 50);

  const secondCompleted = await api(`/api/lessons/${secondLesson.json.lesson.id}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(secondCompleted.status, 200, secondCompleted.text);
  assert.ok(secondCompleted.json.certificate && secondCompleted.json.certificate.code, 'certificate is issued');

  const finalDetail = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(finalDetail.status, 200, finalDetail.text);
  assert.equal(finalDetail.json.course.completedLessons, 2);
  assert.equal(finalDetail.json.course.progress, 100);

  const repeated = await api(`/api/lessons/${secondLesson.json.lesson.id}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(repeated.status, 200, repeated.text);
  assert.equal(repeated.json.certificate.code, secondCompleted.json.certificate.code, 'certificate is not duplicated');

  const mine = await api('/api/certificates/mine', { cookie: cookies.member });
  assert.equal(mine.status, 200, mine.text);
  const matching = mine.json.certificates.filter((item) => item.code === secondCompleted.json.certificate.code);
  assert.equal(matching.length, 1, 'only one certificate exists');
});

test('live class creation requires an approved trainer or administrator', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();

  const unauthenticated = await api('/api/live-classes', {
    method: 'POST',
    body: { title: 'Unauthenticated Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(unauthenticated.status, 401, unauthenticated.text);

  const student = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.member,
    body: { title: 'Student Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(student.status, 403, student.text);

  const unapproved = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.unapprovedTrainer,
    body: { title: 'Unapproved Trainer Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(unapproved.status, 403, unapproved.text);

  const approved = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Approved Trainer Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(approved.status, 201, approved.text);

  const admin = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.admin,
    body: { title: 'Administrator Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(admin.status, 201, admin.text);
});

test('scheduled and active classes appear in the default list; ended classes do not', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const scheduled = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Scheduled Visibility Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(scheduled.status, 201, scheduled.text);
  const scheduledId = scheduled.json.liveClass.id;

  const endedSource = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Ended Visibility Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(endedSource.status, 201, endedSource.text);
  const endedId = endedSource.json.liveClass.id;
  await api(`/api/live-classes/${endedId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'live' }
  });
  await api(`/api/live-classes/${endedId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'ended' }
  });

  const defaultList = await api('/api/live-classes', { cookie: cookies.member });
  assert.equal(defaultList.status, 200, defaultList.text);
  assert.ok(defaultList.json.classes.some((liveClass) => liveClass.id === scheduledId));
  assert.ok(!defaultList.json.classes.some((liveClass) => liveClass.id === endedId));

  const pastList = await api('/api/live-classes?tab=past', { cookie: cookies.member });
  assert.equal(pastList.status, 200, pastList.text);
  assert.ok(pastList.json.classes.some((liveClass) => liveClass.id === endedId));
});

test('meeting URLs stay private in administrator responses', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Admin Privacy Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(created.status, 201, created.text);
  const liveId = created.json.liveClass.id;

  const adminList = await api('/api/admin/live-classes', { cookie: cookies.admin });
  assert.equal(adminList.status, 200, adminList.text);
  const listed = adminList.json.classes.find((liveClass) => liveClass.id === liveId);
  assert.ok(listed, 'class is listed for administrators');
  assert.equal(listed.meetingUrl, '', 'meeting URL remains private in admin list');
});

test('cancelled classes reject chat and questions', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Cancelled Chat Question Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(created.status, 201, created.text);
  const liveId = created.json.liveClass.id;

  const cancelled = await api(`/api/admin/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'cancel' }
  });
  assert.equal(cancelled.status, 200, cancelled.text);

  const chat = await api(`/api/live-classes/${liveId}/chat`, {
    method: 'POST',
    cookie: cookies.member,
    body: { body: 'Should not be accepted' }
  });
  assert.equal(chat.status, 400, chat.text);

  const question = await api(`/api/live-classes/${liveId}/questions`, {
    method: 'POST',
    cookie: cookies.member,
    body: { question: 'Should this question be accepted?' }
  });
  assert.equal(question.status, 400, question.text);
});

test('question answers require trainer ownership or administrator access', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Question Ownership Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(created.status, 201, created.text);
  const liveId = created.json.liveClass.id;

  const firstQuestion = await api(`/api/live-classes/${liveId}/questions`, {
    method: 'POST',
    cookie: cookies.member,
    body: { question: 'First ownership question?' }
  });
  assert.equal(firstQuestion.status, 201, firstQuestion.text);

  const secondQuestion = await api(`/api/live-classes/${liveId}/questions`, {
    method: 'POST',
    cookie: cookies.member,
    body: { question: 'Second ownership question?' }
  });
  assert.equal(secondQuestion.status, 201, secondQuestion.text);

  const detail = await api(`/api/live-classes/${liveId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  const first = detail.json.questions.find((item) => item.question === 'First ownership question?');
  const second = detail.json.questions.find((item) => item.question === 'Second ownership question?');
  assert.ok(first && second, 'questions are returned');

  const otherTrainerDenied = await api(`/api/live-classes/${liveId}/questions/${first.id}`, {
    method: 'PATCH',
    cookie: cookies.otherTrainer,
    body: { answer: 'Not allowed' }
  });
  assert.equal(otherTrainerDenied.status, 403, otherTrainerDenied.text);

  const memberDenied = await api(`/api/live-classes/${liveId}/questions/${first.id}`, {
    method: 'PATCH',
    cookie: cookies.member,
    body: { answer: 'Not allowed' }
  });
  assert.equal(memberDenied.status, 403, memberDenied.text);

  const trainerAnswered = await api(`/api/live-classes/${liveId}/questions/${first.id}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { answer: 'Trainer answer' }
  });
  assert.equal(trainerAnswered.status, 200, trainerAnswered.text);

  const adminAnswered = await api(`/api/live-classes/${liveId}/questions/${second.id}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { answer: 'Administrator answer' }
  });
  assert.equal(adminAnswered.status, 200, adminAnswered.text);
});

test('blocked members cannot use live-class endpoints', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Blocked User Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(created.status, 201, created.text);
  const liveId = created.json.liveClass.id;

  const blocked = await api(`/api/admin/users/${ids.blockedUser}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'block', reason: 'Stage 10 blocked-user test' }
  });
  assert.equal(blocked.status, 200, blocked.text);

  const join = await api(`/api/live-classes/${liveId}/join`, {
    method: 'POST',
    cookie: cookies.blockedUser,
    body: {}
  });
  assert.equal(join.status, 401, join.text);

  const chat = await api(`/api/live-classes/${liveId}/chat`, {
    method: 'POST',
    cookie: cookies.blockedUser,
    body: { body: 'Blocked message' }
  });
  assert.equal(chat.status, 401, chat.text);

  const question = await api(`/api/live-classes/${liveId}/questions`, {
    method: 'POST',
    cookie: cookies.blockedUser,
    body: { question: 'Blocked question?' }
  });
  assert.equal(question.status, 401, question.text);
});

test('recordings remain visible after a class ends', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Recording Visibility Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(created.status, 201, created.text);
  const liveId = created.json.liveClass.id;

  await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'live' }
  });
  await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'ended', recordingUrl: 'https://example.com/stage10-recording' }
  });

  const detail = await api(`/api/live-classes/${liveId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.liveClass.status, 'ended');
  assert.equal(detail.json.liveClass.recordingUrl, 'https://example.com/stage10-recording');
});

test('enrolled students keep access to an unpublished course and its lessons', async () => {
  const created = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Unpublished Enrolled Course', summary: 'Hidden later', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(created.status, 201, created.text);
  const courseId = created.json.course.id;

  const firstLesson = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'First Hidden Lesson', kind: 'text', content: 'First lesson body' }
  });
  assert.equal(firstLesson.status, 201, firstLesson.text);
  const secondLesson = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Second Hidden Lesson', kind: 'text', content: 'Second lesson body' }
  });
  assert.equal(secondLesson.status, 201, secondLesson.text);

  const enrolled = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);

  const firstCompleted = await api(`/api/lessons/${firstLesson.json.lesson.id}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(firstCompleted.status, 200, firstCompleted.text);

  const unpublished = await api(`/api/courses/${courseId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { isPublished: false }
  });
  assert.equal(unpublished.status, 200, unpublished.text);
  assert.equal(unpublished.json.course.isPublished, false);

  await register('catalogueOutsider', 'Catalogue Outsider', 'catalogue-outsider@stage10.test', 'student');

  // Non-enrolled student cannot open the unpublished course.
  const outsiderDetail = await api(`/api/courses/${courseId}`, { cookie: cookies.catalogueOutsider });
  assert.equal(outsiderDetail.status, 404, outsiderDetail.text);

  // Non-enrolled student cannot see it in the public catalogue.
  const outsiderList = await api('/api/courses', { cookie: cookies.catalogueOutsider });
  assert.equal(outsiderList.status, 200, outsiderList.text);
  assert.ok(!outsiderList.json.courses.some((course) => course.id === courseId));

  // Enrolled student keeps access, lesson content and progress.
  const memberDetail = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(memberDetail.status, 200, memberDetail.text);
  assert.equal(memberDetail.json.course.enrolled, true);
  assert.equal(memberDetail.json.course.isPublished, false);
  assert.equal(memberDetail.json.course.completedLessons, 1);
  assert.equal(memberDetail.json.course.progress, 50);
  const firstVisible = memberDetail.json.lessons.find((lesson) => lesson.id === firstLesson.json.lesson.id);
  assert.equal(firstVisible.content, 'First lesson body');
  assert.equal(firstVisible.completed, true);

  // Enrolled course stays in My learning, but not in the public catalogue.
  const memberList = await api('/api/courses?tab=enrolled', { cookie: cookies.member });
  assert.equal(memberList.status, 200, memberList.text);
  assert.ok(memberList.json.courses.some((course) => course.id === courseId));
  const memberCatalogue = await api('/api/courses', { cookie: cookies.member });
  assert.equal(memberCatalogue.status, 200, memberCatalogue.text);
  assert.ok(!memberCatalogue.json.courses.some((course) => course.id === courseId));

  // Enrolled student can finish remaining lessons after unpublish.
  const secondCompleted = await api(`/api/lessons/${secondLesson.json.lesson.id}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(secondCompleted.status, 200, secondCompleted.text);
  const finished = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(finished.status, 200, finished.text);
  assert.equal(finished.json.course.completedLessons, 2);
  assert.equal(finished.json.course.progress, 100);

  // Owner and admin access stays unchanged.
  const ownerDetail = await api(`/api/courses/${courseId}`, { cookie: cookies.approvedTrainer });
  assert.equal(ownerDetail.status, 200, ownerDetail.text);
  const adminDetail = await api(`/api/courses/${courseId}`, { cookie: cookies.admin });
  assert.equal(adminDetail.status, 200, adminDetail.text);
});

// ---------------------------------------------------------------------------
// Trainer live-class controls (audit Issue 1)
// ---------------------------------------------------------------------------

function createTrainerRoom(status) {
  const listener = {};
  const container = { innerHTML: '', querySelector: () => null };
  const state = { status, calls: [], toasts: [] };

  function liveClassData() {
    return {
      liveClass: {
        id: 1,
        title: 'Trainer Control Class',
        description: '',
        scheduledAt: '2026-12-29T10:00:00.000Z',
        durationMinutes: 60,
        status: state.status,
        isLive: state.status === 'live',
        recordingUrl: '',
        attendeeCount: 0,
        canManage: true,
        trainer: { name: 'Trainer' },
        courseTitle: ''
      },
      questions: [],
      chat: [],
      attending: false,
      canTeach: true
    };
  }

  const App = {
    state: {},
    pages: {},
    loading() {},
    render() {},
    esc: (value) => String(value ?? ''),
    escAttr: (value) => String(value ?? ''),
    fullDate: (value) => String(value),
    timeAgo: (value) => String(value),
    toast(message, kind) {
      state.toasts.push({ message, kind: kind || 'success' });
    },
    modal() {
      return null;
    },
    closeModal() {},
    confirm: async () => true,
    async api(pathname, options = {}) {
      state.calls.push({ pathname, options });
      if (options.method === 'PATCH' && options.body && options.body.status) {
        state.status = options.body.status;
      }
      if (options.method === 'PATCH') return { ok: true };
      return liveClassData();
    }
  };

  const document = {
    hidden: false,
    title: '',
    addEventListener(name, handler) {
      listener[name] = handler;
    },
    querySelector(selector) {
      return selector === '[data-live-panels]' ? container : null;
    }
  };

  const window = {
    OCApp: App,
    location: { pathname: '/live/1' },
    setInterval() {
      return 1;
    },
    clearInterval() {},
    addEventListener() {}
  };

  const source = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app-learning.js'), 'utf8');
  vm.runInNewContext(source, {
    window,
    document,
    console,
    setTimeout,
    clearTimeout,
    FormData: class {}
  });

  return {
    state,
    async render() {
      await App.pages.liveClass({ params: { id: '1' } });
      return container.innerHTML;
    },
    async clickStatus(nextStatus) {
      const button = { disabled: false, dataset: { liveStatus: nextStatus } };
      await listener.click({
        target: { closest: (selector) => (selector === '[data-live-status]' ? button : null) }
      });
      return button;
    }
  };
}

test('trainer controls show only valid status actions for each class status', async () => {
  const scheduled = await createTrainerRoom('scheduled').render();
  assert.match(scheduled, /data-live-status="live">Start class<\/button>/);
  assert.match(scheduled, /data-live-status="cancelled">Cancel class<\/button>/);
  assert.doesNotMatch(scheduled, /data-live-status="ended"/);

  const live = await createTrainerRoom('live').render();
  assert.match(live, /data-live-status="ended">End class<\/button>/);
  assert.match(live, /data-live-status="cancelled">Cancel class<\/button>/);
  assert.doesNotMatch(live, /data-live-status="live"/);

  const ended = await createTrainerRoom('ended').render();
  assert.doesNotMatch(ended, /data-live-status=/);

  const cancelled = await createTrainerRoom('cancelled').render();
  assert.doesNotMatch(cancelled, /data-live-status=/);
});

test('trainer status actions send valid PATCH updates, show feedback and refresh', async () => {
  const room = createTrainerRoom('scheduled');
  await room.render();
  room.state.calls.length = 0;

  await room.clickStatus('live');
  let patch = room.state.calls.find((call) => call.options.method === 'PATCH');
  assert.ok(patch, 'start sends a PATCH request');
  assert.equal(patch.pathname, '/api/live-classes/1');
  assert.equal(patch.options.body.status, 'live');
  assert.equal(room.state.status, 'live');
  assert.equal(room.state.toasts.at(-1).message, 'Class started.');
  assert.equal(room.state.toasts.at(-1).kind, 'success');

  room.state.calls.length = 0;
  await room.clickStatus('ended');
  patch = room.state.calls.find((call) => call.options.method === 'PATCH');
  assert.ok(patch, 'end sends a PATCH request');
  assert.equal(patch.options.body.status, 'ended');
  assert.equal(room.state.status, 'ended');
  assert.equal(room.state.toasts.at(-1).message, 'Class ended.');
  assert.equal(room.state.toasts.at(-1).kind, 'success');
  assert.equal(
    room.state.calls.filter((call) => call.options.method !== 'PATCH').length,
    1,
    'class is refreshed after the action'
  );

  const cancelling = createTrainerRoom('scheduled');
  await cancelling.render();
  cancelling.state.calls.length = 0;
  await cancelling.clickStatus('cancelled');
  patch = cancelling.state.calls.find((call) => call.options.method === 'PATCH');
  assert.ok(patch, 'cancel sends a PATCH request');
  assert.equal(patch.options.body.status, 'cancelled');
  assert.equal(cancelling.state.status, 'cancelled');
  assert.equal(cancelling.state.toasts.at(-1).message, 'Class cancelled.');
  assert.equal(cancelling.state.toasts.at(-1).kind, 'success');
  assert.equal(
    cancelling.state.calls.filter((call) => call.options.method !== 'PATCH').length,
    1,
    'class is refreshed after cancel'
  );
});

test('trainers can start, end and cancel classes through valid PATCH transitions', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();

  async function create(title) {
    const created = await api('/api/live-classes', {
      method: 'POST',
      cookie: cookies.approvedTrainer,
      body: { title, scheduledAt: future, durationMinutes: 60 }
    });
    assert.equal(created.status, 201, created.text);
    return created.json.liveClass.id;
  }

  // Trainer cancels a scheduled class.
  const scheduledId = await create('Trainer Cancel Scheduled Class');
  const scheduledCancelled = await api(`/api/live-classes/${scheduledId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'cancelled' }
  });
  assert.equal(scheduledCancelled.status, 200, scheduledCancelled.text);
  assert.equal(scheduledCancelled.json.liveClass.status, 'cancelled');
  const scheduledDetail = await api(`/api/live-classes/${scheduledId}`, {
    cookie: cookies.approvedTrainer
  });
  assert.equal(scheduledDetail.json.liveClass.status, 'cancelled');

  // Cancelled classes cannot restart or end.
  for (const status of ['live', 'ended']) {
    const invalid = await api(`/api/live-classes/${scheduledId}`, {
      method: 'PATCH',
      cookie: cookies.approvedTrainer,
      body: { status }
    });
    assert.equal(invalid.status, 400, invalid.text);
  }

  // Trainer starts then cancels a live class.
  const liveId = await create('Trainer Cancel Live Class');
  const started = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'live' }
  });
  assert.equal(started.status, 200, started.text);
  assert.equal(started.json.liveClass.status, 'live');
  const liveCancelled = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'cancelled' }
  });
  assert.equal(liveCancelled.status, 200, liveCancelled.text);
  assert.equal(liveCancelled.json.liveClass.status, 'cancelled');

  // Existing start and end flow still works, and ended classes stay terminal.
  const normalId = await create('Trainer Normal Start End Class');
  const normalStart = await api(`/api/live-classes/${normalId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'live' }
  });
  assert.equal(normalStart.status, 200, normalStart.text);
  const normalEnd = await api(`/api/live-classes/${normalId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'ended' }
  });
  assert.equal(normalEnd.status, 200, normalEnd.text);
  assert.equal(normalEnd.json.liveClass.status, 'ended');
  for (const status of ['live', 'cancelled']) {
    const invalid = await api(`/api/live-classes/${normalId}`, {
      method: 'PATCH',
      cookie: cookies.approvedTrainer,
      body: { status }
    });
    assert.equal(invalid.status, 400, invalid.text);
  }
});

// ---------------------------------------------------------------------------
// Admin live-class controls and scheduling validation (audit Issues 2 and 4)
// ---------------------------------------------------------------------------

function adminLiveClassItem(status) {
  return {
    id: 11,
    title: 'Admin Control Class',
    courseTitle: '',
    durationMinutes: 60,
    trainer: { name: 'Trainer' },
    scheduledAt: '2026-12-29T10:00:00.000Z',
    attendeeCount: 0,
    status
  };
}

async function userPanelAdminLiveHtml(status) {
  const App = {
    ROLE_LABELS: {},
    pages: {},
    state: { user: { isAdmin: true } },
    loading() {},
    render() {},
    error() {},
    toast() {},
    esc: (value) => String(value ?? ''),
    escAttr: (value) => String(value ?? ''),
    fullDate: (value) => String(value),
    async api() {
      return { classes: [adminLiveClassItem(status)] };
    }
  };
  const document = {
    title: '',
    addEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    }
  };
  const source = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app-admin.js'), 'utf8');
  const marker = '})();';
  const markerAt = source.lastIndexOf(marker);
  assert.ok(markerAt !== -1, 'test hook marker is found in app-admin.js');
  const instrumented = `${source.slice(0, markerAt)}  window.__renderAdminLive = renderLive;\n${source.slice(markerAt)}`;
  const window = { OCApp: App };
  vm.runInNewContext(instrumented, { window, document, console, setTimeout, clearTimeout });
  return window.__renderAdminLive();
}

async function standaloneAdminLiveHtml(status) {
  const main = { innerHTML: '', querySelectorAll: () => [] };
  const fetchStub = async () => ({
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => JSON.stringify({ classes: [adminLiveClassItem(status)] })
  });
  const document = {
    addEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    body: { classList: { add() {}, remove() {} } },
    createElement() {
      return { style: {}, classList: { add() {} }, remove() {} };
    }
  };
  const window = { ADMIN_PANEL_CONFIG: {}, confirm: () => true };
  const source = fs.readFileSync(path.join(ROOT, 'public', 'admin-panel', 'assets', 'app.js'), 'utf8');
  const marker = '})();';
  const markerAt = source.lastIndexOf(marker);
  assert.ok(markerAt !== -1, 'test hook marker is found in the admin panel');
  const instrumented = `${source.slice(0, markerAt)}  window.__renderAdminLive = renderLive;\n${source.slice(markerAt)}`;
  vm.runInNewContext(instrumented, {
    window,
    document,
    console,
    setTimeout,
    clearTimeout,
    fetch: fetchStub
  });
  await window.__renderAdminLive(main);
  return main.innerHTML;
}

test('administrator live-class actions follow the allowed status transitions', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();

  async function create(title) {
    const created = await api('/api/live-classes', {
      method: 'POST',
      cookie: cookies.approvedTrainer,
      body: { title, scheduledAt: future, durationMinutes: 60 }
    });
    assert.equal(created.status, 201, created.text);
    return created.json.liveClass.id;
  }

  async function adminAction(id, action) {
    return api(`/api/admin/live-classes/${id}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action }
    });
  }

  // Scheduled -> cancel succeeds.
  const scheduledCancelId = await create('Admin Scheduled Cancel Class');
  const scheduledCancel = await adminAction(scheduledCancelId, 'cancel');
  assert.equal(scheduledCancel.status, 200, scheduledCancel.text);
  assert.equal(scheduledCancel.json.liveClass.status, 'cancelled');

  // Scheduled -> end is rejected, and the class stays scheduled.
  const scheduledEndId = await create('Admin Scheduled End Class');
  const scheduledEnd = await adminAction(scheduledEndId, 'end');
  assert.equal(scheduledEnd.status, 400, scheduledEnd.text);
  const scheduledDetail = await api(`/api/live-classes/${scheduledEndId}`, {
    cookie: cookies.approvedTrainer
  });
  assert.equal(scheduledDetail.json.liveClass.status, 'scheduled');

  // Live -> end succeeds. End on an ended class is a 200 no-op; cancel is rejected with 400.
  const liveEndId = await create('Admin Live End Class');
  const liveStart = await api(`/api/live-classes/${liveEndId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'live' }
  });
  assert.equal(liveStart.status, 200, liveStart.text);
  const liveEnd = await adminAction(liveEndId, 'end');
  assert.equal(liveEnd.status, 200, liveEnd.text);
  assert.equal(liveEnd.json.liveClass.status, 'ended');
  const endedCancel = await adminAction(liveEndId, 'cancel');
  assert.equal(endedCancel.status, 400, endedCancel.text);
  // The existing transition table allows ended -> ended as a no-op.
  const endedEnd = await adminAction(liveEndId, 'end');
  assert.equal(endedEnd.status, 200, endedEnd.text);
  assert.equal(endedEnd.json.liveClass.status, 'ended');

  // Live -> cancel succeeds; cancelled classes reject end and cancel.
  const liveCancelId = await create('Admin Live Cancel Class');
  const liveStart2 = await api(`/api/live-classes/${liveCancelId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'live' }
  });
  assert.equal(liveStart2.status, 200, liveStart2.text);
  const liveCancel = await adminAction(liveCancelId, 'cancel');
  assert.equal(liveCancel.status, 200, liveCancel.text);
  assert.equal(liveCancel.json.liveClass.status, 'cancelled');
  const cancelledEnd = await adminAction(liveCancelId, 'end');
  assert.equal(cancelledEnd.status, 400, cancelledEnd.text);
  // The existing transition table allows cancelled -> cancelled as a no-op.
  const cancelledCancel = await adminAction(liveCancelId, 'cancel');
  assert.equal(cancelledCancel.status, 200, cancelledCancel.text);
  assert.equal(cancelledCancel.json.liveClass.status, 'cancelled');
});

test('admin panels show only valid live-class actions for each status', async () => {
  const expected = {
    scheduled: { end: false, cancel: true },
    live: { end: true, cancel: true },
    ended: { end: false, cancel: false },
    cancelled: { end: false, cancel: false }
  };

  for (const status of ['scheduled', 'live', 'ended', 'cancelled']) {
    const userPanelHtml = await userPanelAdminLiveHtml(status);
    assert.equal(
      userPanelHtml.includes('data-admin-live="end"'),
      expected[status].end,
      `User Panel End button for ${status}`
    );
    assert.equal(
      userPanelHtml.includes('data-admin-live="cancel"'),
      expected[status].cancel,
      `User Panel Cancel button for ${status}`
    );
    assert.match(userPanelHtml, /href="\/live\/11">View<\/a>/, 'User Panel keeps the View link');

    const standaloneHtml = await standaloneAdminLiveHtml(status);
    assert.equal(
      standaloneHtml.includes('data-action="live-end"'),
      expected[status].end,
      `standalone Admin Panel End button for ${status}`
    );
    assert.equal(
      standaloneHtml.includes('data-action="live-cancel"'),
      expected[status].cancel,
      `standalone Admin Panel Cancel button for ${status}`
    );
  }
});

test('live-class creation rejects past and current times and preserves date validation', async () => {
  const future = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const past = new Date(Date.now() - 60 * 1000).toISOString();
  const now = new Date().toISOString();

  async function post(title, scheduledAt) {
    const body = { title, durationMinutes: 60 };
    if (scheduledAt !== undefined) body.scheduledAt = scheduledAt;
    return api('/api/live-classes', {
      method: 'POST',
      cookie: cookies.approvedTrainer,
      body
    });
  }

  const pastResult = await post('Past Live Class', past);
  assert.equal(pastResult.status, 400, pastResult.text);
  assert.equal(pastResult.json.error, 'Choose a future date and time for the class.');

  const nowResult = await post('Current Live Class', now);
  assert.equal(nowResult.status, 400, nowResult.text);
  assert.equal(nowResult.json.error, 'Choose a future date and time for the class.');

  const missingResult = await post('Missing Date Live Class');
  assert.equal(missingResult.status, 400, missingResult.text);
  assert.equal(missingResult.json.error, 'Choose a valid date and time for the class.');

  const invalidResult = await post('Invalid Date Live Class', 'not-a-date');
  assert.equal(invalidResult.status, 400, invalidResult.text);
  assert.equal(invalidResult.json.error, 'Choose a valid date and time for the class.');

  // Rejected requests do not insert records.
  const mine = await api('/api/live-classes?tab=mine', { cookie: cookies.approvedTrainer });
  assert.equal(mine.status, 200, mine.text);
  for (const title of [
    'Past Live Class',
    'Current Live Class',
    'Missing Date Live Class',
    'Invalid Date Live Class'
  ]) {
    assert.ok(!mine.json.classes.some((item) => item.title === title), `${title} is not inserted`);
  }

  const futureResult = await post('Future Live Class', future);
  assert.equal(futureResult.status, 201, futureResult.text);
  assert.equal(futureResult.json.liveClass.status, 'scheduled');
});

test('live-class course links require course ownership unless requester is an administrator', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const createdCourse = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Live Class Link Course', summary: 'Ownership test', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(createdCourse.status, 201, createdCourse.text);
  const courseId = createdCourse.json.course.id;

  async function createClass(cookie, title, extra = {}) {
    return api('/api/live-classes', {
      method: 'POST',
      cookie,
      body: { title, scheduledAt: future, durationMinutes: 60, ...extra }
    });
  }

  // Trainer links their own course.
  const ownLink = await createClass(cookies.approvedTrainer, 'Own Course Link Class', { courseId });
  assert.equal(ownLink.status, 201, ownLink.text);
  assert.equal(ownLink.json.liveClass.courseId, courseId);

  // Standalone class creation without a course still works.
  const standalone = await createClass(cookies.approvedTrainer, 'Standalone Ownership Class');
  assert.equal(standalone.status, 201, standalone.text);
  assert.equal(standalone.json.liveClass.courseId, null);

  // Another trainer cannot link this course and the request inserts nothing.
  const otherLink = await createClass(cookies.otherTrainer, 'Other Trainer Link Class', { courseId });
  assert.equal(otherLink.status, 403, otherLink.text);
  assert.equal(otherLink.json.error, 'Only the course trainer can link this course.');
  const otherMine = await api('/api/live-classes?tab=mine', { cookie: cookies.otherTrainer });
  assert.equal(otherMine.status, 200, otherMine.text);
  assert.ok(!otherMine.json.classes.some((item) => item.title === 'Other Trainer Link Class'));

  // Nonexistent course keeps the existing 400 response and inserts nothing.
  const missingLink = await createClass(cookies.approvedTrainer, 'Missing Course Link Class', { courseId: 999999 });
  assert.equal(missingLink.status, 400, missingLink.text);
  assert.equal(missingLink.json.error, 'Choose a valid course.');
  const trainerMine = await api('/api/live-classes?tab=mine', { cookie: cookies.approvedTrainer });
  assert.equal(trainerMine.status, 200, trainerMine.text);
  assert.ok(!trainerMine.json.classes.some((item) => item.title === 'Missing Course Link Class'));

  // An administrator can link another trainer's course.
  const adminLink = await createClass(cookies.admin, 'Admin Other Course Link Class', { courseId });
  assert.equal(adminLink.status, 201, adminLink.text);
  assert.equal(adminLink.json.liveClass.courseId, courseId);
});

test('certificate page shows restricted verification wording', async () => {
  let rendered = '';
  const App = {
    state: {},
    pages: {},
    loading() {},
    render(html) {
      rendered = html;
    },
    error(message) {
      throw new Error(message);
    },
    esc: (value) => String(value ?? ''),
    escAttr: (value) => String(value ?? ''),
    fullDate: (value) => String(value),
    async api() {
      return {
        certificate: {
          code: 'OC-TEST-CODE',
          courseTitle: 'Certificate Wording Course',
          category: 'Optometry',
          recipientName: 'Member Account',
          issuedAt: '2026-12-29T00:00:00.000Z'
        }
      };
    }
  };
  const document = {
    title: '',
    addEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    }
  };
  const window = {
    OCApp: App,
    addEventListener() {},
    setInterval() {
      return 1;
    },
    clearInterval() {}
  };
  const source = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app-learning.js'), 'utf8');
  vm.runInNewContext(source, {
    window,
    document,
    console,
    setTimeout,
    clearTimeout,
    FormData: class {}
  });

  await App.pages.certificate({ params: { code: 'OC-TEST-CODE' } });
  assert.match(
    rendered,
    /Only the certificate owner and administrators can verify this certificate with the code above\./
  );
  assert.doesNotMatch(rendered, /Signed-in members can verify/);
});

async function createPublishedCourse(title) {
  const course = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title, summary: title, category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(course.status, 201, course.text);
  const courseId = course.json.course.id;
  const published = await api(`/api/courses/${courseId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { isPublished: true }
  });
  assert.equal(published.status, 200, published.text);
  return courseId;
}

test('lesson editing keeps the lesson id and preserves completion, progress and certificate', async () => {
  const courseId = await createPublishedCourse('Lesson Edit Progress Course');
  const first = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Original Lesson One', kind: 'text', content: 'Original body' }
  });
  assert.equal(first.status, 201, first.text);
  const second = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Original Lesson Two', kind: 'text', content: 'Second body' }
  });
  assert.equal(second.status, 201, second.text);
  const firstId = first.json.lesson.id;
  const secondId = second.json.lesson.id;

  const enrolled = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);

  const firstCompleted = await api(`/api/lessons/${firstId}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(firstCompleted.status, 200, firstCompleted.text);
  assert.equal(firstCompleted.json.certificate, null);

  const edited = await api(`/api/lessons/${firstId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'Updated Lesson One', kind: 'text', content: 'Updated body', videoUrl: '' }
  });
  assert.equal(edited.status, 200, edited.text);
  assert.equal(edited.json.lesson.id, firstId, 'lesson id is unchanged');
  assert.equal(edited.json.lesson.title, 'Updated Lesson One');
  assert.equal(edited.json.lesson.content, 'Updated body');
  assert.equal(edited.json.lesson.position, first.json.lesson.position);
  assert.equal(edited.json.lesson.createdAt, first.json.lesson.createdAt);

  const afterEdit = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(afterEdit.status, 200, afterEdit.text);
  assert.equal(afterEdit.json.course.completedLessons, 1, 'completion is preserved');
  assert.equal(afterEdit.json.course.progress, 50, 'progress is preserved');
  const editedForMember = afterEdit.json.lessons.find((lesson) => lesson.id === firstId);
  assert.equal(editedForMember.completed, true);
  assert.equal(editedForMember.content, 'Updated body');
  assert.equal(editedForMember.title, 'Updated Lesson One');
  assert.equal(afterEdit.json.lessons.length, 2, 'no lesson was deleted or recreated');

  const secondCompleted = await api(`/api/lessons/${secondId}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(secondCompleted.status, 200, secondCompleted.text);
  const code = secondCompleted.json.certificate && secondCompleted.json.certificate.code;
  assert.ok(code, 'certificate is issued');

  const editAfterCertificate = await api(`/api/lessons/${secondId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'Renamed Lesson Two', kind: 'text', content: 'New second body' }
  });
  assert.equal(editAfterCertificate.status, 200, editAfterCertificate.text);
  assert.equal(editAfterCertificate.json.lesson.id, secondId);

  const finalDetail = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(finalDetail.status, 200, finalDetail.text);
  assert.equal(finalDetail.json.course.completedLessons, 2);
  assert.equal(finalDetail.json.course.progress, 100);
  assert.ok(finalDetail.json.certificate, 'certificate remains on the course');
  assert.equal(finalDetail.json.certificate.code, code);
  const finalFirst = finalDetail.json.lessons.find((lesson) => lesson.id === firstId);
  assert.equal(finalFirst.completed, true, 'completion stays after a later edit');

  const certificate = await api(`/api/certificates/${code}`, { cookie: cookies.member });
  assert.equal(certificate.status, 200, certificate.text);
  assert.equal(certificate.json.certificate.code, code);
});

test('lesson editing ignores attempts to change course, position, id and created time', async () => {
  const courseA = await createPublishedCourse('Lesson Edit Ownership Course A');
  const courseB = await createPublishedCourse('Lesson Edit Ownership Course B');
  const lessonOne = await api(`/api/courses/${courseA}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Fixed Lesson One', kind: 'text', content: 'One' }
  });
  assert.equal(lessonOne.status, 201, lessonOne.text);
  const lessonTwo = await api(`/api/courses/${courseA}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Fixed Lesson Two', kind: 'text', content: 'Two' }
  });
  assert.equal(lessonTwo.status, 201, lessonTwo.text);
  const lessonId = lessonTwo.json.lesson.id;
  const originalPosition = lessonTwo.json.lesson.position;
  const originalCreatedAt = lessonTwo.json.lesson.createdAt;

  const attempt = await api(`/api/lessons/${lessonId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: {
      title: 'Renamed Fixed Lesson Two',
      courseId: courseB,
      course_id: courseB,
      position: 99,
      id: 123456,
      created_at: '2000-01-01T00:00:00.000Z'
    }
  });
  assert.equal(attempt.status, 200, attempt.text);
  assert.equal(attempt.json.lesson.id, lessonId);
  assert.equal(attempt.json.lesson.courseId, courseA, 'course cannot change');
  assert.equal(attempt.json.lesson.position, originalPosition, 'position cannot change');
  assert.equal(attempt.json.lesson.createdAt, originalCreatedAt, 'created time cannot change');

  const detailA = await api(`/api/courses/${courseA}`, { cookie: cookies.approvedTrainer });
  assert.equal(detailA.status, 200, detailA.text);
  assert.equal(detailA.json.lessons.length, 2);
  assert.equal(detailA.json.lessons.find((lesson) => lesson.id === lessonId).title, 'Renamed Fixed Lesson Two');

  const detailB = await api(`/api/courses/${courseB}`, { cookie: cookies.approvedTrainer });
  assert.equal(detailB.status, 200, detailB.text);
  assert.equal(detailB.json.lessons.length, 0, 'lesson is not moved to another course');

  const Database = require('better-sqlite3');
  const raw = new Database(DB_FILE);
  const row = raw.prepare('SELECT course_id, position, created_at FROM lessons WHERE id = ?').get(lessonId);
  raw.close();
  assert.equal(row.course_id, courseA);
  assert.equal(row.position, originalPosition);
  assert.equal(row.created_at, originalCreatedAt);
});

test('lesson material replacement is saved and enrolled students download the new file', async () => {
  const courseId = await createPublishedCourse('Lesson Material Replace Course');
  const oldData = 'data:text/plain;base64,' + Buffer.from('Old material').toString('base64');
  const created = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: {
      title: 'Material To Replace',
      kind: 'material',
      content: 'Material notes',
      attachment: { name: 'old-material.txt', dataUrl: oldData }
    }
  });
  assert.equal(created.status, 201, created.text);
  const lessonId = created.json.lesson.id;
  const oldPath = created.json.lesson.materialPath;
  assert.ok(oldPath, 'old material path exists');

  const enrolled = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);

  const oldDownload = await fetch(baseUrl + oldPath, {
    headers: { Cookie: cookies.member, Origin: baseUrl }
  });
  assert.equal(oldDownload.status, 200);
  assert.equal(await oldDownload.text(), 'Old material');

  const keepFile = await api(`/api/lessons/${lessonId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'Material Title Only' }
  });
  assert.equal(keepFile.status, 200, keepFile.text);
  assert.equal(keepFile.json.lesson.materialPath, oldPath, 'file is kept when no new file is sent');
  assert.equal(keepFile.json.lesson.materialName, 'old-material.txt');

  const newData = 'data:text/plain;base64,' + Buffer.from('New material').toString('base64');
  const replaced = await api(`/api/lessons/${lessonId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: {
      title: 'Material Replaced',
      kind: 'material',
      content: 'New material notes',
      attachment: { name: 'new-material.txt', dataUrl: newData }
    }
  });
  assert.equal(replaced.status, 200, replaced.text);
  assert.equal(replaced.json.lesson.id, lessonId, 'lesson id is unchanged');
  assert.equal(replaced.json.lesson.materialName, 'new-material.txt');
  const newPath = replaced.json.lesson.materialPath;
  assert.ok(newPath, 'new material path exists');
  assert.notEqual(newPath, oldPath, 'new file has a new path');

  const memberDetail = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(memberDetail.status, 200, memberDetail.text);
  const memberLesson = memberDetail.json.lessons.find((lesson) => lesson.id === lessonId);
  assert.equal(memberLesson.materialPath, newPath);
  assert.equal(memberLesson.materialName, 'new-material.txt');
  assert.equal(memberLesson.title, 'Material Replaced');

  const newDownload = await fetch(baseUrl + newPath, {
    headers: { Cookie: cookies.member, Origin: baseUrl }
  });
  assert.equal(newDownload.status, 200, 'enrolled student can download the new file');
  assert.equal(await newDownload.text(), 'New material');

  // The old file stays on disk. It is no longer linked to a lesson, so the
  // upload route denies new downloads. Lesson editing adds no file deletion.
  const oldDiskPath = path.join(TEST_DIR, 'uploads', oldPath.replace('/uploads/', ''));
  assert.ok(fs.existsSync(oldDiskPath), 'old file is not deleted by lesson editing');
});

test('lesson editing requires the course owner or an administrator', async () => {
  await register('lessonOutsider', 'Lesson Outsider', 'lesson-outsider@stage10.test', 'student');
  const courseId = await createPublishedCourse('Lesson Edit Authorization Course');
  const created = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Protected Edit Lesson', kind: 'text', content: 'Original text' }
  });
  assert.equal(created.status, 201, created.text);
  const lessonId = created.json.lesson.id;

  const noAuth = await api(`/api/lessons/${lessonId}`, {
    method: 'PATCH',
    body: { title: 'No Auth Edit' }
  });
  assert.equal(noAuth.status, 401, noAuth.text);

  const otherTrainer = await api(`/api/lessons/${lessonId}`, {
    method: 'PATCH',
    cookie: cookies.otherTrainer,
    body: { title: 'Other Trainer Edit' }
  });
  assert.equal(otherTrainer.status, 403, otherTrainer.text);

  const unenrolled = await api(`/api/lessons/${lessonId}`, {
    method: 'PATCH',
    cookie: cookies.lessonOutsider,
    body: { title: 'Unenrolled Edit' }
  });
  assert.equal(unenrolled.status, 403, unenrolled.text);

  const enrolledButNotOwner = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolledButNotOwner.status, 200, enrolledButNotOwner.text);
  const enrolledEdit = await api(`/api/lessons/${lessonId}`, {
    method: 'PATCH',
    cookie: cookies.member,
    body: { title: 'Enrolled Member Edit' }
  });
  assert.equal(enrolledEdit.status, 403, enrolledEdit.text);

  const missing = await api('/api/lessons/999999', {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'Missing Lesson Edit' }
  });
  assert.equal(missing.status, 404, missing.text);

  const unchanged = await api(`/api/courses/${courseId}`, { cookie: cookies.approvedTrainer });
  assert.equal(unchanged.status, 200, unchanged.text);
  assert.equal(unchanged.json.lessons.find((lesson) => lesson.id === lessonId).title, 'Protected Edit Lesson');

  const adminEdit = await api(`/api/lessons/${lessonId}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { title: 'Admin Edited Lesson' }
  });
  assert.equal(adminEdit.status, 200, adminEdit.text);
  assert.equal(adminEdit.json.lesson.id, lessonId);
  assert.equal(adminEdit.json.lesson.title, 'Admin Edited Lesson');

  const ownerEdit = await api(`/api/lessons/${lessonId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'Owner Edited Lesson' }
  });
  assert.equal(ownerEdit.status, 200, ownerEdit.text);
  assert.equal(ownerEdit.json.lesson.id, lessonId);
  assert.equal(ownerEdit.json.lesson.title, 'Owner Edited Lesson');
});

test('lesson editing validates title, kind, video URL and video file requirement', async () => {
  const courseId = await createPublishedCourse('Lesson Edit Validation Course');
  const created = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Validation Lesson', kind: 'text', content: 'Text body' }
  });
  assert.equal(created.status, 201, created.text);
  const lessonId = created.json.lesson.id;
  const patch = (body) =>
    api(`/api/lessons/${lessonId}`, { method: 'PATCH', cookie: cookies.approvedTrainer, body });

  const shortTitle = await patch({ title: 'A' });
  assert.equal(shortTitle.status, 400, shortTitle.text);

  const badKind = await patch({ kind: 'quiz' });
  assert.equal(badKind.status, 400, badKind.text);

  const badUrl = await patch({ videoUrl: 'ftp://example.com/video.mp4' });
  assert.equal(badUrl.status, 400, badUrl.text);

  const badUrlText = await patch({ videoUrl: 'not a link' });
  assert.equal(badUrlText.status, 400, badUrlText.text);

  const videoWithoutMedia = await patch({ kind: 'video' });
  assert.equal(videoWithoutMedia.status, 400, videoWithoutMedia.text);

  const stillOriginal = await api(`/api/courses/${courseId}`, { cookie: cookies.approvedTrainer });
  assert.equal(stillOriginal.status, 200, stillOriginal.text);
  const row = stillOriginal.json.lessons.find((lesson) => lesson.id === lessonId);
  assert.equal(row.title, 'Validation Lesson');
  assert.equal(row.kind, 'text');
  assert.equal(row.videoUrl, '');

  const validVideo = await patch({ kind: 'video', videoUrl: 'https://example.com/new-video.mp4' });
  assert.equal(validVideo.status, 200, validVideo.text);
  assert.equal(validVideo.json.lesson.kind, 'video');
  assert.equal(validVideo.json.lesson.videoUrl, 'https://example.com/new-video.mp4');

  const clearVideo = await patch({ videoUrl: '' });
  assert.equal(clearVideo.status, 400, clearVideo.text);

  const materialData = 'data:text/plain;base64,' + Buffer.from('Guide').toString('base64');
  const material = await patch({
    kind: 'material',
    attachment: { name: 'guide.txt', dataUrl: materialData }
  });
  assert.equal(material.status, 200, material.text);
  assert.equal(material.json.lesson.kind, 'material');
  assert.equal(material.json.lesson.materialName, 'guide.txt');
});

test('existing lesson deletion still works and keeps issued certificates', async () => {
  const courseId = await createPublishedCourse('Lesson Delete Still Works Course');
  const first = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Delete Keep Certificate One', kind: 'text', content: 'One' }
  });
  assert.equal(first.status, 201, first.text);
  const second = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Delete Keep Certificate Two', kind: 'text', content: 'Two' }
  });
  assert.equal(second.status, 201, second.text);
  const enrolled = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);
  for (const lesson of [first.json.lesson, second.json.lesson]) {
    const done = await api(`/api/lessons/${lesson.id}/complete`, {
      method: 'POST',
      cookie: cookies.member,
      body: {}
    });
    assert.equal(done.status, 200, done.text);
  }
  const mine = await api('/api/certificates/mine', { cookie: cookies.member });
  assert.equal(mine.status, 200, mine.text);
  assert.ok(mine.json.certificates.some((item) => item.courseId === courseId), 'certificate exists');

  const otherDelete = await api(`/api/lessons/${second.json.lesson.id}`, {
    method: 'DELETE',
    cookie: cookies.otherTrainer
  });
  assert.equal(otherDelete.status, 403, otherDelete.text);

  const deleted = await api(`/api/lessons/${second.json.lesson.id}`, {
    method: 'DELETE',
    cookie: cookies.approvedTrainer
  });
  assert.equal(deleted.status, 200, deleted.text);

  const detail = await api(`/api/courses/${courseId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.lessons.length, 1);
  assert.ok(detail.json.certificate, 'certificate remains after lesson deletion');
});

// ---------------------------------------------------------------------------
// Live-class editing and rescheduling (Pair 4, Improvement 2)
// ---------------------------------------------------------------------------

test('trainer can edit and reschedule an own scheduled live class and keeps records', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const later = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
  const course = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Live Class Edit Course', summary: 'Edit course', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(course.status, 201, course.text);
  const courseId = course.json.course.id;

  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: {
      title: 'Editable Live Class',
      description: 'Old description',
      scheduledAt: future,
      durationMinutes: 90,
      courseId,
      meetingUrl: 'https://example.com/old-room'
    }
  });
  assert.equal(created.status, 201, created.text);
  const liveId = created.json.liveClass.id;
  const originalTrainerId = created.json.liveClass.trainer.id;

  const joined = await api(`/api/live-classes/${liveId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(joined.status, 200, joined.text);
  assert.equal(joined.json.meetingUrl, 'https://example.com/old-room');

  const chat = await api(`/api/live-classes/${liveId}/chat`, {
    method: 'POST',
    cookie: cookies.member,
    body: { body: 'Keep this class message' }
  });
  assert.equal(chat.status, 201, chat.text);

  const question = await api(`/api/live-classes/${liveId}/questions`, {
    method: 'POST',
    cookie: cookies.member,
    body: { question: 'Keep this class question?' }
  });
  assert.equal(question.status, 201, question.text);

  const edited = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: {
      title: 'Updated Live Class',
      description: 'New description',
      scheduledAt: later,
      meetingUrl: 'https://example.com/new-room',
      courseId: 999999,
      durationMinutes: 15,
      trainerId: 1
    }
  });
  assert.equal(edited.status, 200, edited.text);
  assert.equal(edited.json.liveClass.id, liveId, 'class id is unchanged');
  assert.equal(edited.json.liveClass.title, 'Updated Live Class');
  assert.equal(edited.json.liveClass.description, 'New description');
  assert.equal(edited.json.liveClass.scheduledAt, later);
  assert.equal(edited.json.liveClass.status, 'scheduled');
  assert.equal(edited.json.liveClass.durationMinutes, 90, 'duration cannot be changed by editing');
  assert.equal(edited.json.liveClass.courseId, courseId, 'course association is unchanged');
  assert.equal(edited.json.liveClass.courseTitle, 'Live Class Edit Course');
  assert.equal(edited.json.liveClass.trainer.id, originalTrainerId, 'owner is unchanged');
  assert.equal(edited.json.liveClass.meetingUrl, '', 'meeting URL stays private in responses');

  // A blank meeting link keeps the current room.
  const blankLink = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'Updated Live Class Again', meetingUrl: '' }
  });
  assert.equal(blankLink.status, 200, blankLink.text);
  const rejoined = await api(`/api/live-classes/${liveId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(rejoined.status, 200, rejoined.text);
  assert.equal(rejoined.json.meetingUrl, 'https://example.com/new-room');

  const detail = await api(`/api/live-classes/${liveId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  const liveClass = detail.json.liveClass;
  assert.equal(liveClass.id, liveId);
  assert.equal(liveClass.title, 'Updated Live Class Again');
  assert.equal(liveClass.status, 'scheduled');
  assert.equal(liveClass.courseId, courseId);
  assert.equal(liveClass.trainer.id, originalTrainerId);
  assert.equal(liveClass.attendeeCount, 1, 'attendance is kept');
  assert.ok(detail.json.chat.some((message) => message.body === 'Keep this class message'), 'chat is kept');
  assert.ok(detail.json.questions.some((entry) => entry.question === 'Keep this class question?'), 'questions are kept');
  assert.equal(detail.json.attending, true);

  const Database = require('better-sqlite3');
  const raw = new Database(DB_FILE);
  const row = raw.prepare('SELECT * FROM live_classes WHERE id = ?').get(liveId);
  const attendanceCount = raw.prepare('SELECT COUNT(*) AS count FROM live_class_attendance WHERE class_id = ?').get(liveId).count;
  const messageCount = raw.prepare('SELECT COUNT(*) AS count FROM live_class_messages WHERE class_id = ?').get(liveId).count;
  const questionCount = raw.prepare('SELECT COUNT(*) AS count FROM live_class_questions WHERE class_id = ?').get(liveId).count;
  raw.close();
  assert.ok(row, 'class row still exists');
  assert.equal(row.trainer_id, originalTrainerId);
  assert.equal(row.course_id, courseId);
  assert.equal(row.duration_minutes, 90);
  assert.equal(row.status, 'scheduled');
  assert.equal(attendanceCount, 1);
  assert.equal(messageCount, 1);
  assert.equal(questionCount, 1);
});

test('live class editing enforces trainer ownership and admin access', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Owned Live Edit Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(created.status, 201, created.text);
  const liveId = created.json.liveClass.id;

  const noAuth = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    body: { title: 'No Auth Edit' }
  });
  assert.equal(noAuth.status, 401, noAuth.text);

  const member = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.member,
    body: { title: 'Member Edit' }
  });
  assert.equal(member.status, 403, member.text);

  const otherTrainer = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.otherTrainer,
    body: { title: 'Other Trainer Edit', scheduledAt: nextWeek }
  });
  assert.equal(otherTrainer.status, 403, otherTrainer.text);

  const missing = await api('/api/live-classes/999999', {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'Missing Class Edit' }
  });
  assert.equal(missing.status, 404, missing.text);

  const unchanged = await api(`/api/live-classes/${liveId}`, { cookie: cookies.approvedTrainer });
  assert.equal(unchanged.status, 200, unchanged.text);
  assert.equal(unchanged.json.liveClass.title, 'Owned Live Edit Class');
  assert.equal(unchanged.json.liveClass.scheduledAt, future);

  const adminEdit = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { title: 'Admin Edited Live Class', scheduledAt: nextWeek }
  });
  assert.equal(adminEdit.status, 200, adminEdit.text);
  assert.equal(adminEdit.json.liveClass.id, liveId);
  assert.equal(adminEdit.json.liveClass.title, 'Admin Edited Live Class');
  assert.equal(adminEdit.json.liveClass.scheduledAt, nextWeek);
  assert.equal(adminEdit.json.liveClass.status, 'scheduled');
  assert.equal(adminEdit.json.liveClass.trainer.id, ids.approvedTrainer, 'owner stays the trainer');
});

test('live class editing validates fields and rejects non-scheduled classes', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const past = new Date(Date.now() - 60 * 1000).toISOString();
  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Validation Live Edit Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(created.status, 201, created.text);
  const liveId = created.json.liveClass.id;

  const shortTitle = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'A' }
  });
  assert.equal(shortTitle.status, 400, shortTitle.text);
  assert.equal(shortTitle.json.error, 'Enter a class title.');

  const invalidDate = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { scheduledAt: 'not-a-date' }
  });
  assert.equal(invalidDate.status, 400, invalidDate.text);
  assert.equal(invalidDate.json.error, 'Choose a valid date and time for the class.');

  const pastDate = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { scheduledAt: past }
  });
  assert.equal(pastDate.status, 400, pastDate.text);
  assert.equal(pastDate.json.error, 'Choose a future date and time for the class.');

  const badMeeting = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { meetingUrl: 'ftp://example.com/room' }
  });
  assert.equal(badMeeting.status, 400, badMeeting.text);
  assert.equal(badMeeting.json.error, 'Enter a valid http:// or https:// meeting link.');

  const unchanged = await api(`/api/live-classes/${liveId}`, { cookie: cookies.approvedTrainer });
  assert.equal(unchanged.status, 200, unchanged.text);
  assert.equal(unchanged.json.liveClass.title, 'Validation Live Edit Class');
  assert.equal(unchanged.json.liveClass.scheduledAt, future);
  assert.equal(unchanged.json.liveClass.status, 'scheduled');

  // Existing transition rules still reject ending a scheduled class.
  const invalidMove = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'ended' }
  });
  assert.equal(invalidMove.status, 400, invalidMove.text);
  assert.equal(invalidMove.json.error, 'Invalid live class status transition.');

  const started = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'live' }
  });
  assert.equal(started.status, 200, started.text);

  // A live class cannot be edited, and an edit cannot be combined with a status move.
  const liveEdit = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'Live Edit Rejected' }
  });
  assert.equal(liveEdit.status, 400, liveEdit.text);
  assert.equal(liveEdit.json.error, 'Only scheduled live classes can be edited.');
  const combined = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'Combined Edit Rejected', status: 'ended' }
  });
  assert.equal(combined.status, 400, combined.text);
  const stillLive = await api(`/api/live-classes/${liveId}`, { cookie: cookies.approvedTrainer });
  assert.equal(stillLive.json.liveClass.status, 'live');
  assert.equal(stillLive.json.liveClass.title, 'Validation Live Edit Class');

  // Existing status and recording update still works on a live class.
  const ended = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { status: 'ended', recordingUrl: 'https://example.com/edit-recording' }
  });
  assert.equal(ended.status, 200, ended.text);
  assert.equal(ended.json.liveClass.status, 'ended');
  assert.equal(ended.json.liveClass.recordingUrl, 'https://example.com/edit-recording');

  const endedEdit = await api(`/api/live-classes/${liveId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { scheduledAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() }
  });
  assert.equal(endedEdit.status, 400, endedEdit.text);
  assert.equal(endedEdit.json.error, 'Only scheduled live classes can be edited.');

  const cancelledCourse = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Cancelled Edit Rejected Class', scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(cancelledCourse.status, 201, cancelledCourse.text);
  const cancelledId = cancelledCourse.json.liveClass.id;
  const cancelled = await api(`/api/admin/live-classes/${cancelledId}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'cancel' }
  });
  assert.equal(cancelled.status, 200, cancelled.text);
  const cancelledEdit = await api(`/api/live-classes/${cancelledId}`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { title: 'Cancelled Edit Rejected' }
  });
  assert.equal(cancelledEdit.status, 400, cancelledEdit.text);
  assert.equal(cancelledEdit.json.error, 'Only scheduled live classes can be edited.');
});

function localDateTimeValueForTest(value) {
  const date = new Date(value);
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function createTrainerEditRoom(status, { failPatch = false } = {}) {
  const clickHandlers = {};
  const container = {
    innerHTML: '',
    querySelector(selector) {
      if (selector === '[data-live-edit]') {
        return {
          addEventListener(name, handler) {
            if (name === 'click') clickHandlers.click = handler;
          }
        };
      }
      return null;
    }
  };
  const state = { calls: [], toasts: [], modalHtml: '', closed: 0, failPatch, submit: null, form: null, submitButton: null };
  let current = {
    id: 7,
    title: 'Original Edit Class',
    description: 'Original description',
    scheduledAt: '2030-01-02T10:00:00.000Z',
    durationMinutes: 90,
    status,
    isLive: status === 'live',
    recordingUrl: '',
    attendeeCount: 0,
    canManage: true,
    trainer: { name: 'Trainer' },
    courseTitle: 'Course Title'
  };
  const App = {
    state: {},
    pages: {},
    loading() {},
    render() {},
    esc: (value) => String(value ?? ''),
    escAttr: (value) => String(value ?? ''),
    fullDate: (value) => String(value),
    timeAgo: (value) => String(value),
    toast(message, kind) {
      state.toasts.push({ message, kind: kind || 'success' });
    },
    modal(html) {
      state.modalHtml = html;
      const submitButton = { disabled: false };
      const form = {
        title: { value: '' },
        description: { value: '' },
        scheduledAt: { value: '' },
        meetingUrl: { value: '' },
        addEventListener(name, handler) {
          if (name === 'submit') state.submit = handler;
        },
        querySelector() {
          return submitButton;
        }
      };
      state.form = form;
      state.submitButton = submitButton;
      return {
        querySelector(selector) {
          return selector === '[data-live-form]' ? form : null;
        }
      };
    },
    closeModal() {
      state.closed += 1;
    },
    confirm: async () => true,
    reloadRoute() {},
    async api(pathname, options = {}) {
      state.calls.push({ pathname, options });
      if (options.method === 'PATCH') {
        if (state.failPatch) throw new Error('Choose a future date and time for the class.');
        current = { ...current, ...options.body };
        return { ok: true, liveClass: current };
      }
      return { liveClass: { ...current }, questions: [], chat: [], attending: false, canTeach: true };
    }
  };
  const document = {
    hidden: false,
    title: '',
    addEventListener() {},
    querySelector(selector) {
      return selector === '[data-live-panels]' ? container : null;
    }
  };
  const window = {
    OCApp: App,
    location: { pathname: '/live/7' },
    setInterval() {
      return 1;
    },
    clearInterval() {},
    addEventListener() {}
  };
  const source = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app-learning.js'), 'utf8');
  vm.runInNewContext(source, {
    window,
    document,
    console,
    setTimeout,
    clearTimeout,
    FormData: class {}
  });
  return {
    state,
    async render() {
      await App.pages.liveClass({ params: { id: '7' } });
      return container.innerHTML;
    },
    async clickEdit() {
      await clickHandlers.click();
    }
  };
}

test('trainer live-class edit control is prefilled and submits a PATCH update', async () => {
  for (const status of ['live', 'ended', 'cancelled']) {
    const locked = await createTrainerEditRoom(status).render();
    assert.doesNotMatch(locked, /data-live-edit/, `no Edit button for ${status} classes`);
  }

  const room = createTrainerEditRoom('scheduled');
  const html = await room.render();
  assert.match(html, /data-live-edit>Edit class<\/button>/, 'Edit button shows for scheduled classes');
  assert.match(html, /data-live-status="live">Start class<\/button>/, 'status controls stay');
  assert.match(html, /data-live-status="cancelled">Cancel class<\/button>/, 'cancel control stays');

  room.state.calls.length = 0;
  await room.clickEdit();
  assert.match(room.state.modalHtml, /Edit live class/);
  assert.match(room.state.modalHtml, /value="Original Edit Class"/);
  assert.match(room.state.modalHtml, /Original description/);
  assert.ok(
    room.state.modalHtml.includes(`value="${localDateTimeValueForTest('2030-01-02T10:00:00.000Z')}"`),
    'scheduled date is prefilled in local time'
  );

  room.state.form.title.value = 'Rescheduled Edit Class';
  room.state.form.description.value = 'Updated description';
  room.state.form.scheduledAt.value = '2030-02-03T11:30';
  room.state.form.meetingUrl.value = '';
  await room.state.submit({ preventDefault() {} });

  const patch = room.state.calls.find((call) => call.options.method === 'PATCH');
  assert.ok(patch, 'edit sends a PATCH request');
  assert.equal(patch.pathname, '/api/live-classes/7');
  assert.equal(patch.options.body.title, 'Rescheduled Edit Class');
  assert.equal(patch.options.body.description, 'Updated description');
  assert.equal(patch.options.body.meetingUrl, '');
  assert.equal(patch.options.body.scheduledAt, new Date('2030-02-03T11:30').toISOString());
  assert.ok(!('status' in patch.options.body), 'edit does not send a status');
  assert.equal(room.state.closed, 1, 'modal closes after save');
  assert.equal(room.state.toasts.at(-1).message, 'Live class updated.');
  assert.equal(room.state.toasts.at(-1).kind, 'success');
  const refresh = room.state.calls.filter((call) => !call.options.method || call.options.method === 'GET');
  assert.equal(refresh.at(-1).pathname, '/api/live-classes/7', 'class refreshes after save');

  const failed = createTrainerEditRoom('scheduled', { failPatch: true });
  await failed.render();
  await failed.clickEdit();
  failed.state.form.title.value = 'Failed Edit Class';
  failed.state.form.scheduledAt.value = '2030-02-03T11:30';
  failed.state.form.meetingUrl.value = '';
  await failed.state.submit({ preventDefault() {} });
  assert.equal(failed.state.closed, 0, 'modal stays open on error');
  assert.equal(failed.state.toasts.at(-1).kind, 'error');
  assert.equal(failed.state.toasts.at(-1).message, 'Choose a future date and time for the class.');
  assert.equal(failed.state.submitButton.disabled, false, 'save button is enabled again on error');
});

function createAdminUserPanelEditHarness(status, { failPatch = false } = {}) {
  const listeners = {};
  const state = { calls: [], toasts: [], modalHtml: '', closed: 0, reloaded: 0, failPatch, submit: null, form: null, submitButton: null };
  const item = { ...adminLiveClassItem(status), description: 'Admin description here' };
  let current = { ...item };
  const App = {
    ROLE_LABELS: {},
    pages: {},
    state: { user: { isAdmin: true } },
    loading() {},
    render() {},
    error() {},
    esc: (value) => String(value ?? ''),
    escAttr: (value) => String(value ?? ''),
    fullDate: (value) => String(value),
    toast(message, kind) {
      state.toasts.push({ message, kind: kind || 'success' });
    },
    closeModal() {
      state.closed += 1;
    },
    reloadRoute() {
      state.reloaded += 1;
    },
    modal(html) {
      state.modalHtml = html;
      const submitButton = { disabled: false };
      const form = {
        title: { value: '' },
        description: { value: '' },
        scheduledAt: { value: '' },
        meetingUrl: { value: '' },
        addEventListener(name, handler) {
          if (name === 'submit') state.submit = handler;
        },
        querySelector() {
          return submitButton;
        }
      };
      state.form = form;
      state.submitButton = submitButton;
      return {
        querySelector(selector) {
          return selector === '[data-admin-live-edit-form]' ? form : null;
        }
      };
    },
    async api(pathname, options = {}) {
      state.calls.push({ pathname, options });
      if (pathname === '/api/admin/live-classes') return { classes: [current] };
      if (options.method === 'PATCH') {
        if (state.failPatch) throw new Error('Choose a future date and time for the class.');
        current = { ...current, ...options.body };
        return { ok: true, liveClass: current };
      }
      return {};
    }
  };
  const document = {
    title: '',
    addEventListener(name, handler) {
      listeners[name] = handler;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    }
  };
  const window = { OCApp: App };
  const source = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app-admin.js'), 'utf8');
  const marker = '})();';
  const markerAt = source.lastIndexOf(marker);
  assert.ok(markerAt !== -1, 'test hook marker is found in app-admin.js');
  const instrumented = `${source.slice(0, markerAt)}  window.__renderAdminLive = renderLive;\n${source.slice(markerAt)}`;
  vm.runInNewContext(instrumented, { window, document, console, setTimeout, clearTimeout });
  return {
    state,
    async render() {
      return window.__renderAdminLive();
    },
    async clickEdit() {
      const button = { dataset: { id: String(item.id) } };
      await listeners.click({
        target: {
          closest: (selector) => (selector === '[data-admin-live-edit]' ? button : null)
        }
      });
    }
  };
}

function createStandaloneAdminEditHarness(status, { failPatch = false } = {}) {
  const item = { ...adminLiveClassItem(status), description: 'Standalone description here' };
  const state = { requests: [], toasts: [], failPatch, editClick: null, submit: null, form: null };
  const main = {
    innerHTML: '',
    querySelectorAll(selector) {
      if (selector !== '[data-action]') return [];
      return [
        {
          dataset: { action: 'live-edit', id: String(item.id) },
          addEventListener(name, handler) {
            if (name === 'click') state.editClick = handler;
          }
        }
      ];
    }
  };
  const modalRoot = { hidden: true, innerHTML: '', onclick: null, querySelector: () => null };
  const toastRoot = {
    appendChild(element) {
      state.toasts.push(element.textContent);
    }
  };
  const form = {
    title: { value: '' },
    description: { value: '' },
    scheduledAt: { value: '' },
    meetingUrl: { value: '' },
    addEventListener(name, handler) {
      if (name === 'submit') state.submit = handler;
    }
  };
  state.form = form;
  const fetchStub = async (url, options = {}) => {
    const method = (options && options.method) || 'GET';
    const body = options && options.body ? JSON.parse(options.body) : undefined;
    state.requests.push({ url, method, body });
    if (url.endsWith(`/api/live-classes/${item.id}`) && method === 'PATCH') {
      if (state.failPatch) {
        return {
          ok: false,
          status: 400,
          statusText: 'Bad Request',
          text: async () => JSON.stringify({ error: 'Choose a future date and time for the class.' })
        };
      }
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => JSON.stringify({ ok: true, liveClass: { ...item, ...body } })
      };
    }
    if (url.includes('/api/admin/live-classes')) {
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => JSON.stringify({ classes: [item] })
      };
    }
    return { ok: true, status: 200, statusText: 'OK', text: async () => JSON.stringify({}) };
  };
  const document = {
    addEventListener() {},
    querySelector(selector) {
      if (selector === '#adminMain') return main;
      if (selector === '#adminModal') return modalRoot;
      if (selector === '#liveClassEditForm') return form;
      if (selector === '#adminToasts') return toastRoot;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement() {
      return { textContent: '', className: '', style: {}, remove() {} };
    }
  };
  const window = { ADMIN_PANEL_CONFIG: {}, confirm: () => true };
  const source = fs.readFileSync(path.join(ROOT, 'public', 'admin-panel', 'assets', 'app.js'), 'utf8');
  const marker = '})();';
  const markerAt = source.lastIndexOf(marker);
  assert.ok(markerAt !== -1, 'test hook marker is found in the admin panel');
  const instrumented = `${source.slice(0, markerAt)}  window.__renderAdminLive = renderLive;\n${source.slice(markerAt)}`;
  vm.runInNewContext(instrumented, {
    window,
    document,
    console,
    setTimeout: (handler) => {
      try {
        handler();
      } catch {
        /* ignore timer callback errors in the test DOM */
      }
      return 1;
    },
    clearTimeout() {},
    fetch: fetchStub
  });
  return {
    state,
    main,
    modalRoot,
    async render() {
      await window.__renderAdminLive(main);
      return main.innerHTML;
    },
    async clickEdit() {
      await state.editClick();
    },
    async submit() {
      await state.submit({ preventDefault() {} });
    }
  };
}

test('admin panels show edit only for scheduled classes and submit a prefilled PATCH update', async () => {
  for (const status of ['live', 'ended', 'cancelled']) {
    const userPanelHtml = await createAdminUserPanelEditHarness(status).render();
    assert.doesNotMatch(userPanelHtml, /data-admin-live-edit/, `User Panel hides Edit for ${status}`);
    const standalone = createStandaloneAdminEditHarness(status);
    const standaloneHtml = await standalone.render();
    assert.doesNotMatch(standaloneHtml, /data-action="live-edit"/, `Admin Panel hides Edit for ${status}`);
  }

  const userPanel = createAdminUserPanelEditHarness('scheduled');
  const userPanelHtml = await userPanel.render();
  assert.match(userPanelHtml, /data-admin-live-edit data-id="11">Edit<\/button>/, 'User Panel shows Edit');
  assert.match(userPanelHtml, /data-admin-live="cancel" data-id="11">Cancel<\/button>/, 'User Panel keeps Cancel');
  assert.match(userPanelHtml, /href="\/live\/11">View<\/a>/, 'User Panel keeps View');

  await userPanel.clickEdit();
  assert.match(userPanel.state.modalHtml, /Edit live class/);
  assert.match(userPanel.state.modalHtml, /value="Admin Control Class"/);
  assert.match(userPanel.state.modalHtml, /Admin description here/);
  assert.ok(
    userPanel.state.modalHtml.includes(`value="${localDateTimeValueForTest('2026-12-29T10:00:00.000Z')}"`),
    'User Panel prefills the local date and time'
  );
  userPanel.state.form.title.value = 'Admin User Panel Edit';
  userPanel.state.form.description.value = 'Updated by admin';
  userPanel.state.form.scheduledAt.value = '2030-03-04T09:15';
  userPanel.state.form.meetingUrl.value = 'https://example.com/admin-room';
  await userPanel.state.submit({ preventDefault() {} });
  const userPanelPatch = userPanel.state.calls.find((call) => call.options.method === 'PATCH');
  assert.ok(userPanelPatch, 'User Panel edit sends a PATCH request');
  assert.equal(userPanelPatch.pathname, '/api/live-classes/11');
  assert.equal(userPanelPatch.options.body.title, 'Admin User Panel Edit');
  assert.equal(userPanelPatch.options.body.description, 'Updated by admin');
  assert.equal(userPanelPatch.options.body.meetingUrl, 'https://example.com/admin-room');
  assert.equal(userPanelPatch.options.body.scheduledAt, new Date('2030-03-04T09:15').toISOString());
  assert.ok(!('status' in userPanelPatch.options.body), 'User Panel edit does not send a status');
  assert.equal(userPanel.state.closed, 1);
  assert.equal(userPanel.state.toasts.at(-1).message, 'Live class updated.');
  assert.equal(userPanel.state.reloaded, 1, 'User Panel reloads after save');

  const userPanelFailed = createAdminUserPanelEditHarness('scheduled', { failPatch: true });
  await userPanelFailed.render();
  await userPanelFailed.clickEdit();
  userPanelFailed.state.form.title.value = 'Failed Admin Edit';
  userPanelFailed.state.form.scheduledAt.value = '2030-03-04T09:15';
  userPanelFailed.state.form.meetingUrl.value = '';
  await userPanelFailed.state.submit({ preventDefault() {} });
  assert.equal(userPanelFailed.state.closed, 0);
  assert.equal(userPanelFailed.state.toasts.at(-1).kind, 'error');
  assert.equal(userPanelFailed.state.submitButton.disabled, false);

  const standalone = createStandaloneAdminEditHarness('scheduled');
  const standaloneHtml = await standalone.render();
  assert.match(standaloneHtml, /data-action="live-edit" data-id="11">Edit<\/button>/, 'standalone panel shows Edit');
  assert.match(standaloneHtml, /data-action="live-cancel" data-id="11">Cancel<\/button>/, 'standalone panel keeps Cancel');

  await standalone.clickEdit();
  assert.equal(standalone.modalRoot.hidden, false, 'edit modal opens');
  assert.match(standalone.modalRoot.innerHTML, /Edit live class/);
  assert.match(standalone.modalRoot.innerHTML, /value="Admin Control Class"/);
  assert.match(standalone.modalRoot.innerHTML, /Standalone description here/);
  assert.ok(
    standalone.modalRoot.innerHTML.includes(`value="${localDateTimeValueForTest('2026-12-29T10:00:00.000Z')}"`),
    'standalone panel prefills the local date and time'
  );
  const listRequestsBefore = standalone.state.requests.filter((entry) => entry.url.includes('/api/admin/live-classes')).length;
  standalone.state.form.title.value = 'Standalone Admin Edit';
  standalone.state.form.description.value = 'Updated in standalone';
  standalone.state.form.scheduledAt.value = '2030-04-05T14:45';
  standalone.state.form.meetingUrl.value = '';
  await standalone.submit();
  const standalonePatch = standalone.state.requests.find((entry) => entry.method === 'PATCH');
  assert.ok(standalonePatch, 'standalone edit sends a PATCH request');
  assert.ok(standalonePatch.url.endsWith('/api/live-classes/11'));
  assert.equal(standalonePatch.body.title, 'Standalone Admin Edit');
  assert.equal(standalonePatch.body.description, 'Updated in standalone');
  assert.equal(standalonePatch.body.meetingUrl, '');
  assert.equal(standalonePatch.body.scheduledAt, new Date('2030-04-05T14:45').toISOString());
  assert.ok(!('status' in standalonePatch.body), 'standalone edit does not send a status');
  assert.equal(standalone.modalRoot.hidden, true, 'edit modal closes after save');
  assert.ok(standalone.state.toasts.includes('Live class updated.'));
  const listRequestsAfter = standalone.state.requests.filter((entry) => entry.url.includes('/api/admin/live-classes')).length;
  assert.equal(listRequestsAfter, listRequestsBefore + 1, 'standalone panel reloads the list after save');

  const standaloneFailed = createStandaloneAdminEditHarness('scheduled', { failPatch: true });
  await standaloneFailed.render();
  await standaloneFailed.clickEdit();
  standaloneFailed.state.form.title.value = 'Failed Standalone Edit';
  standaloneFailed.state.form.scheduledAt.value = '2030-04-05T14:45';
  standaloneFailed.state.form.meetingUrl.value = '';
  await standaloneFailed.submit();
  assert.equal(standaloneFailed.modalRoot.hidden, false, 'modal stays open on error');
  assert.ok(
    standaloneFailed.state.toasts.includes('Choose a future date and time for the class.'),
    'standalone panel shows the error toast'
  );
});
test('lesson reorder changes course order and preserves lesson data', async () => {
  const courseId = await createPublishedCourse('Lesson Reorder Data Course');
  const first = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson One', kind: 'text', content: 'First body' }
  });
  assert.equal(first.status, 201, first.text);
  const second = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Two', kind: 'text', content: 'Second body' }
  });
  assert.equal(second.status, 201, second.text);
  const firstId = first.json.lesson.id;
  const secondId = second.json.lesson.id;

  const reorder = await api(`/api/courses/${courseId}/lessons/order`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { lessonIds: [secondId, firstId] }
  });
  assert.equal(reorder.status, 200, reorder.text);

  const detail = await api(`/api/courses/${courseId}`, { cookie: cookies.approvedTrainer });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.lessons[0].id, secondId);
  assert.equal(detail.json.lessons[1].id, firstId);
  assert.equal(detail.json.lessons[0].position, 1);
  assert.equal(detail.json.lessons[1].position, 2);
  assert.equal(detail.json.lessons[0].title, 'Lesson Two');
  assert.equal(detail.json.lessons[1].title, 'Lesson One');
});

test('lesson reorder rejects malformed, duplicate, missing and foreign ids', async () => {
  const courseId = await createPublishedCourse('Lesson Reorder Invalid Course');
  const first = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson One', kind: 'text', content: 'One' }
  });
  assert.equal(first.status, 201, first.text);
  const second = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Two', kind: 'text', content: 'Two' }
  });
  assert.equal(second.status, 201, second.text);
  const firstId = first.json.lesson.id;
  const secondId = second.json.lesson.id;

  const malformed = await api(`/api/courses/${courseId}/lessons/order`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { lessonIds: [firstId, 'bad'] }
  });
  assert.equal(malformed.status, 400, malformed.text);

  const duplicate = await api(`/api/courses/${courseId}/lessons/order`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { lessonIds: [firstId, firstId] }
  });
  assert.equal(duplicate.status, 400, duplicate.text);

  const missing = await api(`/api/courses/${courseId}/lessons/order`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { lessonIds: [firstId] }
  });
  assert.equal(missing.status, 409, missing.text);

  const otherCourse = await createPublishedCourse('Lesson Reorder Foreign Course');
  const foreign = await api(`/api/courses/${otherCourse}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Foreign Lesson', kind: 'text', content: 'Foreign' }
  });
  assert.equal(foreign.status, 201, foreign.text);
  const foreignId = foreign.json.lesson.id;

  const foreignResult = await api(`/api/courses/${courseId}/lessons/order`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { lessonIds: [firstId, foreignId] }
  });
  assert.equal(foreignResult.status, 409, foreignResult.text);
});

test('lesson reorder requires owner or administrator', async () => {
  const courseId = await createPublishedCourse('Lesson Reorder Permission Course');
  const first = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson One', kind: 'text', content: 'One' }
  });
  assert.equal(first.status, 201, first.text);
  const second = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Two', kind: 'text', content: 'Two' }
  });
  assert.equal(second.status, 201, second.text);
  const firstId = first.json.lesson.id;
  const secondId = second.json.lesson.id;

  const memberResult = await api(`/api/courses/${courseId}/lessons/order`, {
    method: 'PATCH',
    cookie: cookies.member,
    body: { lessonIds: [secondId, firstId] }
  });
  assert.equal(memberResult.status, 403, memberResult.text);

  const adminResult = await api(`/api/courses/${courseId}/lessons/order`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { lessonIds: [secondId, firstId] }
  });
  assert.equal(adminResult.status, 200, adminResult.text);
});

test('lesson reorder returns 409 for a stale list after an add', async () => {
  const courseId = await createPublishedCourse('Lesson Reorder Stale Course');
  const first = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson One', kind: 'text', content: 'One' }
  });
  assert.equal(first.status, 201, first.text);
  const second = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Two', kind: 'text', content: 'Two' }
  });
  assert.equal(second.status, 201, second.text);
  const firstId = first.json.lesson.id;
  const secondId = second.json.lesson.id;

  const third = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Three', kind: 'text', content: 'Three' }
  });
  assert.equal(third.status, 201, third.text);

  const stale = await api(`/api/courses/${courseId}/lessons/order`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { lessonIds: [firstId, secondId] }
  });
  assert.equal(stale.status, 409, stale.text);
});

test('concurrent lesson reorder requests leave valid positions', async () => {
  const courseId = await createPublishedCourse('Lesson Reorder Concurrent Course');
  const first = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson One', kind: 'text', content: 'One' }
  });
  assert.equal(first.status, 201, first.text);
  const second = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Two', kind: 'text', content: 'Two' }
  });
  assert.equal(second.status, 201, second.text);
  const third = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Three', kind: 'text', content: 'Three' }
  });
  assert.equal(third.status, 201, third.text);
  const ids = [first.json.lesson.id, second.json.lesson.id, third.json.lesson.id];
  const reversed = [third.json.lesson.id, second.json.lesson.id, first.json.lesson.id];

  const [a, b] = await Promise.all([
    api(`/api/courses/${courseId}/lessons/order`, {
      method: 'PATCH',
      cookie: cookies.approvedTrainer,
      body: { lessonIds: ids }
    }),
    api(`/api/courses/${courseId}/lessons/order`, {
      method: 'PATCH',
      cookie: cookies.approvedTrainer,
      body: { lessonIds: reversed }
    })
  ]);
  assert.ok(a.status === 200 || a.status === 409, a.text);
  assert.ok(b.status === 200 || b.status === 409, b.text);

  const detail = await api(`/api/courses/${courseId}`, { cookie: cookies.approvedTrainer });
  assert.equal(detail.status, 200, detail.text);
  const positions = detail.json.lessons.map((lesson) => lesson.position);
  assert.deepEqual(positions, [1, 2, 3]);
  const resultIds = detail.json.lessons.map((lesson) => lesson.id);
  const valid =
    JSON.stringify(resultIds) === JSON.stringify(ids) ||
    JSON.stringify(resultIds) === JSON.stringify(reversed);
  assert.ok(valid, 'final order must be one of the requested orders');
});

test('concurrent lesson add and reorder does not corrupt positions', async () => {
  const courseId = await createPublishedCourse('Lesson Add Reorder Concurrent Course');
  const first = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson One', kind: 'text', content: 'One' }
  });
  assert.equal(first.status, 201, first.text);
  const second = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Two', kind: 'text', content: 'Two' }
  });
  assert.equal(second.status, 201, second.text);
  const firstId = first.json.lesson.id;
  const secondId = second.json.lesson.id;

  const [addResult, reorderResult] = await Promise.all([
    api(`/api/courses/${courseId}/lessons`, {
      method: 'POST',
      cookie: cookies.approvedTrainer,
      body: { title: 'Lesson Three', kind: 'text', content: 'Three' }
    }),
    api(`/api/courses/${courseId}/lessons/order`, {
      method: 'PATCH',
      cookie: cookies.approvedTrainer,
      body: { lessonIds: [firstId, secondId] }
    })
  ]);
  assert.equal(addResult.status, 201, addResult.text);
  assert.ok(reorderResult.status === 200 || reorderResult.status === 409, reorderResult.text);

  const detail = await api(`/api/courses/${courseId}`, { cookie: cookies.approvedTrainer });
  assert.equal(detail.status, 200, detail.text);
  const positions = detail.json.lessons.map((lesson) => lesson.position);
  assert.equal(new Set(positions).size, positions.length, 'positions must be unique');
  const sorted = [...detail.json.lessons].sort((a, b) => a.position - b.position || a.id - b.id);
  assert.deepEqual(detail.json.lessons, sorted, 'lessons must stay ordered by position');
});

test('concurrent lesson delete and reorder does not corrupt positions', async () => {
  const courseId = await createPublishedCourse('Lesson Delete Reorder Concurrent Course');
  const first = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson One', kind: 'text', content: 'One' }
  });
  assert.equal(first.status, 201, first.text);
  const second = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Two', kind: 'text', content: 'Two' }
  });
  assert.equal(second.status, 201, second.text);
  const third = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Three', kind: 'text', content: 'Three' }
  });
  assert.equal(third.status, 201, third.text);
  const firstId = first.json.lesson.id;
  const secondId = second.json.lesson.id;
  const thirdId = third.json.lesson.id;

  const [deleteResult, reorderResult] = await Promise.all([
    api(`/api/lessons/${thirdId}`, {
      method: 'DELETE',
      cookie: cookies.approvedTrainer
    }),
    api(`/api/courses/${courseId}/lessons/order`, {
      method: 'PATCH',
      cookie: cookies.approvedTrainer,
      body: { lessonIds: [firstId, secondId, thirdId] }
    })
  ]);
  assert.equal(deleteResult.status, 200, deleteResult.text);
  assert.ok(reorderResult.status === 200 || reorderResult.status === 409, reorderResult.text);

  const detail = await api(`/api/courses/${courseId}`, { cookie: cookies.approvedTrainer });
  assert.equal(detail.status, 200, detail.text);
  const positions = detail.json.lessons.map((lesson) => lesson.position);
  assert.equal(new Set(positions).size, positions.length, 'positions must be unique');
  const sorted = [...detail.json.lessons].sort((a, b) => a.position - b.position || a.id - b.id);
  assert.deepEqual(detail.json.lessons, sorted, 'lessons must stay ordered by position');
});

test('failed lesson reorder leaves positions unchanged', async () => {
  const courseId = await createPublishedCourse('Lesson Reorder Failure Course');
  const first = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson One', kind: 'text', content: 'One' }
  });
  assert.equal(first.status, 201, first.text);
  const second = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.approvedTrainer,
    body: { title: 'Lesson Two', kind: 'text', content: 'Two' }
  });
  assert.equal(second.status, 201, second.text);
  const firstId = first.json.lesson.id;
  const secondId = second.json.lesson.id;

  const before = await api(`/api/courses/${courseId}`, { cookie: cookies.approvedTrainer });
  const failed = await api(`/api/courses/${courseId}/lessons/order`, {
    method: 'PATCH',
    cookie: cookies.approvedTrainer,
    body: { lessonIds: [firstId, firstId] }
  });
  assert.equal(failed.status, 400, failed.text);

  const after = await api(`/api/courses/${courseId}`, { cookie: cookies.approvedTrainer });
  assert.deepEqual(after.json.lessons.map((lesson) => lesson.id), before.json.lessons.map((lesson) => lesson.id));
  assert.deepEqual(after.json.lessons.map((lesson) => lesson.position), before.json.lessons.map((lesson) => lesson.position));
});
