'use strict';

/* Focused coverage for LV-2: blocked trainers' courses and live classes are
   hidden and denied to members, while administrators keep moderation access. */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, before, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-blocked-trainer-'));
const DB_FILE = path.join(TEST_DIR, 'blocked-trainer.db');
const PASSWORD = 'Password123!';
const ADMIN_EMAIL = 'admin@blocked-trainer.test';
const ADMIN_PASSWORD = 'AdminPass123!';

let child = null;
let baseUrl = '';
let serverOutput = '';
const cookies = {};
const ids = {};
const data = {};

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

const STUDENT_PROFESSION = {
  profession: 'student',
  qualifications: ['Student'],
  workplaceType: 'student',
  studyCollege: 'LV-2 College',
  studyState: 'Maharashtra',
  studyCity: 'Pune',
  workState: 'Maharashtra',
  workCity: 'Pune'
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
      ...(role === 'student' ? STUDENT_PROFESSION : {})
    }
  });
  assert.equal(result.status, 201, result.text);
  ids[key] = result.json.user.id;
  cookies[key] = result.cookie;
}

async function login(email, password) {
  return api('/api/login', { method: 'POST', body: { email, password } });
}

async function approveTrainer(key) {
  const result = await api(`/api/admin/users/${ids[key]}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'approve_trainer' }
  });
  assert.equal(result.status, 200, result.text);
}

async function createCourse(trainerKey, title, price) {
  const created = await api('/api/courses', {
    method: 'POST',
    cookie: cookies[trainerKey],
    body: { title, summary: `${title} summary`, category: 'Optometry', level: 'Beginner', price }
  });
  assert.equal(created.status, 201, created.text);
  const id = created.json.course.id;
  const published = await api(`/api/courses/${id}`, {
    method: 'PATCH',
    cookie: cookies[trainerKey],
    body: { isPublished: true }
  });
  assert.equal(published.status, 200, published.text);
  return id;
}

async function createLiveClass(trainerKey, title) {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const created = await api('/api/live-classes', {
    method: 'POST',
    cookie: cookies[trainerKey],
    body: { title, scheduledAt: future, durationMinutes: 60 }
  });
  assert.equal(created.status, 201, created.text);
  return created.json.liveClass.id;
}

function courseIds(list) {
  return (list || []).map((course) => course.id);
}

function liveIds(list) {
  return (list || []).map((item) => item.id);
}

async function blockTrainer() {
  const result = await api(`/api/admin/users/${ids.blockedTrainer}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'block', reason: 'LV-2 blocked trainer test' }
  });
  assert.equal(result.status, 200, result.text);
}

