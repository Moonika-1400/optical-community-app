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
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-resume-'));
const DB_FILE = path.join(TEST_DIR, 'resume.db');

const ADMIN_EMAIL = 'admin@resume.test';
const ADMIN_PASSWORD = 'AdminPass123!';
const PASSWORD = 'Password123!';

let port;
let baseUrl;
let child;
let serverOutput = '';
const ids = {};
const cookies = {};

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function getFreePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return address.port;
}

async function startServer() {
  port = await getFreePort();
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
      UPLOAD_DIR: path.join(TEST_DIR, 'uploads'),
      DB_FILE,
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
  let lastError;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited during startup.\n${serverOutput}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch (error) { lastError = error; }
    await sleep(100);
  }
  throw new Error(`Server did not become ready: ${lastError?.message || 'timeout'}\n${serverOutput}`);
}

async function stopServer() {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    for (let attempt = 0; attempt < 50 && child.exitCode === null; attempt += 1) await sleep(100);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
}

async function api(pathname, { method = 'GET', body, cookie, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';
  if (cookie) requestHeaders.Cookie = cookie;
  const response = await fetch(baseUrl + pathname, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual'
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  let nextCookie = cookie || '';
  const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  for (const value of setCookies) if (value.startsWith('oc_session=')) nextCookie = value.split(';')[0];
  return { status: response.status, json, text, cookie: nextCookie, location: response.headers.get('location'), headers: response.headers };
}

const ROLE_PROFESSION = {
  student: 'student',
  company: 'wholesaler_distributor',
  professional: 'other'
};
function professionPayload(role) {
  const profession = ROLE_PROFESSION[role];
  if (!profession) return {};
  if (profession === 'student') {
    return { profession, qualifications: ['Student'], workplaceType: 'student', studyCollege: 'Test College', studyState: 'Maharashtra', studyCity: 'Pune', workState: 'Maharashtra', workCity: 'Pune' };
  }
  if (profession === 'wholesaler_distributor') {
    return { profession, qualifications: ['Optical Frame Wholesaler'], workplaceType: 'wholesale_distribution', organizationName: 'Test Distributor', workState: 'Maharashtra', workCity: 'Pune' };
  }
  if (profession === 'other') {
    return { profession, professionOther: 'Test profession', workplaceType: 'not_working' };
  }
  return { profession };
}
async function register(name, email, role) {
  const response = await api('/api/register', { method: 'POST', body: { name, email, role, password: PASSWORD, confirmPassword: PASSWORD, ...professionPayload(role) } });
  assert.equal(response.status, 201, `register ${role}: ${response.status} ${response.text}`);
  ids[role] = response.json.user.id;
  return response.json.user;
}

async function login(email, password = PASSWORD) {
  const response = await api('/api/login', { method: 'POST', body: { email, password } });
  assert.equal(response.status, 200, `login ${email}: ${response.status} ${response.text}`);
  return response.cookie;
}

function jobBody(overrides = {}) {
  return {
    title: 'Community Optometrist',
    companyName: 'Feature Optics Group',
    description: 'Deliver comprehensive eye care and contact lens fittings to the local community.',
    category: 'Optometry',
    location: 'Nairobi, Kenya',
    employmentType: 'Full-time',
    contactEmail: 'jobs@features-optics.test',
    ...overrides
  };
}

async function approveJobPermission(role) {
  await api('/api/jobs/permission/request', { method: 'POST', cookie: cookies[role] });
  await api(`/api/admin/job-permissions/${ids[role]}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'approve', jobLimit: null } });
}

async function createActiveJob(ownerCookie, title, overrides = {}) {
  const created = await api('/api/jobs', { method: 'POST', cookie: ownerCookie, body: jobBody({ title, ...overrides }) });
  assert.equal(created.status, 201, created.text);
  const id = created.json.job.id;
  const approved = await api(`/api/admin/jobs/${id}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'approve' } });
  assert.equal(approved.status, 200, approved.text);
  return id;
}

function resumeFileCount() {
  const dir = path.join(TEST_DIR, 'uploads', 'resumes');
  try { return fs.readdirSync(dir).length; } catch { return 0; }
}

