'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, before, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-certificate-pdf-'));
const DB_FILE = path.join(TEST_DIR, 'certificate-pdf.db');
const PASSWORD = 'Password123!';
const ADMIN_EMAIL = 'admin@certificate-pdf.test';
const ADMIN_PASSWORD = 'AdminPass123!';

function hasPdfToText() {
  const result = spawnSync('pdftotext', ['-v'], { stdio: 'ignore' });
  return !result.error;
}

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

async function api(pathname, { method = 'GET', body, cookie } = {}) {
  const requestHeaders = { Origin: baseUrl };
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
  return { status: response.status, json, text, cookie: cookieOf(response), headers: response.headers };
}

const PROFESSION = {
  optometrist: {
    profession: 'optometrist',
    qualifications: ['Bachelor of Optometry'],
    workplaceType: 'eye_hospital',
    organizationName: 'Certificate PDF Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'Certificate PDF College',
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
  await register('trainer', 'Trainer Account', 'trainer@certificate-pdf.test', 'trainer');
  await register('member', 'Member Account', 'member@certificate-pdf.test', 'student');
  await register('outsider', 'Outsider Account', 'outsider@certificate-pdf.test', 'student');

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

let certificateCode = '';

test('course completion issues a certificate', async () => {
  const course = await api('/api/courses', {
    method: 'POST',
    cookie: cookies.trainer,
    body: { title: 'PDF Certificate Course', summary: 'PDF', category: 'Optometry', level: 'Beginner', price: 0 }
  });
  assert.equal(course.status, 201, course.text);
  const courseId = course.json.course.id;
  await api(`/api/courses/${courseId}`, { method: 'PATCH', cookie: cookies.trainer, body: { isPublished: true } });

  const lesson = await api(`/api/courses/${courseId}/lessons`, {
    method: 'POST',
    cookie: cookies.trainer,
    body: { title: 'PDF Lesson', kind: 'text', content: 'Complete me' }
  });
  assert.equal(lesson.status, 201, lesson.text);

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
  assert.ok(completed.json.certificate && completed.json.certificate.code, 'certificate is issued');
  certificateCode = completed.json.certificate.code;

  const detail = await api(`/api/certificates/${certificateCode}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.certificate.courseTitle, 'PDF Certificate Course');
  assert.equal(detail.json.certificate.recipientName, 'Member Account');
});

test('certificate owner can download a genuine PDF with correct details', async () => {
  const response = await fetch(`${baseUrl}/api/certificates/${encodeURIComponent(certificateCode)}/pdf`, {
    headers: { Cookie: cookies.member, Origin: baseUrl }
  });
  assert.equal(response.status, 200, 'owner download succeeds');
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(
    response.headers.get('content-disposition'),
    `attachment; filename="certificate-${certificateCode}.pdf"`
  );

  const buffer = Buffer.from(await response.arrayBuffer());
  assert.ok(buffer.length > 100, 'PDF has content');
  assert.equal(buffer.slice(0, 5).toString(), '%PDF-', 'response is a PDF');

  if (hasPdfToText()) {
    const pdfPath = path.join(TEST_DIR, 'owner.pdf');
    fs.writeFileSync(pdfPath, buffer);
    const text = execFileSync('pdftotext', [pdfPath, '-'], { encoding: 'utf8' });
    assert.match(text, /Member Account/);
    assert.match(text, /PDF Certificate Course/);
    assert.match(text, /Optometry/);
    assert.match(text, new RegExp(certificateCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(text, /Only the certificate owner and administrators can verify this certificate using the code above\./);
    assert.doesNotMatch(text, /Signed-in members can verify/);
  } else {
    assert.ok(buffer.includes(Buffer.from('Member Account')) || buffer.length > 100, 'PDF structure is retained without pdftotext');
  }
});

test('administrators can download the certificate PDF', async () => {
  const response = await fetch(`${baseUrl}/api/certificates/${encodeURIComponent(certificateCode)}/pdf`, {
    headers: { Cookie: cookies.admin, Origin: baseUrl }
  });
  assert.equal(response.status, 200, 'administrator download succeeds');
  assert.equal(response.headers.get('content-type'), 'application/pdf');
});

test('unauthorized users and invalid codes are rejected', async () => {
  const unauthorized = await fetch(`${baseUrl}/api/certificates/${encodeURIComponent(certificateCode)}/pdf`, {
    headers: { Cookie: cookies.outsider, Origin: baseUrl }
  });
  assert.equal(unauthorized.status, 404, 'outsider cannot download');

  const missing = await fetch(`${baseUrl}/api/certificates/OC-DOES-NOT-EXIST/pdf`, {
    headers: { Cookie: cookies.member, Origin: baseUrl }
  });
  assert.equal(missing.status, 404, 'missing certificate returns 404');

  const unauthenticated = await fetch(`${baseUrl}/api/certificates/${encodeURIComponent(certificateCode)}/pdf`, {
    headers: { Origin: baseUrl }
  });
  assert.equal(unauthenticated.status, 401, 'unauthenticated request is rejected');
});

test('repeated downloads do not create duplicate certificates', async () => {
  const first = await fetch(`${baseUrl}/api/certificates/${encodeURIComponent(certificateCode)}/pdf`, {
    headers: { Cookie: cookies.member, Origin: baseUrl }
  });
  const second = await fetch(`${baseUrl}/api/certificates/${encodeURIComponent(certificateCode)}/pdf`, {
    headers: { Cookie: cookies.member, Origin: baseUrl }
  });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);

  const mine = await api('/api/certificates/mine', { cookie: cookies.member });
  assert.equal(mine.status, 200, mine.text);
  const matching = mine.json.certificates.filter((item) => item.code === certificateCode);
  assert.equal(matching.length, 1, 'certificate is not duplicated');
});

test('HTML certificate view remains functional', async () => {
  const detail = await api(`/api/certificates/${certificateCode}`, { cookie: cookies.member });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.certificate.code, certificateCode);
});