'use strict';

/* Integration coverage for the social, recruitment and admin features added on
   top of the original authentication foundation. It boots a real server on an
   ephemeral port against a throwaway SQLite database, so it never touches the
   developer's optical.db. */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, before, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-features-'));
const DB_FILE = path.join(TEST_DIR, 'features.db');

const ADMIN_EMAIL = 'admin@features.test';
const ADMIN_PASSWORD = 'AdminPass123!';
const PASSWORD = 'Password123!';

const NEW_ROLES = [
  'student',
  'optometrist',
  'optician',
  'optical_technician',
  'shop_owner',
  'company',
  'trainer',
  'recruiter'
];

const EMAILS = {
  student: 'student@features.test',
  optometrist: 'optometrist@features.test',
  optician: 'optician@features.test',
  optical_technician: 'technician@features.test',
  shop_owner: 'owner@features.test',
  company: 'company@features.test',
  trainer: 'trainer@features.test',
  recruiter: 'recruiter@features.test'
};

let port;
let baseUrl;
let child;
let serverOutput = '';
const ids = {};
const cookies = {};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getFreePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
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
      // Tests always run against a throwaway SQLite file, even when the
      // developer shell has a Supabase URL configured.
      DATABASE_URL: '',
      SUPABASE_DB_URL: '',
      DATABASE_MIGRATION_URL: '',
      // Never write test uploads to a real Supabase bucket.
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

  child.stdout.on('data', (chunk) => {
    serverOutput += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    serverOutput += chunk.toString();
  });

  let lastError;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited during startup.\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch (error) {
      lastError = error;
    }
    await sleep(100);
  }
  throw new Error(`Server did not become ready: ${lastError?.message || 'timeout'}\n${serverOutput}`);
}

async function stopServer() {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    for (let attempt = 0; attempt < 50 && child.exitCode === null; attempt += 1) {
      await sleep(100);
    }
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
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON response, keep text */
  }
  let nextCookie = cookie || '';
  const setCookies =
    typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  for (const value of setCookies) {
    if (value.startsWith('oc_session=')) nextCookie = value.split(';')[0];
  }
  return {
    status: response.status,
    json,
    text,
    cookie: nextCookie,
    location: response.headers.get('location')
  };
}

async function register(name, email, role) {
  const response = await api('/api/register', {
    method: 'POST',
    body: { name, email, role, password: PASSWORD, confirmPassword: PASSWORD }
  });
  assert.equal(response.status, 201, `register ${role}: ${response.status} ${response.text}`);
  ids[role] = response.json.user.id;
  return response.json.user;
}