function dataUrl(mime, buffer) {
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

function makeCrc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let k = 0; k < 8; k += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuffer = Buffer.from(entry.name, 'utf8');
    const dataBuffer = Buffer.from(entry.data, 'utf8');
    const crc = makeCrc32(dataBuffer);
    const localHeader = Buffer.alloc(30 + nameBuffer.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuffer.length, 18);
    localHeader.writeUInt32LE(dataBuffer.length, 22);
    localHeader.writeUInt16LE(nameBuffer.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuffer.copy(localHeader, 30);
    localParts.push(localHeader, dataBuffer);

    const centralHeader = Buffer.alloc(46 + nameBuffer.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuffer.length, 20);
    centralHeader.writeUInt32LE(dataBuffer.length, 24);
    centralHeader.writeUInt16LE(nameBuffer.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuffer.copy(centralHeader, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + dataBuffer.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const localData = Buffer.concat(localParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(localData.length, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([localData, centralDirectory, eocd]);
}

before(startServer);
after(stopServer);

test('Phase 5 secure resume upload', async (t) => {
  await t.test('setup users and permissions', async () => {
    await register('Cora Company', 'company@resume.test', 'company');
    await register('Oscar Optician', 'optician@resume.test', 'optician');
    await register('Sam Student', 'student@resume.test', 'student');
    await register('Tara Trainer', 'trainer@resume.test', 'trainer');
    cookies.admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
    cookies.company = await login('company@resume.test');
    cookies.optician = await login('optician@resume.test');
    cookies.student = await login('student@resume.test');
    cookies.trainer = await login('trainer@resume.test');
    await approveJobPermission('company');
    await approveJobPermission('trainer');
  });

  await t.test('valid PDF upload is stored and returned safely', async () => {
    const jobId = await createActiveJob(cookies.company, 'Resume PDF Job');
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
    const applied = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { note: 'With resume.', answers: [], resume: { name: 'my resume.PDF', data: dataUrl('application/pdf', pdf) } }
    });
    assert.equal(applied.status, 201, applied.text);

    const mine = await api('/api/applications/mine', { cookie: cookies.optician });
    const app = mine.json.applications.find((item) => item.jobId === jobId);
    assert.ok(app, 'application not found');
    assert.ok(app.resume, 'resume metadata missing');
    assert.equal(app.resume.name, 'my resume.pdf');
    assert.match(app.resume.url, new RegExp(`/api/applications/${app.id}/resume`));
    assert.equal(app.resume.size, pdf.length);
    assert.ok(!JSON.stringify(mine.json).includes('resumes/'), 'storage key leaked');

    const download = await fetch(baseUrl + app.resume.url, { headers: { Cookie: cookies.optician } });
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-type'), 'application/pdf');
    assert.match(download.headers.get('content-disposition') || '', /attachment/i);
    const body = Buffer.from(await download.arrayBuffer());
    assert.equal(body.length, pdf.length);
    assert.equal(body.toString('ascii', 0, 5), '%PDF-');

    const ownerDownload = await fetch(baseUrl + app.resume.url, { headers: { Cookie: cookies.company } });
    assert.equal(ownerDownload.status, 200);

    const adminDownload = await fetch(baseUrl + app.resume.url, { headers: { Cookie: cookies.admin } });
    assert.equal(adminDownload.status, 200);

    const otherRecruiter = await fetch(baseUrl + app.resume.url, { headers: { Cookie: cookies.trainer } });
    assert.equal(otherRecruiter.status, 404);

    const ordinaryMember = await fetch(baseUrl + app.resume.url, { headers: { Cookie: cookies.student } });
    assert.equal(ordinaryMember.status, 404);

    const anonymous = await fetch(baseUrl + app.resume.url);
    assert.equal(anonymous.status, 401);
  });

  await t.test('invalid extension, MIME type and signature are rejected', async () => {
    const jobId = await createActiveJob(cookies.company, 'Resume Validation Job');
    const beforeCount = resumeFileCount();

    const badMime = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { answers: [], resume: { name: 'resume.pdf', data: dataUrl('text/plain', Buffer.from('%PDF-1.4')) } }
    });
    assert.equal(badMime.status, 400, badMime.text);

    const badSignature = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { answers: [], resume: { name: 'resume.pdf', data: dataUrl('application/pdf', Buffer.from('not a pdf')) } }
    });
    assert.equal(badSignature.status, 400, badSignature.text);

    const badImageMime = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { answers: [], resume: { name: 'resume.png', data: dataUrl('image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47])) } }
    });
    assert.equal(badImageMime.status, 400, badImageMime.text);

    assert.equal(resumeFileCount(), beforeCount, 'rejected uploads left files behind');
  });

  await t.test('oversized file is rejected', async () => {
    const jobId = await createActiveJob(cookies.company, 'Resume Oversize Job');
    const beforeCount = resumeFileCount();
    const oversizedBuffer = Buffer.alloc(5 * 1024 * 1024 + 1, 0x20);
    const response = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { answers: [], resume: { name: 'big.pdf', data: dataUrl('application/pdf', oversizedBuffer) } }
    });
    assert.equal(response.status, 413, response.text);
    assert.equal(resumeFileCount(), beforeCount, 'oversized upload left a file behind');
  });

  await t.test('valid DOC upload is supported', async () => {
    const jobId = await createActiveJob(cookies.company, 'Resume DOC Job');
    const doc = Buffer.alloc(512);
    const signature = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    signature.copy(doc, 0);
    const applied = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { answers: [], resume: { name: 'legacy.doc', data: dataUrl('application/msword', doc) } }
    });
    assert.equal(applied.status, 201, applied.text);
    const mine = await api('/api/applications/mine', { cookie: cookies.student });
    const app = mine.json.applications.find((item) => item.jobId === jobId);
    assert.ok(app && app.resume);
    assert.equal(app.resume.name, 'legacy.doc');
    const download = await fetch(baseUrl + app.resume.url, { headers: { Cookie: cookies.student } });
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-type'), 'application/msword');
  });

  await t.test('valid DOCX upload is supported', async () => {
    const jobId = await createActiveJob(cookies.company, 'Resume DOCX Job');
    const zip = makeZip([
      { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>' },
      { name: 'word/document.xml', data: '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>' }
    ]);
    const applied = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { answers: [], resume: { name: 'modern.docx', data: dataUrl('application/vnd.openxmlformats-officedocument.wordprocessingml.document', zip) } }
    });
    assert.equal(applied.status, 201, applied.text);
    const mine = await api('/api/applications/mine', { cookie: cookies.student });
    const app = mine.json.applications.find((item) => item.jobId === jobId);
    assert.ok(app && app.resume);
    assert.equal(app.resume.name, 'modern.docx');
    const download = await fetch(baseUrl + app.resume.url, { headers: { Cookie: cookies.student } });
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  });

  await t.test('DOCX with a missing Word part is rejected', async () => {
    const jobId = await createActiveJob(cookies.company, 'Resume Bad DOCX Job');
    const beforeCount = resumeFileCount();
    const zip = makeZip([{ name: 'readme.txt', data: 'not a word file' }]);
    const response = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { answers: [], resume: { name: 'fake.docx', data: dataUrl('application/vnd.openxmlformats-officedocument.wordprocessingml.document', zip) } }
    });
    assert.equal(response.status, 400, response.text);
    assert.equal(resumeFileCount(), beforeCount);
  });

  await t.test('failed submissions do not leave orphaned files', async () => {
    const jobId = await createActiveJob(cookies.company, 'Resume Orphan Job');
    const beforeCount = resumeFileCount();
    // Valid file, but a duplicate application is rejected and must not store it.
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const first = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { answers: [], resume: { name: 'first.pdf', data: dataUrl('application/pdf', pdf) } }
    });
    assert.equal(first.status, 201, first.text);
    const duplicate = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { answers: [], resume: { name: 'second.pdf', data: dataUrl('application/pdf', pdf) } }
    });
    assert.equal(duplicate.status, 409, duplicate.text);
    assert.equal(resumeFileCount(), beforeCount + 1, 'duplicate left an extra file');
  });

  await t.test('application without a resume stays functional', async () => {
    const jobId = await createActiveJob(cookies.company, 'Resume None Job');
    const applied = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { note: 'No resume here.' }
    });
    assert.equal(applied.status, 201, applied.text);
    const mine = await api('/api/applications/mine', { cookie: cookies.student });
    const app = mine.json.applications.find((item) => item.jobId === jobId);
    assert.ok(app);
    assert.equal(app.resume, null);
    const download = await fetch(baseUrl + `/api/applications/${app.id}/resume`, { headers: { Cookie: cookies.student } });
    assert.equal(download.status, 404);
  });

  await t.test('eligibility and duplicate protections stay intact', async () => {
    const jobId = await createActiveJob(cookies.company, 'Resume Restricted Job', { eligibleCategories: ['student'] });
    const beforeCount = resumeFileCount();
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const denied = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { answers: [], resume: { name: 'blocked.pdf', data: dataUrl('application/pdf', pdf) } }
    });
    assert.equal(denied.status, 403, denied.text);
    assert.equal(resumeFileCount(), beforeCount, 'denied application left a file');
  });

  await t.test('resume name is sanitized and does not allow traversal', async () => {
    const jobId = await createActiveJob(cookies.company, 'Resume Name Job');
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const applied = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.trainer,
      body: { answers: [], resume: { name: '../../etc/passwd.pdf', data: dataUrl('application/pdf', pdf) } }
    });
    assert.equal(applied.status, 201, applied.text);
    const mine = await api('/api/applications/mine', { cookie: cookies.trainer });
    const app = mine.json.applications.find((item) => item.jobId === jobId);
    assert.ok(app && app.resume);
    assert.ok(!app.resume.name.includes('..'), app.resume.name);
    assert.ok(!app.resume.name.includes('/'), app.resume.name);
  });
});