before(async () => {
  await startServer();
  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  assert.equal(adminLogin.status, 200, adminLogin.text);
  cookies.admin = adminLogin.cookie;

  await register('blockedTrainer', 'Blocked Trainer', 'blocked-trainer@lv2.test', 'trainer');
  await register('otherTrainer', 'Other Trainer', 'other-trainer@lv2.test', 'trainer');
  await register('member', 'Enrolled Member', 'member@lv2.test', 'student');
  await register('newMember', 'New Member', 'new-member@lv2.test', 'student');
  await register('paidMember', 'Paid Member', 'paid-member@lv2.test', 'student');
  await approveTrainer('blockedTrainer');
  await approveTrainer('otherTrainer');

  data.freeCourseId = await createCourse('blockedTrainer', 'Blocked Trainer Free Course', 0);
  data.paidCourseId = await createCourse('blockedTrainer', 'Blocked Trainer Paid Course', 1000);
  data.otherCourseId = await createCourse('otherTrainer', 'Other Trainer Course', 0);

  const textLesson = await api(`/api/courses/${data.freeCourseId}/lessons`, {
    method: 'POST',
    cookie: cookies.blockedTrainer,
    body: { title: 'Protected Text Lesson', kind: 'text', content: 'Protected lesson body' }
  });
  assert.equal(textLesson.status, 201, textLesson.text);
  data.textLessonId = textLesson.json.lesson.id;

  const materialData = 'data:text/plain;base64,' + Buffer.from('LV-2 material text').toString('base64');
  const materialLesson = await api(`/api/courses/${data.freeCourseId}/lessons`, {
    method: 'POST',
    cookie: cookies.blockedTrainer,
    body: {
      title: 'Protected Material Lesson',
      kind: 'material',
      content: 'Material notes',
      attachment: { name: 'lv2-material.txt', dataUrl: materialData }
    }
  });
  assert.equal(materialLesson.status, 201, materialLesson.text);
  data.materialLessonId = materialLesson.json.lesson.id;
  data.materialPath = materialLesson.json.lesson.materialPath;
  assert.ok(data.materialPath, 'material path exists');

  const paidLesson = await api(`/api/courses/${data.paidCourseId}/lessons`, {
    method: 'POST',
    cookie: cookies.blockedTrainer,
    body: { title: 'Paid Lesson', kind: 'text', content: 'Paid lesson body' }
  });
  assert.equal(paidLesson.status, 201, paidLesson.text);
  data.paidLessonId = paidLesson.json.lesson.id;

  const otherLesson = await api(`/api/courses/${data.otherCourseId}/lessons`, {
    method: 'POST',
    cookie: cookies.otherTrainer,
    body: { title: 'Other Lesson', kind: 'text', content: 'Other lesson body' }
  });
  assert.equal(otherLesson.status, 201, otherLesson.text);
  data.otherLessonId = otherLesson.json.lesson.id;

  // A paid plan still works for the paid course before the trainer is blocked.
  const request = await api('/api/subscription/subscribe', {
    method: 'POST',
    cookie: cookies.paidMember,
    body: { plan: 'learner', reference: 'LV2-PAID' }
  });
  assert.equal(request.status, 201, request.text);
  const confirmed = await api(`/api/admin/payments/${request.json.paymentId}`, {
    method: 'PATCH',
    cookie: cookies.admin,
    body: { action: 'mark_paid' }
  });
  assert.equal(confirmed.status, 200, confirmed.text);
  data.paymentId = request.json.paymentId;

  const paidEnrolled = await api(`/api/courses/${data.paidCourseId}/enroll`, {
    method: 'POST',
    cookie: cookies.paidMember,
    body: {}
  });
  assert.equal(paidEnrolled.status, 200, paidEnrolled.text);

  // Non-entitled members still get the membership error before any block.
  const requiresPlan = await api(`/api/courses/${data.paidCourseId}/enroll`, {
    method: 'POST',
    cookie: cookies.newMember,
    body: {}
  });
  assert.equal(requiresPlan.status, 403, requiresPlan.text);
  assert.match(requiresPlan.json.error, /paid membership/i);

  // Enrol a member in the free course and complete every lesson for a certificate.
  const enrolled = await api(`/api/courses/${data.freeCourseId}/enroll`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(enrolled.status, 200, enrolled.text);

  const downloadBefore = await fetch(baseUrl + data.materialPath, {
    headers: { Cookie: cookies.member, Origin: baseUrl }
  });
  assert.equal(downloadBefore.status, 200, 'enrolled member can download material before block');

  const firstComplete = await api(`/api/lessons/${data.textLessonId}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(firstComplete.status, 200, firstComplete.text);
  const secondComplete = await api(`/api/lessons/${data.materialLessonId}/complete`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(secondComplete.status, 200, secondComplete.text);
  assert.ok(secondComplete.json.certificate && secondComplete.json.certificate.code, 'certificate issued');
  data.certificateCode = secondComplete.json.certificate.code;

  data.blockedLiveId = await createLiveClass('blockedTrainer', 'Blocked Trainer Live Class');
  data.otherLiveId = await createLiveClass('otherTrainer', 'Other Trainer Live Class');

  const joinBefore = await api(`/api/live-classes/${data.blockedLiveId}/join`, {
    method: 'POST',
    cookie: cookies.member,
    body: {}
  });
  assert.equal(joinBefore.status, 200, joinBefore.text);
  assert.ok(joinBefore.json.meetingUrl, 'meeting URL returned before block');

  cookies.blockedTrainerBeforeBlock = cookies.blockedTrainer;
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('LV-2 blocked trainer content access', async (t) => {
  await t.test('blocking blocks trainer authentication and sessions', async () => {
    await blockTrainer();

    const oldSession = await api('/api/me', { cookie: cookies.blockedTrainerBeforeBlock });
    assert.equal(oldSession.status, 401, oldSession.text);

    const relogin = await login('blocked-trainer@lv2.test', PASSWORD);
    assert.equal(relogin.status, 403, relogin.text);
    assert.match(relogin.json.error, /blocked|suspended/i);

    const oldWrite = await api('/api/courses', {
      method: 'POST',
      cookie: cookies.blockedTrainerBeforeBlock,
      body: { title: 'Should Not Exist', category: 'Optometry', level: 'Beginner', price: 0 }
    });
    assert.equal(oldWrite.status, 401, oldWrite.text);
  });

  await t.test('member course listings and search hide blocked trainer courses', async () => {
    const list = await api('/api/courses', { cookie: cookies.member });
    assert.equal(list.status, 200, list.text);
    const listed = courseIds(list.json.courses);
    assert.ok(listed.includes(data.otherCourseId), 'other trainer course remains listed');
    assert.ok(!listed.includes(data.freeCourseId), 'blocked free course hidden');
    assert.ok(!listed.includes(data.paidCourseId), 'blocked paid course hidden');

    const search = await api('/api/courses?search=Blocked', { cookie: cookies.member });
    assert.equal(search.status, 200, search.text);
    assert.equal(search.json.courses.length, 0, 'blocked course search returns nothing');

    const enrolledTab = await api('/api/courses?tab=enrolled', { cookie: cookies.member });
    assert.equal(enrolledTab.status, 200, enrolledTab.text);
    assert.ok(!courseIds(enrolledTab.json.courses).includes(data.freeCourseId), 'enrolled tab hides blocked course');
  });

  await t.test('course details, new enrolment and lesson completion are denied', async () => {
    const detail = await api(`/api/courses/${data.freeCourseId}`, { cookie: cookies.member });
    assert.equal(detail.status, 404, detail.text);
    assert.match(detail.json.error, /not found/i);

    const paidDetail = await api(`/api/courses/${data.paidCourseId}`, { cookie: cookies.paidMember });
    assert.equal(paidDetail.status, 404, paidDetail.text);

    const newEnroll = await api(`/api/courses/${data.freeCourseId}/enroll`, {
      method: 'POST',
      cookie: cookies.newMember,
      body: {}
    });
    assert.equal(newEnroll.status, 404, newEnroll.text);

    const paidEnroll = await api(`/api/courses/${data.paidCourseId}/enroll`, {
      method: 'POST',
      cookie: cookies.newMember,
      body: {}
    });
    assert.equal(paidEnroll.status, 404, paidEnroll.text);

    const complete = await api(`/api/lessons/${data.textLessonId}/complete`, {
      method: 'POST',
      cookie: cookies.member,
      body: {}
    });
    assert.equal(complete.status, 404, complete.text);
  });

  await t.test('existing enrolled members lose material download access', async () => {
    const download = await fetch(baseUrl + data.materialPath, {
      headers: { Cookie: cookies.member, Origin: baseUrl }
    });
    assert.equal(download.status, 404, 'enrolled member cannot download blocked trainer material');

    const adminDownload = await fetch(baseUrl + data.materialPath, {
      headers: { Cookie: cookies.admin, Origin: baseUrl }
    });
    assert.equal(adminDownload.status, 200, 'admin keeps material access for moderation');
  });

  await t.test('live-class listing, detail, join, chat and questions are denied', async () => {
    const list = await api('/api/live-classes', { cookie: cookies.member });
    assert.equal(list.status, 200, list.text);
    const listed = liveIds(list.json.classes);
    assert.ok(listed.includes(data.otherLiveId), 'other trainer class remains listed');
    assert.ok(!listed.includes(data.blockedLiveId), 'blocked trainer class hidden');

    const detail = await api(`/api/live-classes/${data.blockedLiveId}`, { cookie: cookies.member });
    assert.equal(detail.status, 404, detail.text);

    const join = await api(`/api/live-classes/${data.blockedLiveId}/join`, {
      method: 'POST',
      cookie: cookies.member,
      body: {}
    });
    assert.equal(join.status, 404, join.text);
    assert.equal(join.json.meetingUrl, undefined, 'no meeting URL is exposed');

    const chat = await api(`/api/live-classes/${data.blockedLiveId}/chat`, {
      method: 'POST',
      cookie: cookies.member,
      body: { body: 'Should not be saved' }
    });
    assert.equal(chat.status, 404, chat.text);

    const question = await api(`/api/live-classes/${data.blockedLiveId}/questions`, {
      method: 'POST',
      cookie: cookies.member,
      body: { question: 'Should this question be saved?' }
    });
    assert.equal(question.status, 404, question.text);

    const adminView = await api(`/api/live-classes/${data.blockedLiveId}`, { cookie: cookies.admin });
    assert.equal(adminView.status, 200, adminView.text);
    assert.equal(adminView.json.chat.length, 0, 'blocked chat was not saved');
    assert.equal(adminView.json.questions.length, 0, 'blocked question was not saved');
  });

  await t.test('members cannot modify blocked trainer content', async () => {
    const coursePatch = await api(`/api/courses/${data.freeCourseId}`, {
      method: 'PATCH',
      cookie: cookies.member,
      body: { title: 'Blocked trainer course edit' }
    });
    assert.equal(coursePatch.status, 403, coursePatch.text);

    const lessonPatch = await api(`/api/lessons/${data.textLessonId}`, {
      method: 'PATCH',
      cookie: cookies.member,
      body: { title: 'Blocked trainer lesson edit' }
    });
    assert.equal(lessonPatch.status, 403, lessonPatch.text);

    const reorder = await api(`/api/courses/${data.freeCourseId}/lessons/order`, {
      method: 'PATCH',
      cookie: cookies.member,
      body: { lessonIds: [data.textLessonId, data.materialLessonId] }
    });
    assert.equal(reorder.status, 403, reorder.text);

    const livePatch = await api(`/api/live-classes/${data.blockedLiveId}`, {
      method: 'PATCH',
      cookie: cookies.member,
      body: { title: 'Blocked trainer live class edit' }
    });
    assert.equal(livePatch.status, 403, livePatch.text);
  });

  await t.test('administrators retain access and moderation controls', async () => {
    const adminCourses = await api('/api/admin/courses', { cookie: cookies.admin });
    assert.equal(adminCourses.status, 200, adminCourses.text);
    const adminListed = courseIds(adminCourses.json.courses);
    assert.ok(adminListed.includes(data.freeCourseId));
    assert.ok(adminListed.includes(data.paidCourseId));

    const adminCourseDetail = await api(`/api/courses/${data.freeCourseId}`, { cookie: cookies.admin });
    assert.equal(adminCourseDetail.status, 200, adminCourseDetail.text);
    const lesson = adminCourseDetail.json.lessons.find((entry) => entry.id === data.textLessonId);
    assert.equal(lesson.content, 'Protected lesson body');

    const adminLive = await api(`/api/live-classes/${data.blockedLiveId}`, { cookie: cookies.admin });
    assert.equal(adminLive.status, 200, adminLive.text);
    assert.equal(adminLive.json.liveClass.canManage, true);

    const adminLiveList = await api('/api/admin/live-classes', { cookie: cookies.admin });
    assert.equal(adminLiveList.status, 200, adminLiveList.text);
    assert.ok(liveIds(adminLiveList.json.classes).includes(data.blockedLiveId));

    const manageCourse = await api(`/api/admin/courses/${data.freeCourseId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'publish' }
    });
    assert.equal(manageCourse.status, 200, manageCourse.text);

    const manageLive = await api(`/api/live-classes/${data.blockedLiveId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { title: 'Admin Edited Live Class' }
    });
    assert.equal(manageLive.status, 200, manageLive.text);
    assert.equal(manageLive.json.liveClass.title, 'Admin Edited Live Class');
  });

  await t.test('other trainers remain fully accessible', async () => {
    const courses = await api('/api/courses', { cookie: cookies.member });
    assert.ok(courseIds(courses.json.courses).includes(data.otherCourseId));

    const detail = await api(`/api/courses/${data.otherCourseId}`, { cookie: cookies.member });
    assert.equal(detail.status, 200, detail.text);
    const lesson = detail.json.lessons.find((entry) => entry.id === data.otherLessonId);
    assert.ok(lesson, 'other trainer lesson is listed');

    const enroll = await api(`/api/courses/${data.otherCourseId}/enroll`, {
      method: 'POST',
      cookie: cookies.member,
      body: {}
    });
    assert.equal(enroll.status, 200, enroll.text);

    const liveList = await api('/api/live-classes', { cookie: cookies.member });
    assert.ok(liveIds(liveList.json.classes).includes(data.otherLiveId));

    const liveDetail = await api(`/api/live-classes/${data.otherLiveId}`, { cookie: cookies.member });
    assert.equal(liveDetail.status, 200, liveDetail.text);

    const join = await api(`/api/live-classes/${data.otherLiveId}/join`, {
      method: 'POST',
      cookie: cookies.member,
      body: {}
    });
    assert.equal(join.status, 200, join.text);
    assert.ok(join.json.meetingUrl);

    const chat = await api(`/api/live-classes/${data.otherLiveId}/chat`, {
      method: 'POST',
      cookie: cookies.member,
      body: { body: 'Hello other trainer' }
    });
    assert.equal(chat.status, 201, chat.text);

    const question = await api(`/api/live-classes/${data.otherLiveId}/questions`, {
      method: 'POST',
      cookie: cookies.member,
      body: { question: 'Question for other trainer' }
    });
    assert.equal(question.status, 201, question.text);
  });

  await t.test('earned certificates remain accessible', async () => {
    const mine = await api('/api/certificates/mine', { cookie: cookies.member });
    assert.equal(mine.status, 200, mine.text);
    assert.ok(mine.json.certificates.some((entry) => entry.code === data.certificateCode));

    const certificate = await api(`/api/certificates/${data.certificateCode}`, { cookie: cookies.member });
    assert.equal(certificate.status, 200, certificate.text);
    assert.equal(certificate.json.certificate.code, data.certificateCode);

    const pdf = await fetch(`${baseUrl}/api/certificates/${data.certificateCode}/pdf`, {
      headers: { Cookie: cookies.member, Origin: baseUrl }
    });
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers.get('content-type') || '', /application\/pdf/i);
  });

  await t.test('payment and subscription state stays unchanged', async () => {
    const subscription = await api('/api/subscription', { cookie: cookies.paidMember });
    assert.equal(subscription.status, 200, subscription.text);
    assert.equal(subscription.json.subscription.plan, 'learner');
    assert.equal(subscription.json.subscription.status, 'active');
    assert.ok(subscription.json.payments.some((payment) => payment.id === data.paymentId && payment.status === 'paid'));
  });

  await t.test('unblocking restores trainer sign-in and content access', async () => {
    const unblock = await api(`/api/admin/users/${ids.blockedTrainer}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    assert.equal(unblock.status, 200, unblock.text);

    const trainerLogin = await login('blocked-trainer@lv2.test', PASSWORD);
    assert.equal(trainerLogin.status, 200, trainerLogin.text);
    cookies.blockedTrainer = trainerLogin.cookie;

    const list = await api('/api/courses', { cookie: cookies.member });
    const listed = courseIds(list.json.courses);
    assert.ok(listed.includes(data.freeCourseId), 'free course visible after unblock');
    assert.ok(listed.includes(data.paidCourseId), 'paid course visible after unblock');

    const detail = await api(`/api/courses/${data.freeCourseId}`, { cookie: cookies.member });
    assert.equal(detail.status, 200, detail.text);
    const lesson = detail.json.lessons.find((entry) => entry.id === data.textLessonId);
    assert.equal(lesson.content, 'Protected lesson body');

    const download = await fetch(baseUrl + data.materialPath, {
      headers: { Cookie: cookies.member, Origin: baseUrl }
    });
    assert.equal(download.status, 200, 'enrolled member regains material access');

    const newEnroll = await api(`/api/courses/${data.freeCourseId}/enroll`, {
      method: 'POST',
      cookie: cookies.newMember,
      body: {}
    });
    assert.equal(newEnroll.status, 200, newEnroll.text);

    const paidDetail = await api(`/api/courses/${data.paidCourseId}`, { cookie: cookies.paidMember });
    assert.equal(paidDetail.status, 200, paidDetail.text);

    const liveList = await api('/api/live-classes', { cookie: cookies.member });
    assert.ok(liveIds(liveList.json.classes).includes(data.blockedLiveId), 'live class visible after unblock');

    const liveDetail = await api(`/api/live-classes/${data.blockedLiveId}`, { cookie: cookies.member });
    assert.equal(liveDetail.status, 200, liveDetail.text);

    const join = await api(`/api/live-classes/${data.blockedLiveId}/join`, {
      method: 'POST',
      cookie: cookies.member,
      body: {}
    });
    assert.equal(join.status, 200, join.text);
    assert.ok(join.json.meetingUrl);

    const chat = await api(`/api/live-classes/${data.blockedLiveId}/chat`, {
      method: 'POST',
      cookie: cookies.member,
      body: { body: 'Hello after unblock' }
    });
    assert.equal(chat.status, 201, chat.text);

    const question = await api(`/api/live-classes/${data.blockedLiveId}/questions`, {
      method: 'POST',
      cookie: cookies.member,
      body: { question: 'Question after unblock?' }
    });
    assert.equal(question.status, 201, question.text);

    const certificate = await api(`/api/certificates/${data.certificateCode}`, { cookie: cookies.member });
    assert.equal(certificate.status, 200, certificate.text);
  });
});