async function login(email, password = PASSWORD) {
  const response = await api('/api/login', {
    method: 'POST',
    body: { email, password }
  });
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

before(startServer);
after(stopServer);

test('Social, RBAC, job-limit and admin integration', async (t) => {
  await t.test('health endpoint responds', async () => {
    const response = await api('/api/health');
    assert.equal(response.status, 200);
    assert.equal(response.json.ok, true);
  });

  await t.test('all eight roles register and invalid/duplicate roles are rejected', async () => {
    const names = {
      student: 'Sam Student',
      optometrist: 'Olivia Optometrist',
      optician: 'Oscar Optician',
      optical_technician: 'Tina Technician',
      shop_owner: 'Owen Owner',
      company: 'Cora Company',
      trainer: 'Tara Trainer',
      recruiter: 'Rita Recruiter'
    };
    for (const role of NEW_ROLES) {
      await register(names[role], EMAILS[role], role);
    }

    const invalid = await api('/api/register', {
      method: 'POST',
      body: {
        name: 'Wanda Wizard',
        email: 'wizard@features.test',
        role: 'wizard',
        password: PASSWORD,
        confirmPassword: PASSWORD
      }
    });
    assert.equal(invalid.status, 400);
    assert.ok(invalid.json.fields && invalid.json.fields.role);

    const duplicate = await api('/api/register', {
      method: 'POST',
      body: {
        name: 'Sam Student Again',
        email: EMAILS.student.toUpperCase(),
        role: 'student',
        password: PASSWORD,
        confirmPassword: PASSWORD
      }
    });
    assert.equal(duplicate.status, 409);
  });

  await t.test('sessions and admin access are enforced server-side', async () => {
    cookies.admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
    cookies.student = await login(EMAILS.student);
    cookies.optician = await login(EMAILS.optician);
    cookies.company = await login(EMAILS.company);

    const me = await api('/api/me', { cookie: cookies.admin });
    assert.equal(me.status, 200);
    assert.equal(me.json.user.isAdmin, true);

    const anonymousPage = await api('/admin');
    assert.equal(anonymousPage.status, 302);
    assert.match(anonymousPage.location || '', /^\/login/);

    const studentPage = await api('/admin', { cookie: cookies.student });
    assert.equal(studentPage.status, 302);
    assert.equal(studentPage.location, '/home');

    const studentApi = await api('/api/admin/stats', { cookie: cookies.student });
    assert.equal(studentApi.status, 403);

    const adminPage = await api('/admin', { cookie: cookies.admin });
    assert.equal(adminPage.status, 200);
    assert.match(adminPage.text, /appView/);

    const stats = await api('/api/admin/stats', { cookie: cookies.admin });
    assert.equal(stats.status, 200);
    assert.ok(stats.json.stats.users >= NEW_ROLES.length);
    assert.ok(Array.isArray(stats.json.roles));
    assert.equal(typeof stats.json.stats.companies, 'number');
    assert.equal(typeof stats.json.stats.recruiters, 'number');
    assert.equal(typeof stats.json.stats.trainingInstitutes, 'number');
    assert.equal(typeof stats.json.stats.pendingApprovals, 'number');

    const organizations = await api('/api/admin/organizations', { cookie: cookies.admin });
    assert.equal(organizations.status, 200);
    assert.ok(Array.isArray(organizations.json.organizations));
    assert.ok(organizations.json.organizations.some((org) => org.role === 'company'));
    const studentOrganizations = await api('/api/admin/organizations', {
      cookie: cookies.student
    });
    assert.equal(studentOrganizations.status, 403);
  });

  await t.test('professional profile can be edited from settings', async () => {
    const saved = await api('/api/profile', {
      method: 'PATCH',
      cookie: cookies.student,
      body: {
        profession: 'optometrist',
        qualifications: ['Bachelor of Optometry'],
        workplaceType: 'eye_hospital',
        organizationName: 'Feature Eye Hospital',
        workState: 'Maharashtra',
        workDistrict: 'Pune',
        workCity: 'Pune',
        state: 'Maharashtra',
        district: 'Pune',
        city: 'Pune',
        experienceLevel: '1–2 years',
        about: 'Community optometry and contact lens fitting.'
      }
    });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.json.user.professional.profession, 'optometrist');
    assert.deepEqual(saved.json.user.professional.qualifications, ['Bachelor of Optometry']);
    assert.equal(saved.json.user.professional.organizationName, 'Feature Eye Hospital');
    assert.equal(saved.json.user.professional.workCity, 'Pune');
    assert.equal(saved.json.user.professional.about, 'Community optometry and contact lens fitting.');
    assert.equal(saved.json.user.profileCompleted, true);
    assert.doesNotMatch(saved.text, /enc:v1:/);

    const invalid = await api('/api/profile', {
      method: 'PATCH',
      cookie: cookies.student,
      body: {
        profession: 'optometrist',
        qualifications: ['Made-up qualification'],
        workplaceType: 'eye_hospital',
        organizationName: 'Feature Eye Hospital',
        workState: 'Maharashtra',
        workCity: 'Pune'
      }
    });
    assert.equal(invalid.status, 400);
    assert.ok(invalid.json.fields && invalid.json.fields.qualifications);
  });

  await t.test('posts support create, edit, likes, comments, replies and delete', async () => {
    const created = await api('/api/posts', {
      method: 'POST',
      cookie: cookies.student,
      body: { content: 'First cohort of optical students starting clinical rotations today.' }
    });
    assert.equal(created.status, 201);
    const postId = created.json.post.id;

    const feed = await api('/api/posts?limit=20', { cookie: cookies.optician });
    assert.ok(feed.json.posts.some((post) => post.id === postId));

    const edited = await api(`/api/posts/${postId}`, {
      method: 'PATCH',
      cookie: cookies.student,
      body: { content: 'Updated: the optical student cohort starts clinical rotations today.' }
    });
    assert.equal(edited.status, 200);
    assert.match(edited.json.post.content, /Updated/);

    const forbiddenEdit = await api(`/api/posts/${postId}`, {
      method: 'PATCH',
      cookie: cookies.optician,
      body: { content: 'Hijacked post' }
    });
    assert.equal(forbiddenEdit.status, 403);

    const like = await api(`/api/posts/${postId}/like`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(like.status, 200);
    assert.equal(like.json.liked, true);
    assert.equal(like.json.likeCount, 1);

    const unlike = await api(`/api/posts/${postId}/like`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(unlike.status, 200);
    assert.equal(unlike.json.liked, false);

    const comment = await api(`/api/posts/${postId}/comments`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { content: 'Great milestone for the community.' }
    });
    assert.equal(comment.status, 201);
    const commentId = comment.json.comment.id;

    const reply = await api(`/api/posts/${postId}/comments`, {
      method: 'POST',
      cookie: cookies.student,
      body: { content: 'Thank you, we are excited.', parentId: commentId }
    });
    assert.equal(reply.status, 201);
    assert.equal(reply.json.comment.parentId, commentId);

    const comments = await api(`/api/posts/${postId}/comments`, { cookie: cookies.student });
    assert.equal(comments.status, 200);
    assert.ok(comments.json.comments.length >= 2);

    const share = await api(`/api/posts/${postId}/share`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(share.status, 200);
    assert.equal(share.json.shareCount, 1);

    const empty = await api('/api/posts', {
      method: 'POST',
      cookie: cookies.student,
      body: { content: '   ' }
    });
    assert.equal(empty.status, 400);

    const oversized = await api('/api/posts', {
      method: 'POST',
      cookie: cookies.student,
      body: { content: 'x'.repeat(3001) }
    });
    assert.equal(oversized.status, 400);
    assert.ok(oversized.json.fields && oversized.json.fields.content);

    const removed = await api(`/api/posts/${postId}`, {
      method: 'DELETE',
      cookie: cookies.student
    });
    assert.equal(removed.status, 200);

    const gone = await api(`/api/posts/${postId}`, { cookie: cookies.student });
    assert.equal(gone.status, 404);
  });

  await t.test('notifications persist for likes, comments and connections', async () => {
    const created = await api('/api/posts', {
      method: 'POST',
      cookie: cookies.student,
      body: { content: 'Sharing a new low-vision screening protocol for community clinics.' }
    });
    assert.equal(created.status, 201);
    const postId = created.json.post.id;

    await api(`/api/posts/${postId}/like`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    await api(`/api/posts/${postId}/comments`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { content: 'This is very useful, thanks for sharing.' }
    });

    const list = await api('/api/notifications', { cookie: cookies.student });
    assert.equal(list.status, 200);
    const types = list.json.notifications.map((item) => item.type);
    assert.ok(types.includes('like'));
    assert.ok(types.includes('comment'));

    const unread = await api('/api/notifications/unread-count', { cookie: cookies.student });
    assert.ok(unread.json.count >= 2);

    await api('/api/notifications/read-all', {
      method: 'POST',
      cookie: cookies.student,
      body: {}
    });
    const afterRead = await api('/api/notifications/unread-count', { cookie: cookies.student });
    assert.equal(afterRead.json.count, 0);

    const request = await api(`/api/connections/${ids.optician}/request`, {
      method: 'POST',
      cookie: cookies.student,
      body: {}
    });
    assert.equal(request.status, 201);
    assert.equal(request.json.status, 'pending_out');

    const accept = await api(`/api/connections/${ids.student}/respond`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { action: 'accept' }
    });
    assert.equal(accept.status, 200);
    assert.equal(accept.json.status, 'connected');

    const network = await api('/api/network', { cookie: cookies.student });
    assert.equal(network.status, 200);
    const connection = network.json.people.find((person) => person.id === ids.optician);
    assert.equal(connection.connectionStatus, 'connected');
    assert.ok(network.json.counts.connections >= 1);

    const acceptedNotice = await api('/api/notifications', { cookie: cookies.student });
    assert.ok(acceptedNotice.json.notifications.some((item) => item.type === 'connection_accepted'));
  });

  await t.test('job publishing is role-gated, open to eligible roles and limit-enforced', async () => {
    const studentAttempt = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.student,
      body: jobBody()
    });
    assert.equal(studentAttempt.status, 403);

    // An eligible role still needs administrator approval before publishing.
    const unapproved = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Locum Optometrist' })
    });
    assert.equal(unapproved.status, 403);
    assert.match(unapproved.json.error, /approved by an administrator/i);

    const request = await api('/api/jobs/permission/request', {
      method: 'POST',
      cookie: cookies.company,
      body: { note: 'We are an optical recruitment partner.' }
    });
    assert.equal(request.status, 201);
    assert.equal(request.json.status, 'pending');

    // Pending approval does not grant publishing access.
    const pendingPost = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Optical Assistant' })
    });
    assert.equal(pendingPost.status, 403);
    assert.match(pendingPost.json.error, /approved by an administrator/i);

    const approve = await api(`/api/admin/job-permissions/${ids.company}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve', jobLimit: 1 }
    });
    assert.equal(approve.status, 200);
    assert.equal(approve.json.status, 'approved');
    assert.equal(approve.json.permission.jobLimit, 1);

    const firstJob = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Community Optometrist' })
    });
    assert.equal(firstJob.status, 201);
    assert.equal(firstJob.json.job.isVerified, true);
    assert.equal(firstJob.json.job.status, 'pending');
    const firstJobId = firstJob.json.job.id;

    // The publisher cannot bypass administrator review.
    const selfActivate = await api(`/api/jobs/${firstJobId}`, {
      method: 'PATCH',
      cookie: cookies.company,
      body: { status: 'active' }
    });
    assert.equal(selfActivate.status, 403);

    const approveFirst = await api(`/api/admin/jobs/${firstJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    assert.equal(approveFirst.status, 200);
    assert.equal(approveFirst.json.job.status, 'active');

    const limited = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Optical Lab Technician' })
    });
    assert.equal(limited.status, 403);
    assert.match(limited.json.error, /limit/i);

    const unlimited = await api(`/api/admin/job-permissions/${ids.company}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve', jobLimit: null }
    });
    assert.equal(unlimited.status, 200);
    assert.equal(unlimited.json.permission.jobLimit, null);

    const secondJob = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Optical Lab Technician' })
    });
    assert.equal(secondJob.status, 201);
    assert.equal(secondJob.json.job.status, 'pending');
    const secondJobId = secondJob.json.job.id;

    const approveSecond = await api(`/api/admin/jobs/${secondJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    assert.equal(approveSecond.status, 200);
    assert.equal(approveSecond.json.job.status, 'active');

    const publicList = await api('/api/jobs', { cookie: cookies.student });
    assert.equal(publicList.status, 200);
    assert.ok(publicList.json.jobs.some((job) => job.id === firstJobId));
    assert.ok(publicList.json.jobs.some((job) => job.id === secondJobId));

    const detail = await api(`/api/jobs/${firstJobId}`, { cookie: cookies.student });
    assert.equal(detail.status, 200);
    assert.equal(detail.json.job.title, 'Community Optometrist');

    const foreignDelete = await api(`/api/jobs/${firstJobId}`, {
      method: 'DELETE',
      cookie: cookies.student
    });
    assert.equal(foreignDelete.status, 403);

    const removed = await api(`/api/admin/jobs/${firstJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'remove' }
    });
    assert.equal(removed.status, 200);

    const afterRemoval = await api('/api/jobs', { cookie: cookies.student });
    assert.ok(!afterRemoval.json.jobs.some((job) => job.id === firstJobId));

    const hidden = await api(`/api/jobs/${firstJobId}`, { cookie: cookies.optician });
    assert.equal(hidden.status, 404);

    const adminView = await api(`/api/jobs/${firstJobId}`, { cookie: cookies.admin });
    assert.equal(adminView.status, 200);
  });

  await t.test('admin moderation blocks access and writes an audit trail', async () => {
    // The seeded admin's id is resolved from /api/me rather than assumed.
    const me = await api('/api/me', { cookie: cookies.admin });
    const adminId = me.json.user.id;
    const selfGuard = await api(`/api/admin/users/${adminId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block' }
    });
    assert.equal(selfGuard.status, 400);

    const block = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Automated test block' }
    });
    assert.equal(block.status, 200);
    assert.equal(block.json.user.isBlocked, true);

    const blockedLogin = await api('/api/login', {
      method: 'POST',
      body: { email: EMAILS.recruiter, password: PASSWORD }
    });
    assert.equal(blockedLogin.status, 403);

    const unblock = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    assert.equal(unblock.status, 200);
    assert.equal(unblock.json.user.isBlocked, false);

    const actions = await api('/api/admin/actions', { cookie: cookies.admin });
    assert.equal(actions.status, 200);
    assert.ok(actions.json.actions.length >= 1);
  });

  await t.test('admin organization review and static panel are admin-only', async () => {
    const forbidden = await api('/api/admin/organizations', { cookie: cookies.student });
    assert.equal(forbidden.status, 403);

    const organizations = await api('/api/admin/organizations', { cookie: cookies.admin });
    assert.equal(organizations.status, 200);
    const company = organizations.json.organizations.find((item) => item.id === ids.company);
    assert.ok(company);
    assert.equal(company.role, 'company');
    assert.equal(company.permissionStatus, 'approved');
    assert.ok(company.totalJobs >= 2);

    const filtered = await api('/api/admin/organizations?role=trainer', {
      cookie: cookies.admin
    });
    assert.equal(filtered.status, 200);
    assert.ok(filtered.json.organizations.every((item) => item.role === 'trainer'));

    // The standalone design panel must never be reachable by the public or by
    // normal members, and the real /admin app stays protected.
    const anonymousPanel = await api('/admin-panel/');
    assert.equal(anonymousPanel.status, 302);
    const memberPanel = await api('/admin-panel/', { cookie: cookies.student });
    assert.equal(memberPanel.status, 302);
    const adminPanel = await api('/admin-panel/', { cookie: cookies.admin });
    assert.equal(adminPanel.status, 200);
  });

  await t.test('admin can change login credentials securely', async () => {
    const wrongPassword = await api('/api/admin/credentials', {
      method: 'POST',
      cookie: cookies.admin,
      body: { currentPassword: 'not-the-password', email: ADMIN_EMAIL }
    });
    assert.equal(wrongPassword.status, 400);

    const duplicateEmail = await api('/api/admin/credentials', {
      method: 'POST',
      cookie: cookies.admin,
      body: { currentPassword: ADMIN_PASSWORD, email: EMAILS.student }
    });
    assert.equal(duplicateEmail.status, 409);

    const newEmail = 'admin2@features.test';
    const newPassword = 'NewAdminPass123!';
    const changed = await api('/api/admin/credentials', {
      method: 'POST',
      cookie: cookies.admin,
      body: {
        currentPassword: ADMIN_PASSWORD,
        email: newEmail,
        newPassword,
        confirmPassword: newPassword
      }
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.json.user.email, newEmail);
    assert.equal(changed.json.user.isAdmin, true);

    const oldLogin = await api('/api/login', {
      method: 'POST',
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await api('/api/login', {
      method: 'POST',
      body: { email: newEmail, password: newPassword }
    });
    assert.equal(newLogin.status, 200);
    assert.equal(newLogin.json.user.isAdmin, true);
  });

  await t.test('origin checks accept the deployed host and reject foreign origins', async () => {
    const body = { email: 'nobody@features.test', password: 'wrong-password' };
    // Same-origin requests pass through to authentication.
    const sameOrigin = await api('/api/login', {
      method: 'POST',
      headers: { Origin: baseUrl },
      body
    });
    assert.equal(sameOrigin.status, 401);

    // A foreign Origin is rejected.
    const blocked = await api('/api/login', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body
    });
    assert.equal(blocked.status, 403);
    assert.match(blocked.json.error, /origin is not allowed/i);

    // X-Forwarded-Host is client-controllable and must never widen the
    // allowlist, even when it matches a spoofed Origin.
    const spoofed = await api('/api/login', {
      method: 'POST',
      headers: {
        Origin: 'https://evil-forwarded.example',
        'X-Forwarded-Host': 'evil-forwarded.example',
        'X-Forwarded-Proto': 'https'
      },
      body
    });
    assert.equal(spoofed.status, 403);
    assert.match(spoofed.json.error, /origin is not allowed/i);
  });

  await t.test('search input is parameterized against SQL injection', async () => {
    const payload = "%' OR 1=1 --";
    const jobs = await api(`/api/jobs?search=${encodeURIComponent(payload)}`, {
      cookie: cookies.student
    });
    assert.equal(jobs.status, 200);
    assert.equal(jobs.json.jobs.length, 0);

    const network = await api(`/api/network?search=${encodeURIComponent(payload)}`, {
      cookie: cookies.student
    });
    assert.equal(network.status, 200);
    assert.equal(network.json.people.length, 0);
  });

  await t.test('authenticated page shell is served and protected', async () => {
    const pages = [
      '/home',
      '/network',
      '/jobs',
      '/create',
      '/notifications',
      '/profile',
      '/organization',
      '/settings'
    ];
    for (const page of pages) {
      const response = await api(page, { cookie: cookies.student });
      assert.equal(response.status, 200, `${page} should load`);
      assert.match(response.text, /appView/);
    }

    const dashboard = await api('/dashboard', { cookie: cookies.student });
    assert.equal(dashboard.status, 200);
    assert.match(dashboard.text, /dash-card-profile/);
    assert.doesNotMatch(dashboard.text, /appView/);

    const anonymous = await api('/home');
    assert.equal(anonymous.status, 302);
    assert.match(anonymous.location || '', /^\/login/);

    const asset = await api('/js/app-core.js');
    assert.equal(asset.status, 200);
    assert.match(asset.text, /OCApp/);
  });
});
