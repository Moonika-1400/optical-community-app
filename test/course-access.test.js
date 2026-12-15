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
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-course-access-'));
const DB_FILE = path.join(TEST_DIR, 'course-access.db');
const PASSWORD = 'Password123!';
const ADMIN_EMAIL = 'admin@course-access.test';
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
    organizationName: 'Course Access Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'Course Access College',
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
  await register('owner', 'Owner Account', 'owner@course-access.test', 'optometrist');
  await register('member', 'Member Account', 'member@course-access.test', 'student');
  await register('trainer', 'Trainer Account', 'trainer@course-access.test', 'trainer');

  const approved = await api(`/api/admin/users/${ids.trainer}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'approve_trainer' }
  });
  assert.equal(approved.status, 200, approved.text);
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

let freeCourseId;
let paidCourseId;
let textLessonId;
let materialLessonId;
let materialPath = '';

test('trainers can create free and paid courses with lessons', async () => {
  const freeCourse = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.trainer,
    body: {
      title: 'Free Access Course',
      summary: 'Free course',
      category: 'Optometry',
      level: 'Beginner',
      price: 0
    }
  });
  assert.equal(freeCourse.status, 201, freeCourse.text);
  freeCourseId = freeCourse.json.course.id;

  const paidCourse = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.trainer,
    body: {
      title: 'Paid Access Course',
      summary: 'Paid course',
      category: 'Optometry',
      level: 'Beginner',
      price: 1000
    }
  });
  assert.equal(paidCourse.status, 201, paidCourse.text);
  paidCourseId = paidCourse.json.course.id;

  await api(`/api/courses/${freeCourseId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { isPublished: true }
  });
  await api(`/api/courses/${paidCourseId}`, {
    method: 'PATCH',
    cookie: cookies.trainer,
    body: { isPublished: true }
  });

  const textLesson = await api(`/api/courses/${freeCourseId}/lessons`, {
    method: 'POST',
    cookie: cookies.trainer,
    body: { title: 'Protected Lesson', kind: 'text', content: 'Protected lesson body' }
  });
  assert.equal(textLesson.status, 201, textLesson.text);
  textLessonId = textLesson.json.lesson.id;
  assert.equal(textLesson.json.lesson.content, 'Protected lesson body');

  const materialData = 'data:text/plain;base64,' + Buffer.from('Course material text').toString('base64');
  const materialLesson = await api(`/api/courses/${freeCourseId}/lessons`, {
    method: 'POST',
    cookie: cookies.trainer,
    body: {
      title: 'Protected Material',
      kind: 'material',
      content: 'Material notes',
      attachment: { name: 'material.txt', dataUrl: materialData }
    }
  });
  assert.equal(materialLesson.status, 201, materialLesson.text);
  materialLessonId = materialLesson.json.lesson.id;
  materialPath = materialLesson.json.lesson.materialPath;
  assert.ok(materialPath, 'material path is returned to the owner');
});

test('non-enrolled users cannot read protected lesson content or paths', async () => {
  const detail = await api(`/api/courses/${freeCourseId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.course.enrolled, false);
  const lesson = detail.json.lessons.find((entry) => entry.id === textLessonId);
  assert.ok(lesson, 'lesson is listed');
  assert.equal(lesson.content, '');
  assert.equal(lesson.videoUrl, '');
  assert.equal(lesson.materialPath, '');
  assert.equal(lesson.materialName, '');
});

test('course owners and administrators can read protected lesson content', async () => {
  const ownerDetail = await api(`/api/courses/${freeCourseId}`, { cookie: cookies.trainer });
  assert.equal(ownerDetail.status, 200, ownerDetail.text);
  const ownerLesson = ownerDetail.json.lessons.find((entry) => entry.id === textLessonId);
  assert.equal(ownerLesson.content, 'Protected lesson body');

  const adminDetail = await api(`/api/courses/${freeCourseId}`, { cookie: cookies.admin });
  assert.equal(adminDetail.status, 200, adminDetail.text);
  const adminLesson = adminDetail.json.lessons.find((entry) => entry.id === textLessonId);
  assert.equal(adminLesson.content, 'Protected lesson body');
});

test('enrolled students can read protected content and material download is authorized', async () => {
  const enrolled = await api(`/api/courses/${freeCourseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);

  const detail = await api(`/api/courses/${freeCourseId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.course.enrolled, true);
  const lesson = detail.json.lessons.find((entry) => entry.id === textLessonId);
  assert.equal(lesson.content, 'Protected lesson body');

  const download = await fetch(baseUrl + materialPath, {
    headers: { Cookie: cookies.member, Origin: baseUrl }
  });
  assert.equal(download.status, 200, 'enrolled student can download material');

  const ownerDownload = await fetch(baseUrl + materialPath, {
    headers: { Cookie: cookies.trainer, Origin: baseUrl }
  });
  assert.equal(ownerDownload.status, 200, 'course owner can download material');

  const adminDownload = await fetch(baseUrl + materialPath, {
    headers: { Cookie: cookies.admin, Origin: baseUrl }
  });
  assert.equal(adminDownload.status, 200, 'administrator can download material');
});

test('non-enrolled users cannot download course materials', async () => {
  // Register a second student who is not enrolled.
  await register('outsider', 'Outsider Account', 'outsider@course-access.test', 'student');
  const download = await fetch(baseUrl + materialPath, {
    headers: { Cookie: cookies.outsider, Origin: baseUrl }
  });
  assert.equal(download.status, 404, 'non-enrolled user cannot download material');
});

test('free-course enrolment works and duplicate enrolment is rejected', async () => {
  // Use a fresh free course so the member is not already enrolled.
  const course = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.trainer,
    body: { title: 'Free Duplicate Course', summary: 'Free', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(course.status, 201, course.text);
  const courseId = course.json.course.id;
  await api(`/api/courses/${courseId}`, { method: 'PATCH', cookie: cookies.trainer, body: { isPublished: true } });

  const first = await api(`/api/courses/${courseId}/enroll`, { method: 'POST', cookie: cookies.member, body: {} });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.enrolled, true);

  const second = await api(`/api/courses/${courseId}/enroll`, { method: 'POST', cookie: cookies.member, body: {} });
  assert.equal(second.status, 409, second.text);
});

test('paid-course enrolment requires a valid membership', async () => {
  const detail = await api(`/api/courses/${paidCourseId}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.course.price, 1000);
  assert.equal(detail.json.course.membershipRequired, true);
  assert.equal(detail.json.course.canEnroll, false);

  const denied = await api(`/api/courses/${paidCourseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(denied.status, 403, denied.text);

  // Request a paid plan and have an administrator confirm it.
  const requested = await api('/api/subscription/subscribe', {
    method: 'POST',
    cookie: cookies.member,
    body: { plan: 'learner', reference: 'COURSE-ACCESS' }
  });
  assert.equal(requested.status, 201, requested.text);

  const subscriptions = await api('/api/admin/subscriptions', { cookie: cookies.admin });
  assert.equal(subscriptions.status, 200, subscriptions.text);
  const subscription = subscriptions.json.subscriptions.find((entry) => entry.userId === ids.member);
  assert.ok(subscription, 'member subscription exists');

  const activated = await api(`/api/admin/subscriptions/${subscription.id}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'activate' }
  });
  assert.equal(activated.status, 200, activated.text);

  const allowed = await api(`/api/courses/${paidCourseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(allowed.status, 200, allowed.text);

  const paidDetail = await api(`/api/courses/${paidCourseId}`, { cookie: cookies.member });
  assert.equal(paidDetail.status, 200, paidDetail.text);
  assert.equal(paidDetail.json.course.enrolled, true);
  assert.equal(paidDetail.json.course.membershipRequired, false);
});

test('lesson completion and certificate issuance still work after enrolment', async () => {
  const course = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.trainer,
    body: { title: 'Certificate Course', summary: 'Certificate', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(course.status, 201, course.text);
  const courseId = course.json.course.id;
  await api(`/api/courses/${courseId}`, { method: 'PATCH', cookie: cookies.trainer, body: { isPublished: true } });
  const lesson = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.trainer,
    body: { title: 'Certificate Lesson', kind: 'text', content: 'Complete me' }
  });
  assert.equal(lesson.status, 201, lesson.text);
  const lessonId = lesson.json.lesson.id;

  const enrolled = await api(`/api/courses/${courseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);

  const completed = await api(`/api/lessons/${lessonId}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(completed.status, 200, completed.text);
  assert.ok(completed.json.certificate && completed.json.certificate.code, 'certificate is issued');

  const ownCertificate = await api(`/api/certificates/${completed.json.certificate.code}`, {
    cookie: cookies.member
  });
  assert.equal(ownCertificate.status, 200, ownCertificate.text);

  // A different signed-in member cannot read another member's certificate.
  const otherCertificate = await api(`/api/certificates/${completed.json.certificate.code}`, {
    cookie: cookies.outsider
  });
  assert.equal(otherCertificate.status, 404, otherCertificate.text);
});