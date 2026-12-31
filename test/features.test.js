'use strict';

/* Integration coverage for the social, recruitment and admin features added on
   top of the original authentication foundation. It boots a real server on an
   ephemeral port against a throwaway SQLite database, so it never touches the
   developer's optical.db. */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const vm = require('node:vm');
const os = require('node:os');
const path = require('node:path');
const { test, before, after } = require('node:test');
const Database = require('better-sqlite3');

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

const ROLE_PROFESSION = {
  student: 'student',
  optometrist: 'optometrist',
  optical_technician: 'vision_technician',
  shop_owner: 'optical_store_owner',
  company: 'wholesaler_distributor',
  professional: 'other'
};

function professionPayload(role) {
  const profession = ROLE_PROFESSION[role];
  if (!profession) return {};
  const base = { profession };
  if (profession === 'other') {
    base.professionOther = 'Test profession';
    base.workplaceType = 'not_working';
  } else if (profession === 'student') {
    base.qualifications = ['Student'];
    base.workplaceType = 'student';
    base.studyCollege = 'Test College';
    base.studyState = 'Maharashtra';
    base.studyCity = 'Pune';
    base.workState = 'Maharashtra';
    base.workCity = 'Pune';
  } else if (profession === 'optometrist') {
    base.qualifications = ['Bachelor of Optometry'];
    base.workplaceType = 'eye_hospital';
    base.organizationName = 'Test Eye Hospital';
    base.workState = 'Maharashtra';
    base.workCity = 'Pune';
  } else if (profession === 'vision_technician') {
    base.qualifications = ['Vision Technician'];
    base.workplaceType = 'vision_center';
    base.organizationName = 'Test Vision Center';
    base.workState = 'Maharashtra';
    base.workCity = 'Pune';
  } else if (profession === 'optical_store_owner') {
    base.qualifications = ['Optical Store Owner'];
    base.workplaceType = 'optical_shop';
    base.organizationName = 'Test Optical Shop';
    base.workState = 'Maharashtra';
    base.workCity = 'Pune';
  } else if (profession === 'wholesaler_distributor') {
    base.qualifications = ['Optical Frame Wholesaler'];
    base.workplaceType = 'wholesale_distribution';
    base.organizationName = 'Test Distributor';
    base.workState = 'Maharashtra';
    base.workCity = 'Pune';
  }
  return base;
}

async function register(name, email, role) {
  const response = await api('/api/register', {
    method: 'POST',
    body: {
      name,
      email,
      role,
      password: PASSWORD,
      confirmPassword: PASSWORD,
      ...professionPayload(role)
    }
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

  await t.test('health endpoint returns 503 when database check fails', async () => {
    const previousEnv = { ...process.env };
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = '';
    process.env.SUPABASE_DB_URL = '';
    process.env.DB_FILE = ':memory:';
    process.env.PORT = '0';
    process.env.APP_ENCRYPTION_KEY = '';
    process.env.ADMIN_EMAIL = ADMIN_EMAIL;
    process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
    process.env.BCRYPT_ROUNDS = '10';
    process.env.APP_ORIGIN = 'http://127.0.0.1:0';
    process.env.UPLOAD_DIR = path.join(TEST_DIR, 'uploads');

    delete require.cache[require.resolve('../server')];
    delete require.cache[require.resolve('../db')];

    const { app } = require('../server');
    const db = require('../db');
    const originalGet = db.get;
    db.get = async () => {
      throw new Error('simulated database failure');
    };

    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const failurePort = server.address().port;
    try {
      const response = await fetch(`http://127.0.0.1:${failurePort}/api/health`);
      assert.equal(response.status, 503);
      const json = await response.json();
      assert.equal(json.ok, false);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = JSON.stringify(json);
      assert(!body.includes('simulated database failure'));
    } finally {
      db.get = originalGet;
      await new Promise((resolve) => server.close(resolve));
      for (const key of Object.keys(process.env)) {
        if (!(key in previousEnv)) delete process.env[key];
      }
      for (const key of Object.keys(previousEnv)) {
        process.env[key] = previousEnv[key];
      }
    }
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
        role: 'trainer',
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
    cookies.shop_owner = await login(EMAILS.shop_owner);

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

  await t.test('activity is recorded once per real change, private and filterable', async () => {
    const created = await api('/api/posts', {
      method: 'POST',
      cookie: cookies.student,
      body: { content: 'Activity tracking check post for the community feed.' }
    });
    assert.equal(created.status, 201);
    const postId = created.json.post.id;

    // like -> unlike -> like: three real state changes, one record each.
    const like = await api(`/api/posts/${postId}/like`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(like.json.liked, true);
    const unlike = await api(`/api/posts/${postId}/like`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(unlike.json.liked, false);
    const likeAgain = await api(`/api/posts/${postId}/like`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(likeAgain.json.liked, true);

    const comment = await api(`/api/posts/${postId}/comments`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { content: 'Activity tracking comment.' }
    });
    assert.equal(comment.status, 201);
    const commentId = comment.json.comment.id;

    const opticianFeed = await api('/api/activity?limit=50', { cookie: cookies.optician });
    assert.equal(opticianFeed.status, 200);
    const opticianEvents = opticianFeed.json.events;
    assert.ok(opticianEvents.every((event) => event.userId === ids.optician));
    assert.ok(
      opticianEvents.some((event) => event.action === 'post.liked' && event.targetId === postId)
    );
    assert.ok(
      opticianEvents.some((event) => event.action === 'post.unliked' && event.targetId === postId)
    );
    assert.ok(
      opticianEvents.some(
        (event) => event.action === 'comment.created' && event.targetId === commentId
      )
    );
    assert.equal(
      opticianEvents.filter((event) => event.action === 'post.liked' && event.targetId === postId)
        .length,
      2
    );
    assert.equal(
      opticianEvents.filter(
        (event) => event.action === 'post.unliked' && event.targetId === postId
      ).length,
      1
    );

    const filtered = await api('/api/activity?action=post.liked&limit=50', {
      cookie: cookies.optician
    });
    assert.equal(filtered.status, 200);
    assert.ok(filtered.json.events.length >= 2);
    assert.ok(filtered.json.events.every((event) => event.action === 'post.liked'));

    const targetFiltered = await api('/api/activity?targetType=comment&limit=50', {
      cookie: cookies.optician
    });
    assert.equal(targetFiltered.status, 200);
    assert.ok(targetFiltered.json.events.every((event) => event.targetType === 'comment'));

    const invalidAction = await api('/api/activity?action=not-a-real-action', {
      cookie: cookies.optician
    });
    assert.equal(invalidAction.status, 400);
    const invalidTarget = await api('/api/activity?targetType=user', {
      cookie: cookies.optician
    });
    assert.equal(invalidTarget.status, 400);

    // Pagination walks backwards by id.
    const firstPage = await api('/api/activity?limit=1', { cookie: cookies.optician });
    assert.equal(firstPage.json.events.length, 1);
    assert.ok(firstPage.json.nextBefore);
    const secondPage = await api(`/api/activity?limit=1&before=${firstPage.json.nextBefore}`, {
      cookie: cookies.optician
    });
    assert.equal(secondPage.json.events.length, 1);
    assert.ok(secondPage.json.events[0].id < firstPage.json.events[0].id);

    // A member can only see their own activity through the personal endpoint.
    const studentFeed = await api('/api/activity?limit=50', { cookie: cookies.student });
    assert.equal(studentFeed.status, 200);
    assert.ok(studentFeed.json.events.every((event) => event.userId === ids.student));
    assert.ok(
      !studentFeed.json.events.some(
        (event) => event.action === 'post.liked' && event.targetId === postId
      )
    );
    assert.ok(
      studentFeed.json.events.some(
        (event) => event.action === 'post.created' && event.targetId === postId
      )
    );

    const anonymous = await api('/api/activity');
    assert.equal(anonymous.status, 401);

    // Deleting a comment keeps its history and reports the missing target.
    const removedComment = await api(`/api/comments/${commentId}`, {
      method: 'DELETE',
      cookie: cookies.student
    });
    assert.equal(removedComment.status, 200);
    const afterCommentDelete = await api('/api/activity?limit=50', { cookie: cookies.student });
    const deletedEvent = afterCommentDelete.json.events.find(
      (event) => event.action === 'comment.deleted' && event.targetId === commentId
    );
    assert.ok(deletedEvent);
    assert.equal(deletedEvent.targetExists, false);
    assert.equal(deletedEvent.targetPreview, 'This item was removed.');

    // Admin report is protected and filterable by member and action.
    const memberAdmin = await api('/api/admin/activity', { cookie: cookies.student });
    assert.equal(memberAdmin.status, 403);
    const anonymousAdmin = await api('/api/admin/activity');
    assert.equal(anonymousAdmin.status, 401);

    const adminAll = await api('/api/admin/activity?limit=100', { cookie: cookies.admin });
    assert.equal(adminAll.status, 200);
    assert.ok(
      adminAll.json.events.some(
        (event) => event.action === 'post.created' && event.targetId === postId
      )
    );
    const adminFiltered = await api(
      `/api/admin/activity?userId=${ids.optician}&action=post.liked&limit=100`,
      { cookie: cookies.admin }
    );
    assert.equal(adminFiltered.status, 200);
    assert.ok(adminFiltered.json.events.length >= 2);
    assert.ok(
      adminFiltered.json.events.every(
        (event) => event.action === 'post.liked' && event.userId === ids.optician
      )
    );

    // Deleting the post leaves the earlier activity readable and safe.
    const removedPost = await api(`/api/posts/${postId}`, {
      method: 'DELETE',
      cookie: cookies.student
    });
    assert.equal(removedPost.status, 200);
    const afterPostDelete = await api('/api/activity?limit=50', { cookie: cookies.optician });
    const oldLike = afterPostDelete.json.events.find(
      (event) => event.action === 'post.liked' && event.targetId === postId
    );
    assert.ok(oldLike);
    assert.equal(oldLike.targetExists, false);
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

    // An administrator-removed job cannot be reopened by its publisher.
    const ownerReopen = await api(`/api/jobs/${firstJobId}`, {
      method: 'PATCH',
      cookie: cookies.company,
      body: { status: 'active' }
    });
    assert.equal(ownerReopen.status, 403, ownerReopen.text);
    assert.equal(
      (await api('/api/jobs', { cookie: cookies.student })).json.jobs.some(
        (job) => job.id === firstJobId
      ),
      false,
      'removed job stays hidden after owner reopen attempt'
    );
    const blockedApply = await api(`/api/jobs/${firstJobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(blockedApply.status, 400, 'removed job does not accept applications');

    // Administrator restoration remains available.
    const restored = await api(`/api/admin/jobs/${firstJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'restore' }
    });
    assert.equal(restored.status, 200, restored.text);
    assert.equal(restored.json.job.status, 'active');
  });
  await t.test('shop_owner can publish jobs only after admin approval', async () => {
    const studentAttempt = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.student,
      body: jobBody({ title: 'Shop Owner Role Check' })
    });
    assert.equal(studentAttempt.status, 403);

    const unapproved = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.shop_owner,
      body: jobBody({ title: 'Shop Owner Unapproved' })
    });
    assert.equal(unapproved.status, 403);
    assert.match(unapproved.json.error, /approved by an administrator/i);

    const request = await api('/api/jobs/permission/request', {
      method: 'POST',
      cookie: cookies.shop_owner,
      body: { note: 'Shop owner publishing test.' }
    });
    assert.equal(request.status, 201);
    assert.equal(request.json.status, 'pending');

    const pendingPost = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.shop_owner,
      body: jobBody({ title: 'Shop Owner Pending' })
    });
    assert.equal(pendingPost.status, 403);

    const approve = await api('/api/admin/job-permissions/' + ids.shop_owner, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve', jobLimit: null }
    });
    assert.equal(approve.status, 200);
    assert.equal(approve.json.status, 'approved');

    const published = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.shop_owner,
      body: jobBody({ title: 'Shop Owner Approved Job' })
    });
    assert.equal(published.status, 201);
    assert.equal(published.json.job.status, 'pending');
  });



  await t.test('job eligibility limits applicants and only the owner can edit it', async () => {
    const optometristCookie = await login(EMAILS.optometrist);

    // 1. A students-only role: eligible applicant accepted, duplicate blocked.
    const studentJob = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Student Optometry Trainee', eligibleCategories: ['student'] })
    });
    assert.equal(studentJob.status, 201, studentJob.text);
    const studentJobId = studentJob.json.job.id;
    assert.deepEqual(studentJob.json.job.eligibleCategories, ['student']);
    assert.equal(studentJob.json.job.eligibility.restricted, true);
    assert.deepEqual(
      studentJob.json.job.eligibility.categories.map((category) => category.value),
      ['student']
    );

    const approveStudentJob = await api(`/api/admin/jobs/${studentJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    assert.equal(approveStudentJob.status, 200);

    // A self-declared profession does not count. An administrator must verify
    // the profession before it opens restricted jobs.
    const studentUnverified = await api(`/api/jobs/${studentJobId}`, { cookie: cookies.student });
    assert.equal(studentUnverified.status, 200);
    assert.equal(studentUnverified.json.job.eligibility.canApply, false);

    const verifyStudent = await api(`/api/admin/users/${ids.student}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'verify_profession', profession: 'student' }
    });
    assert.equal(verifyStudent.status, 200, verifyStudent.text);
    assert.equal(verifyStudent.json.user.verifiedProfession, 'student');

    const studentView = await api(`/api/jobs/${studentJobId}`, { cookie: cookies.student });
    assert.equal(studentView.status, 200);
    assert.equal(studentView.json.job.eligibility.canApply, true);

    const studentApply = await api(`/api/jobs/${studentJobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { note: 'Final-year optometry student.' }
    });
    assert.equal(studentApply.status, 201);

    const duplicateApply = await api(`/api/jobs/${studentJobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { note: 'Applying again.' }
    });
    assert.equal(duplicateApply.status, 409);

    const opticianBlocked = await api(`/api/jobs/${studentJobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(opticianBlocked.status, 403);
    assert.match(opticianBlocked.json.error, /limited to selected applicant categories/i);

    const opticianView = await api(`/api/jobs/${studentJobId}`, { cookie: cookies.optician });
    assert.equal(opticianView.json.job.eligibility.canApply, false);

    // 2. An optometrist-only role accepts optometrists and rejects students.
    const optometristJob = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({
        title: 'Optometrist — contact lens clinic',
        eligibleCategories: ['optometrist']
      })
    });
    assert.equal(optometristJob.status, 201, optometristJob.text);
    const optometristJobId = optometristJob.json.job.id;
    await api(`/api/admin/jobs/${optometristJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });

    const verifyOptometrist = await api(`/api/admin/users/${ids.optometrist}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'verify_profession', profession: 'optometrist' }
    });
    assert.equal(verifyOptometrist.status, 200, verifyOptometrist.text);

    const optometristApply = await api(`/api/jobs/${optometristJobId}/apply`, {
      method: 'POST',
      cookie: optometristCookie,
      body: {}
    });
    assert.equal(optometristApply.status, 201, optometristApply.text);

    // The student profile was changed to the optometrist profession earlier,
    // so use the optician, who matches neither category.
    const opticianBlockedOptometrist = await api(`/api/jobs/${optometristJobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(opticianBlockedOptometrist.status, 403);

    // 3. A job with no categories behaves like an old job: open to everyone.
    const openJob = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Optical Assistant — open role' })
    });
    assert.equal(openJob.status, 201, openJob.text);
    const openJobId = openJob.json.job.id;
    assert.equal(openJob.json.job.eligibility.restricted, false);
    assert.deepEqual(openJob.json.job.eligibleCategories, []);
    await api(`/api/admin/jobs/${openJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });

    const openView = await api(`/api/jobs/${openJobId}`, { cookie: cookies.optician });
    assert.equal(openView.json.job.eligibility.restricted, false);
    assert.equal(openView.json.job.eligibility.canApply, true);
    const openApply = await api(`/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(openApply.status, 201, openApply.text);

    // 4. Only the job owner (or an administrator) can change eligibility.
    const foreignEdit = await api(`/api/jobs/${studentJobId}`, {
      method: 'PATCH',
      cookie: cookies.optician,
      body: { eligibleCategories: ['optician'] }
    });
    assert.equal(foreignEdit.status, 403);

    const memberEdit = await api(`/api/jobs/${studentJobId}`, {
      method: 'PATCH',
      cookie: cookies.student,
      body: { eligibleCategories: ['student'] }
    });
    assert.equal(memberEdit.status, 403);

    const invalidCategory = await api(`/api/jobs/${studentJobId}`, {
      method: 'PATCH',
      cookie: cookies.company,
      body: { eligibleCategories: ['not-a-profession'] }
    });
    assert.equal(invalidCategory.status, 400);
    assert.ok(invalidCategory.json.fields && invalidCategory.json.fields.eligibleCategories);

    const ownerEdit = await api(`/api/jobs/${studentJobId}`, {
      method: 'PATCH',
      cookie: cookies.company,
      body: { eligibleCategories: ['student', 'optometrist'] }
    });
    assert.equal(ownerEdit.status, 200, ownerEdit.text);
    assert.deepEqual(ownerEdit.json.job.eligibleCategories, ['student', 'optometrist']);

    const stillBlocked = await api(`/api/jobs/${studentJobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(stillBlocked.status, 403);

    // Clearing every category reopens the role to everyone.
    const cleared = await api(`/api/jobs/${studentJobId}`, {
      method: 'PATCH',
      cookie: cookies.company,
      body: { eligibleCategories: [] }
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.job.eligibility.restricted, false);

    const reopenedView = await api(`/api/jobs/${studentJobId}`, { cookie: cookies.optician });
    assert.equal(reopenedView.json.job.eligibility.canApply, true);
    const reopenedApply = await api(`/api/jobs/${studentJobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(reopenedApply.status, 201, reopenedApply.text);
  });

  await t.test('job application forms are built, answered, protected and preserved', async () => {
    const recruiterCookie = cookies.company;
    const questions = [
      { label: 'How many years have you fitted contact lenses?', fieldType: 'text', required: true },
      { label: 'Describe a difficult fitting you solved.', fieldType: 'textarea', required: false },
      {
        label: 'Which practice setting do you prefer?',
        fieldType: 'select',
        options: ['Clinic', 'Retail', 'Hospital'],
        required: true
      },
      {
        label: 'What is your notice period?',
        fieldType: 'dropdown',
        options: ['Immediate', '2 weeks', '1 month'],
        required: true
      },
      { label: 'Are you willing to relocate?', fieldType: 'checkbox', required: true }
    ];

    // 1. A recruiter creates a job with five questions of different types.
    const created = await api('/api/jobs', {
      method: 'POST',
      cookie: recruiterCookie,
      body: jobBody({ title: 'Optometrist — application form', questions })
    });
    assert.equal(created.status, 201, created.text);
    const jobId = created.json.job.id;
    assert.equal(created.json.job.questions.length, 5);
    assert.deepEqual(
      created.json.job.questions.map((question) => question.fieldType),
      ['text', 'textarea', 'select', 'dropdown', 'checkbox']
    );
    assert.equal(created.json.job.questions[0].isRequired, true);
    assert.deepEqual(created.json.job.questions[2].options, ['Clinic', 'Retail', 'Hospital']);

    // Invalid types and choice lists are rejected before anything is saved.
    const badType = await api('/api/jobs', {
      method: 'POST',
      cookie: recruiterCookie,
      body: jobBody({
        title: 'Invalid type form',
        questions: [{ label: 'Upload your certificate', fieldType: 'file' }]
      })
    });
    assert.equal(badType.status, 400);
    assert.ok(badType.json.fields && badType.json.fields.questions);

    const badOptions = await api('/api/jobs', {
      method: 'POST',
      cookie: recruiterCookie,
      body: jobBody({
        title: 'Invalid options form',
        questions: [{ label: 'Choose a clinic', fieldType: 'select', options: ['Only one'] }]
      })
    });
    assert.equal(badOptions.status, 400);
    assert.ok(badOptions.json.fields && badOptions.json.fields.questions);

    const badLabel = await api('/api/jobs', {
      method: 'POST',
      cookie: recruiterCookie,
      body: jobBody({
        title: 'Invalid label form',
        questions: [{ label: 'Hi', fieldType: 'text' }]
      })
    });
    assert.equal(badLabel.status, 400);

    // 2. The owner edits the label, reorders and removes a question.
    const forEdit = created.json.job.questions.map((question) => ({
      id: question.id,
      label: question.label,
      fieldType: question.fieldType,
      options: question.options,
      required: question.isRequired
    }));
    forEdit.pop();
    forEdit[0].label = 'How many years have you fitted contact lenses? (years only)';
    forEdit.reverse();
    const edited = await api(`/api/jobs/${jobId}`, {
      method: 'PATCH',
      cookie: recruiterCookie,
      body: { questions: forEdit }
    });
    assert.equal(edited.status, 200, edited.text);
    assert.equal(edited.json.job.questions.length, 4);
    assert.equal(edited.json.job.questions[0].label, 'What is your notice period?');
    assert.equal(edited.json.job.questions[3].label, 'How many years have you fitted contact lenses? (years only)');

    // 3. Another member cannot change the form.
    const foreignEdit = await api(`/api/jobs/${jobId}`, {
      method: 'PATCH',
      cookie: cookies.optician,
      body: { questions: [] }
    });
    assert.equal(foreignEdit.status, 403);
    const stillIntact = await api(`/api/jobs/${jobId}`, { cookie: cookies.admin });
    assert.equal(stillIntact.json.job.questions.length, 4);

    await api(`/api/admin/jobs/${jobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });

    // 4. An eligible applicant receives this job's form.
    const applicantView = await api(`/api/jobs/${jobId}`, { cookie: cookies.optician });
    assert.equal(applicantView.status, 200);
    assert.equal(applicantView.json.job.questions.length, 4);
    const jobQuestions = applicantView.json.job.questions;
    const byType = (type) => jobQuestions.find((question) => question.fieldType === type);

    // 5. Missing required answers and choice answers outside the options fail.
    const missingRequired = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { answers: [] }
    });
    assert.equal(missingRequired.status, 400);
    assert.match(missingRequired.json.error, /required/i);

    const badChoice = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { answers: [{ requirementId: byType('dropdown').id, answer: 'Someday' }] }
    });
    assert.equal(badChoice.status, 400);
    assert.match(badChoice.json.error, /valid option/i);

    // A question id from another job is rejected.
    const otherJob = await api('/api/jobs', {
      method: 'POST',
      cookie: recruiterCookie,
      body: jobBody({
        title: 'Another employer form',
        questions: [{ label: 'Question for a different job', fieldType: 'text' }]
      })
    });
    assert.equal(otherJob.status, 201, otherJob.text);
    const foreignQuestionId = otherJob.json.job.questions[0].id;
    const crossJob = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { answers: [{ requirementId: foreignQuestionId, answer: 'x' }] }
    });
    assert.equal(crossJob.status, 400);
    assert.match(crossJob.json.error, /does not belong/i);

    // 6. A valid application saves answers against this application.
    const applied = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {
        note: 'Form answers attached.',
        answers: [
          { requirementId: byType('dropdown').id, answer: '2 weeks' },
          { requirementId: byType('select').id, answer: 'Clinic' },
          { requirementId: byType('text').id, answer: '4 years' },
          { requirementId: byType('textarea').id, answer: 'A toric lens case.' }
        ]
      }
    });
    assert.equal(applied.status, 201, applied.text);

    // The duplicate-application restriction still works.
    const duplicate = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { answers: [] }
    });
    assert.equal(duplicate.status, 409);

    const mine = await api('/api/applications/mine', { cookie: cookies.optician });
    const myApplication = mine.json.applications.find((item) => item.jobId === jobId);
    assert.ok(myApplication);
    assert.equal(myApplication.answers.length, 4);
    assert.ok(myApplication.answers.some((answer) => answer.answer === 'Clinic'));
    assert.ok(myApplication.answers.some((answer) => answer.answer === '4 years'));

    // The employer sees the answers.
    const ownerList = await api(`/api/jobs/${jobId}/applications`, {
      cookie: recruiterCookie
    });
    assert.equal(ownerList.status, 200);
    const ownerView = ownerList.json.applications.find((item) => item.userId === ids.optician);
    assert.ok(ownerView);
    assert.equal(ownerView.answers.length, 4);

    // Another member cannot read the applicant list or another applicant's answers.
    const otherMember = await api(`/api/jobs/${jobId}/applications`, {
      cookie: cookies.student
    });
    assert.equal(otherMember.status, 403);
    const studentMine = await api('/api/applications/mine', { cookie: cookies.student });
    assert.ok(!studentMine.json.applications.some((item) => item.jobId === jobId));

    // 7. Removing every question keeps old submitted answers readable.
    const cleared = await api(`/api/jobs/${jobId}`, {
      method: 'PATCH',
      cookie: recruiterCookie,
      body: { questions: [] }
    });
    assert.equal(cleared.status, 200, cleared.text);
    assert.equal(cleared.json.job.questions.length, 0);
    const afterClear = await api('/api/applications/mine', { cookie: cookies.optician });
    const preserved = afterClear.json.applications.find((item) => item.jobId === jobId);
    assert.ok(preserved);
    assert.equal(preserved.answers.length, 4);
    assert.ok(preserved.answers.some((answer) => answer.answer === 'Clinic'));

    // 8. A job without custom questions still accepts a plain application.
    const plainJob = await api('/api/jobs', {
      method: 'POST',
      cookie: recruiterCookie,
      body: jobBody({ title: 'Plain role without a custom form' })
    });
    assert.equal(plainJob.status, 201, plainJob.text);
    assert.deepEqual(plainJob.json.job.questions, []);
    const plainJobId = plainJob.json.job.id;
    await api(`/api/admin/jobs/${plainJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    const plainApply = await api(`/api/jobs/${plainJobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { note: 'No form needed.' }
    });
    assert.equal(plainApply.status, 201, plainApply.text);
  });

  await t.test('members cannot self-grant a profession, role or trainer approval', async () => {
    // A member cannot promote their own role through the profile API.
    const roleChange = await api('/api/profile', {
      method: 'PATCH',
      cookie: cookies.student,
      body: { role: 'trainer' }
    });
    assert.equal(roleChange.status, 400);
    assert.ok(roleChange.json.fields && roleChange.json.fields.role);

    // Changing the declared profession removes the old verification. Attempts
    // to write the verified fields directly are ignored.
    const professionChange = await api('/api/profile', {
      method: 'PATCH',
      cookie: cookies.student,
      body: {
        profession: 'vision_technician',
        qualifications: ['Vision Technician'],
        workplaceType: 'not_working',
        verifiedProfession: 'optometrist',
        trainerApproved: true
      }
    });
    assert.equal(professionChange.status, 200, professionChange.text);
    assert.equal(professionChange.json.user.professional.profession, 'vision_technician');
    assert.equal(professionChange.json.user.verifiedProfession, '');
    assert.equal(professionChange.json.user.trainerApproved, false);

    // The member still cannot verify their own profession or trainer access.
    const selfVerify = await api(`/api/admin/users/${ids.student}`, {
      method: 'PATCH',
      cookie: cookies.student,
      body: { action: 'verify_profession', profession: 'optometrist' }
    });
    assert.equal(selfVerify.status, 403);

    const selfApproveTrainer = await api(`/api/admin/users/${ids.student}`, {
      method: 'PATCH',
      cookie: cookies.student,
      body: { action: 'approve_trainer' }
    });
    assert.equal(selfApproveTrainer.status, 403);

    // A fresh optometrist-only role stays closed to the unverified member.
    const restricted = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Clinical Optometrist — verified only', eligibleCategories: ['optometrist'] })
    });
    assert.equal(restricted.status, 201, restricted.text);
    const restrictedId = restricted.json.job.id;
    await api(`/api/admin/jobs/${restrictedId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });

    const blocked = await api(`/api/jobs/${restrictedId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { note: 'Please consider my application.' }
    });
    assert.equal(blocked.status, 403);

    const verified = await api(`/api/admin/users/${ids.student}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'verify_profession', profession: 'optometrist' }
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.json.user.verifiedProfession, 'optometrist');

    const allowed = await api(`/api/jobs/${restrictedId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: { note: 'Please consider my application.' }
    });
    assert.equal(allowed.status, 201, allowed.text);
  });

  await t.test('trainer publishing needs administrator approval', async () => {
    const trainerCookie = await login(EMAILS.trainer);
    const courseBody = {
      title: 'Clinical Optics Foundations',
      summary: 'A short course for optical assistants.',
      description: 'Covers lenses, frames and basic clinical measurements.',
      category: 'Optometry',
      level: 'Beginner'
    };

    const list = await api('/api/courses', { cookie: trainerCookie });
    assert.equal(list.status, 200);
    assert.equal(list.json.canTeach, false);

    const blocked = await api('/api/courses', {
      method: 'POST',
      cookie: trainerCookie,
      body: courseBody
    });
    assert.equal(blocked.status, 403);

    const approve = await api(`/api/admin/users/${ids.trainer}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve_trainer' }
    });
    assert.equal(approve.status, 200, approve.text);
    assert.equal(approve.json.user.trainerApproved, true);

    const created = await api('/api/courses', {
      method: 'POST',
      cookie: trainerCookie,
      body: courseBody
    });
    assert.equal(created.status, 201, created.text);
    const courseId = created.json.course.id;

    const revoke = await api(`/api/admin/users/${ids.trainer}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke_trainer' }
    });
    assert.equal(revoke.status, 200);
    assert.equal(revoke.json.user.trainerApproved, false);

    const afterRevoke = await api(`/api/courses/${courseId}`, { cookie: trainerCookie });
    assert.equal(afterRevoke.status, 200);
    assert.equal(afterRevoke.json.canTeach, false);

    const blockedAgain = await api('/api/courses', {
      method: 'POST',
      cookie: trainerCookie,
      body: { ...courseBody, title: 'Another Trainer Course' }
    });
    assert.equal(blockedAgain.status, 403);
  });

  await t.test('production refuses to start without a valid encryption key', async () => {
    const output = await new Promise((resolve) => {
      const proc = spawn(process.execPath, [SERVER_ENTRY], {
        cwd: ROOT,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          PORT: '0',
          DATABASE_URL: '',
          SUPABASE_DB_URL: '',
          DATABASE_MIGRATION_URL: '',
          DB_FILE: path.join(TEST_DIR, 'production-key-test.db'),
          UPLOAD_DIR: path.join(TEST_DIR, 'production-uploads'),
          APP_ORIGIN: 'https://example.test',
          APP_ENCRYPTION_KEY: ''
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
      let text = '';
      proc.stdout.on('data', (chunk) => {
        text += chunk.toString();
      });
      proc.stderr.on('data', (chunk) => {
        text += chunk.toString();
      });
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        resolve({ code: 'timeout', text });
      }, 10000);
      proc.on('exit', (code) => {
        clearTimeout(timer);
        resolve({ code, text });
      });
    });

    assert.equal(output.code, 1);
    assert.match(output.text, /APP_ENCRYPTION_KEY is required in production/);
    assert.doesNotMatch(output.text, /eyeconnect-phone-lookup/);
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

  await t.test('admin accounts are protected from block and suspend', async () => {
    // A second administrator is made from a synthetic member so the seeded
    // admin stays usable for the other tests.
    const grant = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'grant_admin' }
    });
    assert.equal(grant.status, 200);
    assert.equal(grant.json.user.isAdmin, true);
    const secondAdmin = await login(EMAILS.recruiter);

    const blockAdmin = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block' }
    });
    assert.equal(blockAdmin.status, 400);
    assert.equal(blockAdmin.json.error, 'Revoke admin access before blocking this account.');

    const suspendAdmin = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'suspend' }
    });
    assert.equal(suspendAdmin.status, 400);
    assert.equal(suspendAdmin.json.error, 'Revoke admin access before blocking this account.');

    // Self-protection still runs first for an administrator.
    for (const action of ['block', 'suspend']) {
      const selfAction = await api(`/api/admin/users/${ids.recruiter}`, {
        method: 'PATCH',
        cookie: secondAdmin,
        body: { action }
      });
      assert.equal(selfAction.status, 400);
      assert.equal(selfAction.json.error, 'You cannot apply this action to your own admin account.');
    }

    // A rejected action must leave the target account and its session intact.
    const stillSignedIn = await api('/api/me', { cookie: secondAdmin });
    assert.equal(stillSignedIn.status, 200);
    assert.equal(stillSignedIn.json.user.isAdmin, true);
    assert.equal(stillSignedIn.json.user.isBlocked, false);

    // Another admin may still revoke admin access.
    const revoke = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke_admin' }
    });
    assert.equal(revoke.status, 200);
    assert.equal(revoke.json.user.isAdmin, false);

    // With admin access gone, the normal suspend rules apply again.
    const suspendMember = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'suspend', reason: 'Automated test suspend' }
    });
    assert.equal(suspendMember.status, 200);
    assert.equal(suspendMember.json.user.isBlocked, true);
    assert.equal(suspendMember.json.user.isAdmin, false);

    const deadSession = await api('/api/me', { cookie: secondAdmin });
    assert.equal(deadSession.status, 401);

    const restore = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    assert.equal(restore.status, 200);
    assert.equal(restore.json.user.isBlocked, false);

    // The suspended member was told about the moderation action.
    const recruiterCookie = await login(EMAILS.recruiter);
    const notifications = await api('/api/notifications', { cookie: recruiterCookie });
    assert.equal(notifications.status, 200);
    assert.ok(
      notifications.json.notifications.some((item) => item.title === 'Your account was suspended')
    );
  });

  await t.test('reapproving a job permission preserves the stored limit', async () => {
    const decide = (body) =>
      api(`/api/admin/job-permissions/${ids.recruiter}`, {
        method: 'PATCH',
        cookie: cookies.admin,
        body
      });
    const recruiterCookie = await login(EMAILS.recruiter);
    const latestApprovalNotice = async () => {
      const notifications = await api('/api/notifications', { cookie: recruiterCookie });
      assert.equal(notifications.status, 200);
      const latest = notifications.json.notifications[0];
      assert.equal(latest.title, 'Your job publishing access was approved');
      return latest;
    };

    // A first-time publisher rejected before approval still gets the default 5.
    const firstRequest = await api('/api/jobs/permission/request', {
      method: 'POST',
      cookie: recruiterCookie,
      body: { note: 'First publishing request.' }
    });
    assert.equal(firstRequest.status, 201, firstRequest.text);
    assert.equal(firstRequest.json.status, 'pending');
    const firstReject = await decide({ action: 'reject' });
    assert.equal(firstReject.status, 200, firstReject.text);
    assert.equal(firstReject.json.permission.jobLimit, null);
    const firstApprove = await decide({ action: 'approve' });
    assert.equal(firstApprove.status, 200, firstApprove.text);
    assert.equal(firstApprove.json.permission.jobLimit, 5);
    assert.match((await latestApprovalNotice()).body, /limit is 5/);

    // An explicit null means unlimited; reapproving an approved record keeps it.
    const explicitNull = await decide({ action: 'approve', jobLimit: null });
    assert.equal(explicitNull.status, 200);
    assert.equal(explicitNull.json.permission.jobLimit, null);
    const repeatApprove = await decide({ action: 'approve' });
    assert.equal(repeatApprove.status, 200);
    assert.equal(repeatApprove.json.permission.jobLimit, null);
    assert.match((await latestApprovalNotice()).body, /unlimited active job posts/);

    // An explicit numeric limit is used as given.
    const numeric = await decide({ action: 'approve', jobLimit: 3 });
    assert.equal(numeric.status, 200);
    assert.equal(numeric.json.permission.jobLimit, 3);

    // Reject, revoke and suspend preserve numeric limits. A supplied jobLimit
    // on those actions must not change the stored value.
    for (const action of ['reject', 'revoke', 'suspend']) {
      const denied = await decide({ action, jobLimit: 9 });
      assert.equal(denied.status, 200, `${action}: ${denied.text}`);
      assert.equal(denied.json.permission.jobLimit, 3, `${action} must not change the stored limit`);
      const approved = await decide({ action: 'approve' });
      assert.equal(approved.status, 200, approved.text);
      assert.equal(approved.json.permission.jobLimit, 3, `${action} reapproval preserves the limit`);
      assert.match((await latestApprovalNotice()).body, /limit is 3/);
    }

    // Previously approved unlimited accounts remain unlimited after each denial.
    const unlimitedReset = await decide({ action: 'approve', jobLimit: null });
    assert.equal(unlimitedReset.status, 200);
    for (const action of ['reject', 'revoke', 'suspend']) {
      const denied = await decide({ action, jobLimit: 7 });
      assert.equal(denied.status, 200, `${action}: ${denied.text}`);
      assert.equal(denied.json.permission.jobLimit, null);
      const approved = await decide({ action: 'approve' });
      assert.equal(approved.status, 200, approved.text);
      assert.equal(approved.json.permission.jobLimit, null);
      assert.match((await latestApprovalNotice()).body, /unlimited active job posts/);
    }

    // Requesting approval again after a denial keeps the previous limit.
    const limitFour = await decide({ action: 'approve', jobLimit: 4 });
    assert.equal(limitFour.status, 200);
    assert.equal(limitFour.json.permission.jobLimit, 4);
    for (const action of ['reject', 'revoke', 'suspend']) {
      const denied = await decide({ action });
      assert.equal(denied.status, 200, `${action}: ${denied.text}`);
      assert.equal(denied.json.permission.jobLimit, 4);
      const requestAgain = await api('/api/jobs/permission/request', {
        method: 'POST',
        cookie: recruiterCookie,
        body: { note: `Request after ${action}.` }
      });
      assert.equal(requestAgain.status, 201, requestAgain.text);
      assert.equal(requestAgain.json.status, 'pending');
      assert.equal(requestAgain.json.permission.jobLimit, 4);
      const approved = await decide({ action: 'approve' });
      assert.equal(approved.status, 200, approved.text);
      assert.equal(approved.json.permission.jobLimit, 4);
    }

    // An explicit approval limit overrides the stored value.
    const revokeForOverride = await decide({ action: 'revoke' });
    assert.equal(revokeForOverride.status, 200);
    assert.equal(revokeForOverride.json.permission.jobLimit, 4);
    const override = await decide({ action: 'approve', jobLimit: 6 });
    assert.equal(override.status, 200, override.text);
    assert.equal(override.json.permission.jobLimit, 6);
    assert.match((await latestApprovalNotice()).body, /limit is 6/);
  });

  await t.test('organizations include shop owners and role filters stay accurate', async () => {
    const all = await api('/api/admin/organizations', { cookie: cookies.admin });
    assert.equal(all.status, 200);
    const orgs = all.json.organizations;

    // Every documented field is still present.
    const sample = orgs.find((item) => item.id === ids.company);
    assert.ok(sample);
    for (const key of [
      'id',
      'name',
      'email',
      'phone',
      'role',
      'roleLabel',
      'organizationName',
      'companySize',
      'founded',
      'website',
      'location',
      'profilePicture',
      'isBlocked',
      'isAdmin',
      'permissionStatus',
      'jobLimit',
      'note',
      'requestedAt',
      'reviewedAt',
      'totalJobs',
      'activeJobs',
      'courseCount',
      'createdAt'
    ]) {
      assert.ok(Object.prototype.hasOwnProperty.call(sample, key), `missing field ${key}`);
    }

    // An approved Shop Owner is listed with the shared role label.
    const approvedOwner = orgs.find((item) => item.id === ids.shop_owner);
    assert.ok(approvedOwner);
    assert.equal(approvedOwner.role, 'shop_owner');
    assert.equal(approvedOwner.isAdmin, false);

    // The seeded administrator is listed as an organization account and is
    // marked as an administrator. A normal company account is not.
    const adminOrg = orgs.find((item) => item.isAdmin === true);
    assert.ok(adminOrg, 'expected an administrator organization row');
    const companyOrg = orgs.find((item) => item.id === ids.company);
    assert.ok(companyOrg);
    assert.equal(companyOrg.isAdmin, false);
    assert.equal(approvedOwner.roleLabel, 'Optical Shop Owner');
    assert.equal(approvedOwner.permissionStatus, 'approved');

    // Only shop owners come back for the shop_owner filter.
    const shopsOnly = await api('/api/admin/organizations?role=shop_owner', {
      cookie: cookies.admin
    });
    assert.equal(shopsOnly.status, 200);
    assert.ok(shopsOnly.json.organizations.length >= 1);
    assert.ok(shopsOnly.json.organizations.every((item) => item.role === 'shop_owner'));

    // The other organization filters still work.
    for (const role of ['company', 'trainer', 'recruiter']) {
      const filtered = await api(`/api/admin/organizations?role=${role}`, {
        cookie: cookies.admin
      });
      assert.equal(filtered.status, 200);
      assert.ok(filtered.json.organizations.length >= 1);
      assert.ok(filtered.json.organizations.every((item) => item.role === role));
    }

    // Ineligible roles stay out of the list, and an unknown filter is ignored.
    assert.ok(orgs.every((item) => ['company', 'shop_owner', 'trainer', 'recruiter'].includes(item.role)));
    assert.ok(!orgs.some((item) => item.id === ids.student));
    const ignored = await api('/api/admin/organizations?role=student', { cookie: cookies.admin });
    assert.equal(ignored.status, 200);
    assert.equal(ignored.json.organizations.length, orgs.length);

    // The existing permission endpoints still manage a shop owner request.
    // Revoking, then asking again, puts the same account back in review.
    const revoke = await api(`/api/admin/job-permissions/${ids.shop_owner}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke' }
    });
    assert.equal(revoke.status, 200);
    assert.equal(revoke.json.status, 'revoked');

    const request = await api('/api/jobs/permission/request', {
      method: 'POST',
      cookie: cookies.shop_owner,
      body: { note: 'Shop owner listing test.' }
    });
    assert.equal(request.status, 201);
    assert.equal(request.json.status, 'pending');

    // A pending Shop Owner request is visible in the same list and filter.
    const withPending = await api('/api/admin/organizations?role=shop_owner', {
      cookie: cookies.admin
    });
    assert.equal(withPending.status, 200);
    const pendingOwner = withPending.json.organizations.find((item) => item.id === ids.shop_owner);
    assert.ok(pendingOwner);
    assert.equal(pendingOwner.permissionStatus, 'pending');
    assert.equal(pendingOwner.note, 'Shop owner listing test.');

    const approve = await api(`/api/admin/job-permissions/${ids.shop_owner}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    assert.equal(approve.status, 200);
    assert.equal(approve.json.status, 'approved');
    assert.equal(approve.json.permission.jobLimit, null);

    const afterApprove = await api('/api/admin/organizations?role=shop_owner', {
      cookie: cookies.admin
    });
    const updatedOwner = afterApprove.json.organizations.find((item) => item.id === ids.shop_owner);
    assert.ok(updatedOwner);
    assert.equal(updatedOwner.permissionStatus, 'approved');
  });

  await t.test('organization listing reports truncation metadata', async () => {
    const db = new Database(DB_FILE);
    const insert = db.prepare(
      `INSERT INTO users (name, email, role, password_hash, created_at, updated_at)
       VALUES (?, ?, 'company', 'x', ?, ?)`
    );
    const now = '2000-01-01T00:00:00.000Z';
    const insertMany = db.transaction(() => {
      for (let i = 0; i < 300; i += 1) {
        insert.run(`Pagination Exact300 ${i}`, `pagination-exact-${i}@test`, now, now);
      }
      for (let i = 0; i < 5; i += 1) {
        insert.run(`Pagination MoreThan300 ${i}`, `pagination-more-${i}@test`, now, now);
      }
    });
    insertMany();
    db.close();

    const all = await api('/api/admin/organizations', { cookie: cookies.admin });
    assert.equal(all.status, 200);
    assert.equal(all.json.organizations.length, 300);
    assert.equal(typeof all.json.total, 'number');
    assert.ok(all.json.total >= 310);
    assert.equal(all.json.truncated, true);

    const exact = await api('/api/admin/organizations?search=Exact300', { cookie: cookies.admin });
    assert.equal(exact.status, 200);
    assert.equal(exact.json.organizations.length, 300);
    assert.equal(exact.json.total, 300);
    assert.equal(exact.json.truncated, false);

    const fewer = await api('/api/admin/organizations?search=MoreThan300', { cookie: cookies.admin });
    assert.equal(fewer.status, 200);
    assert.equal(fewer.json.organizations.length, 5);
    assert.equal(fewer.json.total, 5);
    assert.equal(fewer.json.truncated, false);

    const filtered = await api('/api/admin/organizations?search=Pagination', { cookie: cookies.admin });
    assert.equal(filtered.status, 200);
    assert.equal(filtered.json.organizations.length, 300);
    assert.equal(filtered.json.total, 305);
    assert.equal(filtered.json.truncated, true);
  });

  await t.test('dashboard pending count includes only organization roles', async () => {
    const baselineStats = await api('/api/admin/stats', { cookie: cookies.admin });
    assert.equal(baselineStats.status, 200);
    const baselinePending = baselineStats.json.stats.pendingPermissions;

    const db = new Database(DB_FILE);
    const now = '2000-01-01T00:00:00.000Z';
    const insertUser = db.prepare(
      `INSERT INTO users (name, email, role, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, 'x', ?, ?)`
    );
    const insertPermission = db.prepare(
      `INSERT INTO job_permissions (user_id, status, job_limit, requested_at)
       VALUES (?, ?, ?, ?)`
    );

    const eligiblePending = insertUser.run('Pending Eligible', 'pending-eligible@test', 'company', now, now).lastInsertRowid;
    const ineligiblePending = insertUser.run('Pending Ineligible', 'pending-ineligible@test', 'student', now, now).lastInsertRowid;
    const approvedUser = insertUser.run('Approved Org', 'approved-org@test', 'company', now, now).lastInsertRowid;
    const revokedUser = insertUser.run('Revoked Org', 'revoked-org@test', 'company', now, now).lastInsertRowid;
    const suspendedUser = insertUser.run('Suspended Org', 'suspended-org@test', 'company', now, now).lastInsertRowid;

    insertPermission.run(eligiblePending, 'pending', 5, now);
    insertPermission.run(ineligiblePending, 'pending', 5, now);
    insertPermission.run(approvedUser, 'approved', 5, now);
    insertPermission.run(revokedUser, 'revoked', 5, now);
    insertPermission.run(suspendedUser, 'suspended', 5, now);
    db.close();

    const afterStats = await api('/api/admin/stats', { cookie: cookies.admin });
    assert.equal(afterStats.status, 200);
    // Only the eligible pending permission increases the count.
    assert.equal(afterStats.json.stats.pendingPermissions, baselinePending + 1);

    // The Organizations list still exposes the eligible pending row.
    const organizations = await api('/api/admin/organizations?search=Pending Eligible', { cookie: cookies.admin });
    assert.equal(organizations.status, 200);
    const pendingOrg = organizations.json.organizations.find((item) => item.id === eligiblePending);
    assert.ok(pendingOrg);
    assert.equal(pendingOrg.permissionStatus, 'pending');
  });

  await t.test('dashboard approved publishers count only eligible unblocked accounts', async () => {
    const baselineStats = await api('/api/admin/stats', { cookie: cookies.admin });
    assert.equal(baselineStats.status, 200);
    assert.equal(typeof baselineStats.json.stats.approvedPublishers, 'number');
    const baselineApproved = baselineStats.json.stats.approvedPublishers;
    const baselinePending = baselineStats.json.stats.pendingPermissions;

    const db = new Database(DB_FILE);
    const now = '2000-01-01T00:00:00.000Z';
    const insertUser = db.prepare(
      `INSERT INTO users (name, email, role, password_hash, is_admin, is_blocked, created_at, updated_at)
       VALUES (?, ?, ?, 'x', ?, ?, ?, ?)`
    );
    const insertPermission = db.prepare(
      `INSERT INTO job_permissions (user_id, status, job_limit, requested_at)
       VALUES (?, ?, ?, ?)`
    );
    const addUser = (name, email, role, isAdmin, isBlocked) =>
      insertUser.run(name, email, role, isAdmin, isBlocked, now, now).lastInsertRowid;

    // Counted: approved, unblocked, publishing role. Three users cover the
    // multiple-publisher case and the shop-owner and trainer roles.
    const approvedCompany = addUser('Approved Company', 'approved-company@test', 'company', 0, 0);
    const approvedTrainer = addUser('Approved Trainer', 'approved-trainer@test', 'trainer', 0, 0);
    const approvedShopOwner = addUser('Approved Shop Owner', 'approved-shop-owner@test', 'shop_owner', 0, 0);

    // Excluded: approved but blocked.
    const blockedApproved = addUser('Approved Blocked', 'approved-blocked@test', 'company', 0, 1);
    // Excluded: approved but the role cannot publish.
    const ineligibleApproved = addUser('Approved Ineligible', 'approved-ineligible@test', 'student', 0, 0);
    // Excluded: admin account with an approved row and a publishing role.
    const adminApproved = addUser('Approved Admin', 'approved-admin@test', 'company', 1, 0);

    for (const userId of [approvedCompany, approvedTrainer, approvedShopOwner, blockedApproved, ineligibleApproved, adminApproved]) {
      insertPermission.run(userId, 'approved', 5, now);
    }
    // Excluded: every non-approved permission status on a publishing role.
    for (const [name, email, status] of [
      ['Pending Org', 'approved-count-pending@test', 'pending'],
      ['Rejected Org', 'approved-count-rejected@test', 'rejected'],
      ['Revoked Org', 'approved-count-revoked@test', 'revoked'],
      ['Suspended Org', 'approved-count-suspended@test', 'suspended']
    ]) {
      insertPermission.run(addUser(name, email, 'company', 0, 0), status, 5, now);
    }
    db.close();

    const afterStats = await api('/api/admin/stats', { cookie: cookies.admin });
    assert.equal(afterStats.status, 200);
    // Only the three eligible, unblocked, non-admin publishers increase the count.
    assert.equal(afterStats.json.stats.approvedPublishers, baselineApproved + 3);
    // Only the new pending organization raises the pending count.
    assert.equal(afterStats.json.stats.pendingPermissions, baselinePending + 1);
    // The response shape stays the same.
    assert.equal(typeof afterStats.json.stats.users, 'number');
    assert.ok(Array.isArray(afterStats.json.roles));
  });

  await t.test('dashboard active subscriptions exclude expired and inactive plans', async () => {
    const baselineStats = await api('/api/admin/stats', { cookie: cookies.admin });
    assert.equal(baselineStats.status, 200);
    assert.equal(typeof baselineStats.json.stats.activeSubscriptions, 'number');
    const baselineActive = baselineStats.json.stats.activeSubscriptions;

    const db = new Database(DB_FILE);
    const createdAt = '2000-01-01T00:00:00.000Z';
    const insertUser = db.prepare(
      `INSERT INTO users (name, email, role, password_hash, created_at, updated_at)
       VALUES (?, ?, 'student', 'x', ?, ?)`
    );
    const insertSubscription = db.prepare(
      `INSERT INTO subscriptions (user_id, plan, status, started_at, expires_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const addSubscription = (label, plan, status, expiresAt) => {
      const email = `${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}@active-subs.test`;
      const userId = insertUser.run(label, email, createdAt, createdAt).lastInsertRowid;
      insertSubscription.run(userId, plan, status, createdAt, expiresAt, createdAt);
    };
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    // None of these rows can count as an active paid subscription.
    addSubscription('Active Paid Past', 'learner', 'active', past);
    addSubscription('Active Free Future', 'free', 'active', future);
    addSubscription('Active Free No Expiry', 'free', 'active', null);
    addSubscription('Pending Paid Future', 'learner', 'pending', future);
    addSubscription('Cancelled Paid Future', 'organization', 'cancelled', future);
    addSubscription('Expired Status Paid', 'learner', 'expired', future);
    addSubscription('Active Paid Invalid Expiry', 'learner', 'active', 'not-a-date');

    const afterInvalid = await api('/api/admin/stats', { cookie: cookies.admin });
    assert.equal(afterInvalid.status, 200);
    assert.equal(afterInvalid.json.stats.activeSubscriptions, baselineActive);

    // A future expiry and a NULL expiry are both valid active paid rows.
    addSubscription('Active Paid Future', 'learner', 'active', future);
    addSubscription('Active Paid No Expiry', 'organization', 'active', null);
    db.close();

    const afterValid = await api('/api/admin/stats', { cookie: cookies.admin });
    assert.equal(afterValid.status, 200);
    assert.equal(afterValid.json.stats.activeSubscriptions, baselineActive + 2);
  });

  await t.test('public job visibility filters pending, rejected, revoked, suspended and blocked owners', async () => {
    const decide = (body, userId = ids.company) =>
      api(`/api/admin/job-permissions/${userId}`, {
        method: 'PATCH',
        cookie: cookies.admin,
        body
      });
    const applicant = cookies.optician;

    // Company starts approved from the earlier tests.
    const start = await decide({ action: 'approve', jobLimit: null });
    assert.equal(start.status, 200);
    assert.equal(start.json.status, 'approved');

    const companyJob = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Visibility Company Job' })
    });
    assert.equal(companyJob.status, 201, companyJob.text);
    const companyJobId = companyJob.json.job.id;
    const companyApproved = await api(`/api/admin/jobs/${companyJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    assert.equal(companyApproved.status, 200);

    // An application is attached so we can prove it survives.
    const application = await api(`/api/jobs/${companyJobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: {}
    });
    assert.equal(application.status, 201, application.text);

    const selfApplication = await api(`/api/jobs/${companyJobId}/apply`, {
      method: 'POST',
      cookie: cookies.company,
      body: {}
    });
    assert.equal(selfApplication.status, 400, 'owner cannot apply to own job');

    const duplicateApplication = await api(`/api/jobs/${companyJobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: {}
    });
    assert.equal(duplicateApplication.status, 409, 'duplicate application remains blocked');

    // Anonymous access stays blocked for all three endpoints.
    assert.equal((await api('/api/jobs')).status, 401);
    assert.equal((await api(`/api/jobs/${companyJobId}`)).status, 401);
    assert.equal((await api(`/api/jobs/${companyJobId}/apply`, { method: 'POST', body: {} })).status, 401);

    // An admin-owned job has no permission row and stays visible.
    const adminJob = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.admin,
      body: jobBody({ title: 'Visibility Admin Job', companyName: 'Admin Org' })
    });
    assert.equal(adminJob.status, 201, adminJob.text);
    const adminJobId = adminJob.json.job.id;
    const adminApproved = await api(`/api/admin/jobs/${adminJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    assert.equal(adminApproved.status, 200);

    const visible = (id) =>
      api('/api/jobs', { cookie: cookies.student }).then((response) =>
        (response.json.jobs || []).some((job) => job.id === id)
      );
    const detailStatus = (id, cookie) =>
      api(`/api/jobs/${id}`, { cookie }).then((response) => response.status);
    const applicationCount = async () => {
      const response = await api(`/api/jobs/${companyJobId}/applications`, {
        cookie: cookies.admin
      });
      assert.equal(response.status, 200);
      return response.json.applications.length;
    };
    const assertHiddenOwner = async (label, { ownerCanView = true } = {}) => {
      assert.equal(await visible(companyJobId), false, `${label}: hidden from list`);
      assert.equal(await detailStatus(companyJobId, cookies.student), 404, `${label}: hidden from detail`);
      const before = await applicationCount();
      const apply = await api(`/api/jobs/${companyJobId}/apply`, {
        method: 'POST',
        cookie: applicant,
        body: {}
      });
      assert.equal(apply.status, 404, `${label}: hidden from apply: ${apply.text}`);
      assert.equal(await applicationCount(), before, `${label}: no application record created`);
      assert.equal(await detailStatus(companyJobId, cookies.admin), 200, `${label}: admin can view`);
      if (ownerCanView) {
        assert.equal(await detailStatus(companyJobId, cookies.company), 200, `${label}: owner can view`);
      }
    };

    assert.equal(await visible(companyJobId), true, 'approved owner job visible');
    assert.equal(await visible(adminJobId), true, 'admin owner job visible');
    assert.equal(await detailStatus(companyJobId, cookies.student), 200, 'approved job detail visible');
    assert.equal(await detailStatus(adminJobId, cookies.student), 200, 'admin owner job detail visible');

    // A company job whose permission row is removed stays visible (legacy).
    const db = new Database(DB_FILE);
    db.prepare('DELETE FROM job_permissions WHERE user_id = ?').run(ids.company);
    db.close();
    assert.equal(await visible(companyJobId), true, 'no-permission owner job visible');
    assert.equal(await detailStatus(companyJobId, cookies.student), 200, 'no-permission owner job detail visible');

    // Restore the approved row before testing the hidden statuses.
    const restoreApproved = await decide({ action: 'approve', jobLimit: null });
    assert.equal(restoreApproved.status, 200);

    for (const status of ['pending', 'rejected', 'revoked', 'suspended']) {
      const dbHandle = new Database(DB_FILE);
      dbHandle.prepare('UPDATE job_permissions SET status = ? WHERE user_id = ?').run(status, ids.company);
      dbHandle.close();
      await assertHiddenOwner(status);
    }

    // Restore approved status.
    const dbRestore = new Database(DB_FILE);
    dbRestore.prepare("UPDATE job_permissions SET status = 'approved' WHERE user_id = ?").run(ids.company);
    dbRestore.close();

    // Blocked owners are hidden and become visible again after unblocking.
    const block = await api(`/api/admin/users/${ids.company}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Visibility test block' }
    });
    assert.equal(block.status, 200);
    await assertHiddenOwner('blocked', { ownerCanView: false });
    const unblock = await api(`/api/admin/users/${ids.company}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    assert.equal(unblock.status, 200);
    cookies.company = await login(EMAILS.company);
    assert.equal(await visible(companyJobId), true, 'unblocked approved owner job visible again');
    assert.equal(await detailStatus(companyJobId, cookies.student), 200, 'unblocked approved job detail visible');
    assert.equal(await detailStatus(companyJobId, cookies.company), 200, 'owner detail accessible after unblock');

    // Expired and closed jobs stay hidden from the list, as before.
    const dbExpiry = new Database(DB_FILE);
    dbExpiry.prepare('UPDATE jobs SET deadline = ? WHERE id = ?').run('2020-01-01', companyJobId);
    dbExpiry.close();
    assert.equal(await visible(companyJobId), false, 'expired job hidden');
    const dbDeadline = new Database(DB_FILE);
    dbDeadline.prepare('UPDATE jobs SET deadline = NULL WHERE id = ?').run(companyJobId);
    dbDeadline.close();

    const dbClosed = new Database(DB_FILE);
    dbClosed.prepare("UPDATE jobs SET status = 'closed' WHERE id = ?").run(companyJobId);
    dbClosed.close();
    assert.equal(await visible(companyJobId), false, 'closed job hidden');
    assert.equal(await detailStatus(companyJobId, cookies.student), 200, 'approved closed job detail remains visible');
    const closedApply = await api(`/api/jobs/${companyJobId}/apply`, {
      method: 'POST',
      cookie: applicant,
      body: {}
    });
    assert.equal(closedApply.status, 400, 'approved closed job rejects applications');
    const dbActive = new Database(DB_FILE);
    dbActive.prepare("UPDATE jobs SET status = 'active' WHERE id = ?").run(companyJobId);
    dbActive.close();

    // /api/jobs/my still returns the owner's jobs, including hidden ones.
    const mine = await api('/api/jobs/my', { cookie: cookies.company });
    assert.equal(mine.status, 200);
    assert.ok(mine.json.jobs.some((job) => job.id === companyJobId));

    // Applications remain intact after all of the status changes.
    const applicants = await api(`/api/jobs/${companyJobId}/applications`, {
      cookie: cookies.company
    });
    assert.equal(applicants.status, 200);
    assert.equal(applicants.json.applications.length, 1);

    // Leave the company approved for the later tests.
    const finalApprove = await decide({ action: 'approve', jobLimit: null });
    assert.equal(finalApprove.status, 200);
    assert.equal(finalApprove.json.status, 'approved');
  });

  await t.test('dashboard active jobs exclude hidden jobs using public visibility rules', async () => {
    const baselineResponse = await api('/api/admin/stats', { cookie: cookies.admin });
    assert.equal(baselineResponse.status, 200);
    const baseline = baselineResponse.json.stats.activeJobs;

    const db = new Database(DB_FILE);
    const createdAt = '2000-01-01T00:00:00.000Z';
    const insertUser = db.prepare(
      `INSERT INTO users (name, email, role, is_admin, password_hash, created_at, updated_at)
       VALUES (?, ?, 'company', ?, 'x', ?, ?)`
    );
    const insertPermission = db.prepare(
      `INSERT INTO job_permissions (user_id, status, job_limit, requested_at)
       VALUES (?, ?, ?, ?)`
    );
    const insertJob = db.prepare(
      `INSERT INTO jobs (user_id, title, company_name, description, category, location, employment_type, deadline, status, created_at)
       VALUES (?, ?, 'Hidden Jobs Test', 'Test description for dashboard visibility.', 'Optometry', 'Test City', 'Full-time', ?, ?, ?)`
    );
    const insertJobRow = (userId, title, { deadline = null, status = 'active' } = {}) =>
      insertJob.run(userId, title, deadline, status, createdAt).lastInsertRowid;
    const activeJobs = async () => {
      const response = await api('/api/admin/stats', { cookie: cookies.admin });
      assert.equal(response.status, 200);
      return response.json.stats.activeJobs;
    };

    let approvedOwner;
    let adminOwner;
    let legacyOwner;
    const jobIds = [];
    try {
      approvedOwner = insertUser.run('Stats Approved Owner', 'stats-approved-owner@hidden-jobs.test', 0, createdAt, createdAt).lastInsertRowid;
      adminOwner = insertUser.run('Stats Admin Owner', 'stats-admin-owner@hidden-jobs.test', 1, createdAt, createdAt).lastInsertRowid;
      legacyOwner = insertUser.run('Stats Legacy Owner', 'stats-legacy-owner@hidden-jobs.test', 0, createdAt, createdAt).lastInsertRowid;
      insertPermission.run(approvedOwner, 'approved', null, createdAt);
      // Admin-owned jobs stay visible even when a hidden permission status exists.
      insertPermission.run(adminOwner, 'suspended', null, createdAt);

      const approvedJobId = insertJobRow(approvedOwner, 'Stats Approved Active Job');
      jobIds.push(approvedJobId);

      // An approved publisher's active job is counted.
      assert.equal(await activeJobs(), baseline + 1, 'approved publisher active job counted');

      // Blocking the owner excludes the job; unblocking restores the count.
      const block = await api(`/api/admin/users/${approvedOwner}`, {
        method: 'PATCH',
        cookie: cookies.admin,
        body: { action: 'block', reason: 'Active jobs stats test.' }
      });
      assert.equal(block.status, 200, block.text);
      assert.equal(await activeJobs(), baseline, 'blocked owner job excluded');
      const unblock = await api(`/api/admin/users/${approvedOwner}`, {
        method: 'PATCH',
        cookie: cookies.admin,
        body: { action: 'unblock' }
      });
      assert.equal(unblock.status, 200, unblock.text);
      assert.equal(await activeJobs(), baseline + 1, 'unblocked owner job counted again');

      // Each hidden permission status excludes the job while it stays active.
      for (const status of ['pending', 'rejected', 'revoked', 'suspended']) {
        db.prepare('UPDATE job_permissions SET status = ? WHERE user_id = ?').run(status, approvedOwner);
        assert.equal(await activeJobs(), baseline, `${status} permission excludes job`);
        const stored = db.prepare('SELECT status FROM jobs WHERE id = ?').get(approvedJobId);
        assert.equal(stored.status, 'active', `${status} permission leaves job active`);
      }
      db.prepare("UPDATE job_permissions SET status = 'approved' WHERE user_id = ?").run(approvedOwner);
      assert.equal(await activeJobs(), baseline + 1, 'approved permission restores count');

      // An admin-owned active job is counted despite its suspended permission row.
      jobIds.push(insertJobRow(adminOwner, 'Stats Admin Active Job'));
      assert.equal(await activeJobs(), baseline + 2, 'admin-owned active job counted');

      // A legacy eligible owner with no permission row remains counted.
      jobIds.push(insertJobRow(legacyOwner, 'Stats Legacy Active Job'));
      assert.equal(await activeJobs(), baseline + 3, 'legacy owner active job counted');

      // NULL and empty deadlines remain supported.
      jobIds.push(insertJobRow(legacyOwner, 'Stats NULL Deadline Job', { deadline: null }));
      assert.equal(await activeJobs(), baseline + 4, 'NULL deadline counted');
      jobIds.push(insertJobRow(legacyOwner, 'Stats Empty Deadline Job', { deadline: '' }));
      assert.equal(await activeJobs(), baseline + 5, 'empty deadline counted');

      // Expired, closed, removed and pending jobs stay excluded.
      jobIds.push(insertJobRow(approvedOwner, 'Stats Expired Job', { deadline: '2020-01-01' }));
      jobIds.push(insertJobRow(approvedOwner, 'Stats Closed Job', { status: 'closed' }));
      jobIds.push(insertJobRow(approvedOwner, 'Stats Removed Job', { status: 'removed' }));
      jobIds.push(insertJobRow(approvedOwner, 'Stats Pending Job', { status: 'pending' }));
      assert.equal(await activeJobs(), baseline + 5, 'expired, closed, removed and pending jobs excluded');
    } finally {
      const deleteJob = db.prepare('DELETE FROM jobs WHERE id = ?');
      for (const id of jobIds) deleteJob.run(id);
      const deletePermission = db.prepare('DELETE FROM job_permissions WHERE user_id = ?');
      const deleteUser = db.prepare('DELETE FROM users WHERE id = ?');
      for (const id of [approvedOwner, adminOwner, legacyOwner].filter(Boolean)) {
        deletePermission.run(id);
        deleteUser.run(id);
      }
      db.close();
    }
  });

  await t.test('dashboard active jobs require a job-eligible owner role', async () => {
    const baselineResponse = await api('/api/admin/stats', { cookie: cookies.admin });
    assert.equal(baselineResponse.status, 200);
    const baseline = baselineResponse.json.stats.activeJobs;

    const db = new Database(DB_FILE);
    const createdAt = '2000-01-01T00:00:00.000Z';
    const insertUser = (name, email, role, isAdmin = 0) =>
      db
        .prepare(
          `INSERT INTO users (name, email, role, is_admin, password_hash, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'x', ?, ?)`
        )
        .run(name, email, role, isAdmin, createdAt, createdAt).lastInsertRowid;
    const insertPermission = db.prepare(
      `INSERT INTO job_permissions (user_id, status, job_limit, requested_at)
       VALUES (?, ?, ?, ?)`
    );
    const insertJob = db.prepare(
      `INSERT INTO jobs (user_id, title, company_name, description, category, location, employment_type, deadline, status, created_at)
       VALUES (?, ?, 'Role Eligibility Test', 'Test description.', 'Optometry', 'Test City', 'Full-time', NULL, 'active', ?)`
    );

    const userIds = [];
    try {
      // Eligible owners with approved permission are counted.
      for (const role of ['company', 'trainer', 'recruiter', 'shop_owner']) {
        const userId = insertUser(`Role Eligible ${role}`, `role-eligible-${role}@test`, role, 0);
        userIds.push(userId);
        insertPermission.run(userId, 'approved', null, createdAt);
        insertJob.run(userId, `Role Eligible Job ${role}`, createdAt);
      }
      // Admin owner is counted even with a hidden permission status.
      const adminId = insertUser('Role Admin Owner', 'role-admin-owner@test', 'student', 1);
      userIds.push(adminId);
      insertPermission.run(adminId, 'suspended', null, createdAt);
      insertJob.run(adminId, 'Role Admin Job', createdAt);

      // Non-eligible owner with approved permission is excluded.
      const ineligibleId = insertUser('Role Ineligible Owner', 'role-ineligible-owner@test', 'student', 0);
      userIds.push(ineligibleId);
      insertPermission.run(ineligibleId, 'approved', null, createdAt);
      insertJob.run(ineligibleId, 'Role Ineligible Job', createdAt);

      const statsResponse = await api('/api/admin/stats', { cookie: cookies.admin });
      assert.equal(statsResponse.status, 200);
      assert.equal(
        statsResponse.json.stats.activeJobs,
        baseline + 5,
        'only eligible and admin owners counted'
      );

      const listResponse = await api('/api/jobs', { cookie: cookies.admin });
      assert.equal(listResponse.status, 200);
      const titles = listResponse.json.jobs.map((job) => job.title);
      assert.ok(titles.includes('Role Eligible Job company'));
      assert.ok(!titles.includes('Role Ineligible Job'));
    } finally {
      const deleteJob = db.prepare('DELETE FROM jobs WHERE user_id = ?');
      const deletePermission = db.prepare('DELETE FROM job_permissions WHERE user_id = ?');
      const deleteUser = db.prepare('DELETE FROM users WHERE id = ?');
      for (const id of userIds) {
        deleteJob.run(id);
        deletePermission.run(id);
        deleteUser.run(id);
      }
      db.close();
    }
  });

  await t.test('job permission transitions are validated and rejection closes jobs', async () => {
    const decide = (body, userId = ids.company) =>
      api(`/api/admin/job-permissions/${userId}`, {
        method: 'PATCH',
        cookie: cookies.admin,
        body
      });
    const publicJobs = () => api(`/api/jobs?author=${ids.company}`, { cookie: cookies.student });
    const transitionApplicant = cookies.optician;

    // The company is approved from the earlier job tests.
    const start = await decide({ action: 'approve', jobLimit: null });
    assert.equal(start.status, 200);
    assert.equal(start.json.status, 'approved');

    const pendingJob = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Transition Pending Job' })
    });
    assert.equal(pendingJob.status, 201, pendingJob.text);
    const pendingJobId = pendingJob.json.job.id;
    assert.equal(pendingJob.json.job.status, 'pending');

    const activeJob = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Transition Active Job' })
    });
    assert.equal(activeJob.status, 201, activeJob.text);
    const activeJobId = activeJob.json.job.id;
    const activated = await api(`/api/admin/jobs/${activeJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    assert.equal(activated.status, 200);
    assert.equal(activated.json.job.status, 'active');

    // An application is attached so we can prove it survives the close.
    const application = await api(`/api/jobs/${activeJobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: {}
    });
    assert.equal(application.status, 201, application.text);

    const visibleBefore = await publicJobs();
    assert.ok(visibleBefore.json.jobs.some((job) => job.id === activeJobId));

    // Rejecting an approved organization closes active and pending jobs.
    const reject = await decide({ action: 'reject' });
    assert.equal(reject.status, 200, reject.text);
    assert.equal(reject.json.status, 'rejected');

    const mine = await api('/api/jobs/my', { cookie: cookies.company });
    assert.equal(mine.status, 200);
    assert.equal(mine.json.jobs.find((job) => job.id === activeJobId).status, 'closed');
    assert.equal(mine.json.jobs.find((job) => job.id === pendingJobId).status, 'closed');

    const visibleAfter = await publicJobs();
    assert.equal(visibleAfter.status, 200);
    assert.equal(visibleAfter.json.jobs.length, 0);
    assert.equal(
      (await api(`/api/jobs/${activeJobId}`, { cookie: cookies.student })).status,
      404,
      'rejected owner closed job detail hidden'
    );
    assert.equal(
      (await api(`/api/jobs/${activeJobId}`, { cookie: cookies.company })).status,
      200,
      'owner can still view rejected job'
    );
    assert.equal(
      (await api(`/api/jobs/${activeJobId}`, { cookie: cookies.admin })).status,
      200,
      'admin can still view rejected job'
    );
    const rejectedApply = await api(`/api/jobs/${activeJobId}/apply`, {
      method: 'POST',
      cookie: transitionApplicant,
      body: {}
    });
    assert.equal(rejectedApply.status, 404, 'rejected owner job cannot receive applications');

    const applicants = await api(`/api/jobs/${activeJobId}/applications`, {
      cookie: cookies.company
    });
    assert.equal(applicants.status, 200);
    assert.equal(applicants.json.applications.length, 1);

    // Invalid transitions are refused while the permission is rejected.
    for (const action of ['reject', 'revoke', 'suspend']) {
      const invalid = await decide({ action });
      assert.equal(invalid.status, 400, `${action} on rejected: ${invalid.text}`);
    }

    // A blocked account cannot be approved.
    const block = await api(`/api/admin/users/${ids.company}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Transition test block' }
    });
    assert.equal(block.status, 200);
    const blockedApprove = await decide({ action: 'approve' });
    assert.equal(blockedApprove.status, 400);
    assert.match(blockedApprove.json.error, /Unblock this account/);

    const unblock = await api(`/api/admin/users/${ids.company}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    assert.equal(unblock.status, 200);

    // The rejection decision was recorded for the member.
    const companyCookie = await login(EMAILS.company);
    const notes = await api('/api/notifications', { cookie: companyCookie });
    assert.equal(notes.status, 200);
    assert.ok(
      notes.json.notifications.some((item) => item.title === 'Your job publishing access was not approved')
    );

    // Rejected can still recover to approved.
    const recover = await decide({ action: 'approve' });
    assert.equal(recover.status, 200, recover.text);
    assert.equal(recover.json.status, 'approved');

    // Suspending a live publisher closes jobs and hides them from the list.
    const liveJob = await api('/api/jobs', {
      method: 'POST',
      cookie: companyCookie,
      body: jobBody({ title: 'Transition Visible Job' })
    });
    assert.equal(liveJob.status, 201, liveJob.text);
    const liveJobId = liveJob.json.job.id;
    const liveApproved = await api(`/api/admin/jobs/${liveJobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    assert.equal(liveApproved.status, 200);
    assert.ok((await publicJobs()).json.jobs.some((job) => job.id === liveJobId));

    const suspend = await decide({ action: 'suspend' });
    assert.equal(suspend.status, 200, suspend.text);
    assert.equal(suspend.json.status, 'suspended');
    assert.equal((await publicJobs()).json.jobs.length, 0);
    assert.equal(
      (await api(`/api/jobs/${liveJobId}`, { cookie: cookies.student })).status,
      404,
      'suspended owner job detail hidden'
    );
    assert.equal(
      (await api(`/api/jobs/${liveJobId}`, { cookie: companyCookie })).status,
      200,
      'owner can view suspended job'
    );
    assert.equal(
      (await api(`/api/jobs/${liveJobId}`, { cookie: cookies.admin })).status,
      200,
      'admin can view suspended job'
    );
    const suspendedApply = await api(`/api/jobs/${liveJobId}/apply`, {
      method: 'POST',
      cookie: transitionApplicant,
      body: {}
    });
    assert.equal(suspendedApply.status, 404, 'suspended owner job cannot receive applications');

    const recoveredFromSuspended = await decide({ action: 'approve' });
    assert.equal(recoveredFromSuspended.status, 200, recoveredFromSuspended.text);
    assert.equal(recoveredFromSuspended.json.status, 'approved');

    // Approved can be approved again, to change the limit.
    const approveAgain = await decide({ action: 'approve' });
    assert.equal(approveAgain.status, 200, approveAgain.text);
    assert.equal(approveAgain.json.status, 'approved');

    // Revoked closes jobs and can recover to approved.
    const revoke = await decide({ action: 'revoke' });
    assert.equal(revoke.status, 200, revoke.text);
    assert.equal(revoke.json.status, 'revoked');
    assert.equal((await publicJobs()).json.jobs.length, 0);
    assert.equal(
      (await api(`/api/jobs/${liveJobId}`, { cookie: cookies.student })).status,
      404,
      'revoked owner job detail hidden'
    );
    assert.equal(
      (await api(`/api/jobs/${liveJobId}`, { cookie: companyCookie })).status,
      200,
      'owner can view revoked job'
    );
    assert.equal(
      (await api(`/api/jobs/${liveJobId}`, { cookie: cookies.admin })).status,
      200,
      'admin can view revoked job'
    );
    const revokedApply = await api(`/api/jobs/${liveJobId}/apply`, {
      method: 'POST',
      cookie: transitionApplicant,
      body: {}
    });
    assert.equal(revokedApply.status, 404, 'revoked owner job cannot receive applications');
    const recoveredFromRevoked = await decide({ action: 'approve' });
    assert.equal(recoveredFromRevoked.status, 200, recoveredFromRevoked.text);
    assert.equal(recoveredFromRevoked.json.status, 'approved');

    // Ineligible accounts cannot gain publishing permission here.
    const studentApprove = await decide({ action: 'approve' }, ids.student);
    assert.equal(studentApprove.status, 400);
    assert.match(studentApprove.json.error, /Optical Companies/);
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
    assert.match(dashboard.text, /appView/);
    assert.doesNotMatch(dashboard.text, /dash-card-profile/);

    const anonymous = await api('/home');
    assert.equal(anonymous.status, 302);
    assert.match(anonymous.location || '', /^\/login/);

    const asset = await api('/js/app-core.js');
    assert.equal(asset.status, 200);
    assert.match(asset.text, /OCApp/);
  });

  await t.test('P2-5 duplicate admin actions are idempotent', async () => {
    const countActions = () => {
      const db = new Database(DB_FILE, { readonly: true });
      const row = db.prepare('SELECT COUNT(*) AS c FROM admin_actions').get();
      db.close();
      return row.c;
    };
    const countNotifications = (userId) => {
      const db = new Database(DB_FILE, { readonly: true });
      const row = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(userId);
      db.close();
      return row.c;
    };
    const waitForCount = async (fn, expected, attempts = 20) => {
      for (let i = 0; i < attempts; i += 1) {
        if (fn() >= expected) return fn();
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return fn();
    };

    // Start from a clean, known state for the recruiter account.
    const resetBlock = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    assert.equal(resetBlock.status, 200);
    const resetAdmin = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke_admin' }
    });
    assert.equal(resetAdmin.status, 200);
    const resetTrainer = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke_trainer' }
    });
    assert.equal(resetTrainer.status, 200);
    const resetProfession = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unverify_profession' }
    });
    assert.equal(resetProfession.status, 200);

    // Repeated block is a no-op after the first call.
    const firstBlock = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'P2-5 block' }
    });
    assert.equal(firstBlock.status, 200);
    assert.equal(firstBlock.json.changed, undefined);
    const actionsAfterBlock = countActions();
    const notificationsAfterBlock = countNotifications(ids.recruiter);
    const sessionsBeforeNoOp = (() => {
      const db = new Database(DB_FILE, { readonly: true });
      const row = db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(ids.recruiter);
      db.close();
      return row.c;
    })();
    const repeatedBlock = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'P2-5 block' }
    });
    assert.equal(repeatedBlock.status, 200);
    assert.equal(repeatedBlock.json.changed, false);
    assert.equal(repeatedBlock.json.user.isBlocked, true);
    // Give fire-and-forget writes a chance to settle, then assert no growth.
    assert.equal(countActions(), actionsAfterBlock);
    assert.equal(countNotifications(ids.recruiter), notificationsAfterBlock);
    const sessionsAfterNoOp = (() => {
      const db = new Database(DB_FILE, { readonly: true });
      const row = db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(ids.recruiter);
      db.close();
      return row.c;
    })();
    assert.equal(sessionsAfterNoOp, sessionsBeforeNoOp);

    // Repeated suspend is a no-op. Block and suspend are not interchangeable.
    const toSuspended = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'suspend', reason: 'P2-5 suspend' }
    });
    assert.equal(toSuspended.status, 200);
    assert.equal(toSuspended.json.changed, undefined);
    const actionsAfterSuspend = countActions();
    const notificationsAfterSuspend = countNotifications(ids.recruiter);
    const repeatedSuspend = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'suspend', reason: 'P2-5 suspend' }
    });
    assert.equal(repeatedSuspend.status, 200);
    assert.equal(repeatedSuspend.json.changed, false);
    assert.equal(countActions(), actionsAfterSuspend);
    assert.equal(countNotifications(ids.recruiter), notificationsAfterSuspend);

    // Suspending an already suspended account again is a no-op, but moving
    // from suspended back to blocked is still a real transition.
    const suspendedToBlocked = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'P2-5 block again' }
    });
    assert.equal(suspendedToBlocked.status, 200);
    assert.equal(suspendedToBlocked.json.changed, undefined);
    assert.equal(suspendedToBlocked.json.user.isBlocked, true);

    // Repeated unblock is a no-op.
    const firstUnblock = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    assert.equal(firstUnblock.status, 200);
    const actionsAfterUnblock = countActions();
    const notificationsAfterUnblock = countNotifications(ids.recruiter);
    const repeatedUnblock = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    assert.equal(repeatedUnblock.status, 200);
    assert.equal(repeatedUnblock.json.changed, false);
    assert.equal(countActions(), actionsAfterUnblock);
    assert.equal(countNotifications(ids.recruiter), notificationsAfterUnblock);

    // grant_admin / revoke_admin no-ops.
    const grant = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'grant_admin' }
    });
    assert.equal(grant.status, 200);
    const actionsAfterGrant = countActions();
    const notificationsAfterGrant = countNotifications(ids.recruiter);
    const repeatedGrant = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'grant_admin' }
    });
    assert.equal(repeatedGrant.status, 200);
    assert.equal(repeatedGrant.json.changed, false);
    assert.equal(countActions(), actionsAfterGrant);
    assert.equal(countNotifications(ids.recruiter), notificationsAfterGrant);
    // Session survival for a no-op admin grant.
    const recruiterSession = await login(EMAILS.recruiter);
    const meAfterGrantNoOp = await api('/api/me', { cookie: recruiterSession });
    assert.equal(meAfterGrantNoOp.status, 200);

    const revoke = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke_admin' }
    });
    assert.equal(revoke.status, 200);
    const actionsAfterRevoke = countActions();
    const repeatedRevoke = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke_admin' }
    });
    assert.equal(repeatedRevoke.status, 200);
    assert.equal(repeatedRevoke.json.changed, false);
    assert.equal(countActions(), actionsAfterRevoke);

    // verify_profession / unverify_profession no-ops.
    const verify = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'verify_profession', profession: 'optometrist' }
    });
    assert.equal(verify.status, 200);
    const actionsAfterVerify = countActions();
    const notificationsAfterVerify = countNotifications(ids.recruiter);
    const repeatedVerify = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'verify_profession', profession: 'optometrist' }
    });
    assert.equal(repeatedVerify.status, 200);
    assert.equal(repeatedVerify.json.changed, false);
    assert.equal(countActions(), actionsAfterVerify);
    assert.equal(countNotifications(ids.recruiter), notificationsAfterVerify);

    const unverify = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unverify_profession' }
    });
    assert.equal(unverify.status, 200);
    const actionsAfterUnverify = countActions();
    const repeatedUnverify = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unverify_profession' }
    });
    assert.equal(repeatedUnverify.status, 200);
    assert.equal(repeatedUnverify.json.changed, false);
    assert.equal(countActions(), actionsAfterUnverify);

    // approve_trainer / revoke_trainer no-ops.
    const approveTrainer = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve_trainer' }
    });
    assert.equal(approveTrainer.status, 200);
    const actionsAfterTrainerApprove = countActions();
    const notificationsAfterTrainerApprove = countNotifications(ids.recruiter);
    const repeatedTrainerApprove = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve_trainer' }
    });
    assert.equal(repeatedTrainerApprove.status, 200);
    assert.equal(repeatedTrainerApprove.json.changed, false);
    assert.equal(countActions(), actionsAfterTrainerApprove);
    assert.equal(countNotifications(ids.recruiter), notificationsAfterTrainerApprove);

    const revokeTrainer = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke_trainer' }
    });
    assert.equal(revokeTrainer.status, 200);
    const actionsAfterTrainerRevoke = countActions();
    const repeatedTrainerRevoke = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke_trainer' }
    });
    assert.equal(repeatedTrainerRevoke.status, 200);
    assert.equal(repeatedTrainerRevoke.json.changed, false);
    assert.equal(countActions(), actionsAfterTrainerRevoke);

    // Job permission no-op on unchanged effective limit.
    const permissionOwner = ids.shop_owner;
    const permissionApprove = await api(`/api/admin/job-permissions/${permissionOwner}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve', jobLimit: 7 }
    });
    assert.equal(permissionApprove.status, 200);
    const actionsAfterPermission = countActions();
    const notificationsAfterPermission = countNotifications(permissionOwner);
    const repeatedPermission = await api(`/api/admin/job-permissions/${permissionOwner}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve', jobLimit: 7 }
    });
    assert.equal(repeatedPermission.status, 200);
    assert.equal(repeatedPermission.json.changed, false);
    assert.equal(countActions(), actionsAfterPermission);
    assert.equal(countNotifications(permissionOwner), notificationsAfterPermission);

    // Changed limit still updates, audits and notifies.
    const changedPermission = await api(`/api/admin/job-permissions/${permissionOwner}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve', jobLimit: 9 }
    });
    assert.equal(changedPermission.status, 200);
    await waitForCount(countActions, actionsAfterPermission + 1);
    assert.notEqual(changedPermission.json.changed, false);
    assert.ok(countActions() > actionsAfterPermission);
    assert.ok(countNotifications(permissionOwner) > notificationsAfterPermission);

    // Revoked -> approved without an explicit limit preserves the stored limit.
    const revokePermission = await api(`/api/admin/job-permissions/${permissionOwner}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke' }
    });
    assert.equal(revokePermission.status, 200);
    assert.equal(revokePermission.json.permission.jobLimit, 9);
    const pendingAgain = await api(`/api/admin/job-permissions/${permissionOwner}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    assert.equal(pendingAgain.status, 200);
    assert.equal(pendingAgain.json.permission.jobLimit, 9);
    const permissionRow = (() => {
      const db = new Database(DB_FILE, { readonly: true });
      const row = db.prepare('SELECT job_limit FROM job_permissions WHERE user_id = ?').get(permissionOwner);
      db.close();
      return row;
    })();
    assert.equal(permissionRow.job_limit, 9);

    // Explicit null stays unlimited.
    const unlimited = await api(`/api/admin/job-permissions/${permissionOwner}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve', jobLimit: null }
    });
    assert.equal(unlimited.status, 200);
    const unlimitedRow = (() => {
      const db = new Database(DB_FILE, { readonly: true });
      const row = db.prepare('SELECT job_limit FROM job_permissions WHERE user_id = ?').get(permissionOwner);
      db.close();
      return row;
    })();
    assert.equal(unlimitedRow.job_limit, null);

    // Restore shop_owner to approved with a sensible limit and recruiter to a
    // clean, unblocked, non-admin state.
    await api(`/api/admin/job-permissions/${permissionOwner}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve', jobLimit: null }
    });
    await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'revoke_trainer' }
    });
    await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unverify_profession' }
    });
  });

  await t.test('P2-5 correction: block/suspend classification and side-effect failures', async () => {
    const reset = async () => {
      await api(`/api/admin/users/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'unblock' } });
    };
    await reset();

    // Legacy/empty/undecryptable reasons must not become incorrect no-ops.
    for (const storedReason of [null, 'enc:v1:deadbeef']) {
      const db = new Database(DB_FILE);
      db.prepare('UPDATE users SET is_blocked = 1, blocked_reason = ? WHERE id = ?').run(storedReason, ids.recruiter);
      // Remove audit history so classification cannot rely on it.
      db.prepare("DELETE FROM admin_actions WHERE target_type = 'user' AND target_id = ?").run(ids.recruiter);
      db.close();

      const blockAgain = await api(`/api/admin/users/${ids.recruiter}`, {
        method: 'PATCH',
        cookie: cookies.admin,
        body: { action: 'block', reason: 'Fresh block reason' }
      });
      assert.equal(blockAgain.status, 200);
      assert.notEqual(blockAgain.json.changed, false);

      const suspendAgain = await api(`/api/admin/users/${ids.recruiter}`, {
        method: 'PATCH',
        cookie: cookies.admin,
        body: { action: 'suspend', reason: 'Fresh suspend reason' }
      });
      assert.equal(suspendAgain.status, 200);
      assert.notEqual(suspendAgain.json.changed, false);
    }

    // Block -> Suspend and Suspend -> Block remain real transitions.
    await reset();
    const firstBlock = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Transition block' }
    });
    assert.equal(firstBlock.status, 200);
    const toSuspended = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'suspend', reason: 'Transition suspend' }
    });
    assert.equal(toSuspended.status, 200);
    assert.notEqual(toSuspended.json.changed, false);
    const toBlocked = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Transition block two' }
    });
    assert.equal(toBlocked.status, 200);
    assert.notEqual(toBlocked.json.changed, false);

    // Repeating Block with a different reason updates the reason.
    await reset();
    const original = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Original reason' }
    });
    assert.equal(original.status, 200);
    const changed = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Changed reason' }
    });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.json.changed, false);
    const listed = await api(`/api/admin/users?search=${encodeURIComponent(EMAILS.recruiter)}`, { cookie: cookies.admin });
    const row = listed.json.users.find((item) => item.id === ids.recruiter);
    assert.equal(row.blockedReason, 'Changed reason');

    // Repeating the exact action stays a no-op.
    const repeated = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Changed reason' }
    });
    assert.equal(repeated.status, 200);
    assert.equal(repeated.json.changed, false);

    // Two concurrent identical block requests produce one transition.
    await reset();
    const blockAuditBefore = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare("SELECT COUNT(*) AS c FROM admin_actions WHERE target_type = 'user' AND target_id = ?").get(ids.recruiter);
      db.close();
      return row.c;
    })();
    const blockNotificationBefore = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(ids.recruiter);
      db.close();
      return row.c;
    })();
    const concurrentBlocks = await Promise.all([
      api(`/api/admin/users/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'block', reason: 'Concurrent block' } }),
      api(`/api/admin/users/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'block', reason: 'Concurrent block' } })
    ]);
    assert.ok(concurrentBlocks.every((result) => result.status === 200), concurrentBlocks.map((result) => result.text).join('\n'));
    assert.equal(concurrentBlocks.filter((result) => result.json.changed === false).length, 1);
    const blockAuditAfter = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare("SELECT COUNT(*) AS c FROM admin_actions WHERE target_type = 'user' AND target_id = ?").get(ids.recruiter);
      db.close();
      return row.c;
    })();
    const blockNotificationAfter = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(ids.recruiter);
      db.close();
      return row.c;
    })();
    assert.equal(blockAuditAfter, blockAuditBefore + 1);
    assert.equal(blockNotificationAfter, blockNotificationBefore + 1);

    // Two concurrent identical suspend requests produce one transition.
    await reset();
    await api(`/api/admin/users/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'block', reason: 'Concurrent suspend seed' } });
    const suspendAuditBefore = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare("SELECT COUNT(*) AS c FROM admin_actions WHERE target_type = 'user' AND target_id = ?").get(ids.recruiter);
      db.close();
      return row.c;
    })();
    const suspendNotificationBefore = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(ids.recruiter);
      db.close();
      return row.c;
    })();
    const concurrentSuspends = await Promise.all([
      api(`/api/admin/users/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'suspend', reason: 'Concurrent suspend' } }),
      api(`/api/admin/users/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'suspend', reason: 'Concurrent suspend' } })
    ]);
    assert.ok(concurrentSuspends.every((result) => result.status === 200), concurrentSuspends.map((result) => result.text).join('\n'));
    assert.equal(concurrentSuspends.filter((result) => result.json.changed === false).length, 1);
    const suspendAuditAfter = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare("SELECT COUNT(*) AS c FROM admin_actions WHERE target_type = 'user' AND target_id = ?").get(ids.recruiter);
      db.close();
      return row.c;
    })();
    const suspendNotificationAfter = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(ids.recruiter);
      db.close();
      return row.c;
    })();
    assert.equal(suspendAuditAfter, suspendAuditBefore + 1);
    assert.equal(suspendNotificationAfter, suspendNotificationBefore + 1);

    // Two concurrent identical job-permission decisions produce one transition.
    await api(`/api/admin/users/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'unblock' } });
    await api(`/api/admin/job-permissions/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'reject' } });
    const concurrentPermissionAuditBefore = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare("SELECT COUNT(*) AS c FROM admin_actions WHERE target_type = 'user' AND target_id = ?").get(ids.recruiter);
      db.close();
      return row.c;
    })();
    const concurrentPermissionNotificationBefore = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(ids.recruiter);
      db.close();
      return row.c;
    })();
    const concurrentPermissions = await Promise.all([
      api(`/api/admin/job-permissions/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'approve', jobLimit: 4 } }),
      api(`/api/admin/job-permissions/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'approve', jobLimit: 4 } })
    ]);
    assert.ok(concurrentPermissions.every((result) => result.status === 200), concurrentPermissions.map((result) => result.text).join('\n'));
    assert.equal(concurrentPermissions.filter((result) => result.json.changed === false).length, 1);
    const permissionAuditAfter = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare("SELECT COUNT(*) AS c FROM admin_actions WHERE target_type = 'user' AND target_id = ?").get(ids.recruiter);
      db.close();
      return row.c;
    })();
    const permissionNotificationAfter = (() => {
      const db = new Database(DB_FILE);
      const row = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(ids.recruiter);
      db.close();
      return row.c;
    })();
    assert.equal(permissionAuditAfter, concurrentPermissionAuditBefore + 1);
    assert.equal(permissionNotificationAfter, concurrentPermissionNotificationBefore + 1);

    // A failed notification side effect does not turn a successful state change into HTTP 500.
    await reset();
    const db = new Database(DB_FILE);
    db.exec('DROP TABLE notifications');
    db.close();
    const failedSideEffect = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Side effect failure test' }
    });
    assert.equal(failedSideEffect.status, 200);
    assert.equal(failedSideEffect.json.partial, true);
    assert.ok(Array.isArray(failedSideEffect.json.failedSideEffects));
    assert.ok(failedSideEffect.json.failedSideEffects.includes('notification'));
    assert.equal(failedSideEffect.json.user.isBlocked, true);

    // A failed audit write rolls back the user state update.
    await reset();
    const userAuditCount = () => {
      const db = new Database(DB_FILE);
      const row = db.prepare("SELECT COUNT(*) AS c FROM admin_actions WHERE target_type = 'user' AND target_id = ?").get(ids.recruiter);
      db.close();
      return row.c;
    };
    const userBlockedState = () => {
      const db = new Database(DB_FILE);
      const row = db.prepare('SELECT is_blocked FROM users WHERE id = ?').get(ids.recruiter);
      db.close();
      return Boolean(row.is_blocked);
    };
    const userAuditBefore = userAuditCount();
    const triggerDb = new Database(DB_FILE);
    triggerDb.exec("CREATE TRIGGER fail_admin_audit_insert BEFORE INSERT ON admin_actions BEGIN SELECT RAISE(ABORT, 'forced audit failure'); END;");
    triggerDb.close();
    const failedUserAudit = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Audit failure test' }
    });
    assert.equal(failedUserAudit.status, 500);
    assert.equal(userBlockedState(), false);
    assert.equal(userAuditCount(), userAuditBefore);
    const cleanupTrigger = new Database(DB_FILE);
    cleanupTrigger.exec('DROP TRIGGER fail_admin_audit_insert');
    cleanupTrigger.close();
    const retriedUserAudit = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Audit failure test' }
    });
    assert.equal(retriedUserAudit.status, 200);

    // A failed audit write rolls back the job-permission state update.
    await api(`/api/admin/users/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'unblock' } });
    await api(`/api/admin/job-permissions/${ids.recruiter}`, { method: 'PATCH', cookie: cookies.admin, body: { action: 'approve', jobLimit: 2 } });
    const permissionStatus = () => {
      const db = new Database(DB_FILE);
      const row = db.prepare('SELECT status FROM job_permissions WHERE user_id = ?').get(ids.recruiter);
      db.close();
      return row ? row.status : null;
    };
    const permissionAuditCount = () => {
      const db = new Database(DB_FILE);
      const row = db.prepare("SELECT COUNT(*) AS c FROM admin_actions WHERE target_type = 'user' AND target_id = ?").get(ids.recruiter);
      db.close();
      return row.c;
    };
    const permissionAuditBefore = permissionAuditCount();
    const permissionStatusBefore = permissionStatus();
    const permissionTriggerDb = new Database(DB_FILE);
    permissionTriggerDb.exec("CREATE TRIGGER fail_admin_audit_insert BEFORE INSERT ON admin_actions BEGIN SELECT RAISE(ABORT, 'forced audit failure'); END;");
    permissionTriggerDb.close();
    const failedPermissionAudit = await api(`/api/admin/job-permissions/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'reject' }
    });
    assert.equal(failedPermissionAudit.status, 500);
    assert.equal(permissionStatus(), permissionStatusBefore);
    assert.equal(permissionAuditCount(), permissionAuditBefore);
    const permissionCleanupDb = new Database(DB_FILE);
    permissionCleanupDb.exec('DROP TRIGGER fail_admin_audit_insert');
    permissionCleanupDb.close();
    const retriedPermissionAudit = await api(`/api/admin/job-permissions/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'reject' }
    });
    assert.equal(retriedPermissionAudit.status, 200);

    await reset();
  });

  await t.test('G2: directory privacy for private accounts', async () => {
    const notificationDb2 = new Database(DB_FILE);
    notificationDb2.exec('CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, actor_id INTEGER, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT, link TEXT, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
    notificationDb2.exec('CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id, is_read, created_at DESC)');
    try { notificationDb2.exec('ALTER TABLE notifications ADD COLUMN read_at TEXT'); } catch (e) {}
    notificationDb2.close();

    cookies.company = await login(EMAILS.company);
    await api(`/api/connections/${ids.student}`, { method: 'DELETE', cookie: cookies.company });

    // Give the student a complete set of protected directory attributes.
    const directoryProfile = await api('/api/profile', {
      method: 'PATCH',
      cookie: cookies.student,
      body: {
        profession: 'vision_technician',
        qualifications: ['Vision Technician'],
        workplaceType: 'vision_center',
        organizationName: 'Directory Vision Center',
        workState: 'Maharashtra',
        workDistrict: 'Pune District',
        workCity: 'Pune',
        state: 'Maharashtra',
        district: 'Pune District',
        city: 'Pune'
      }
    });
    assert.equal(directoryProfile.status, 200, directoryProfile.text);

    // Ensure the student account is private and connected to Optician.
    const privacy = await api('/api/profile/privacy', {
      method: 'PATCH',
      cookie: cookies.student,
      body: { isPrivate: true }
    });
    assert.equal(privacy.status, 200);

    await api(`/api/connections/${ids.student}`, { method: 'DELETE', cookie: cookies.optician });
    const connectionRequest = await api(`/api/connections/${ids.student}/request`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.ok(connectionRequest.status === 201 || connectionRequest.status === 200);
    if (connectionRequest.status === 201) {
      const accept = await api(`/api/connections/${ids.optician}/respond`, {
        method: 'POST',
        cookie: cookies.student,
        body: { action: 'accept' }
      });
      assert.equal(accept.status, 200);
    }

    // Pending requester.
    await api(`/api/connections/${ids.student}`, { method: 'DELETE', cookie: cookies.shop_owner });
    const pendingRequest = await api(`/api/connections/${ids.student}/request`, {
      method: 'POST',
      cookie: cookies.shop_owner,
      body: {}
    });
    assert.ok(pendingRequest.status === 201 || pendingRequest.status === 200);

    async function directory(cookie, query = '') {
      const response = await api(`/api/directory${query}`, { cookie });
      assert.equal(response.status, 200);
      return response.json.results;
    }

    function studentResult(results) {
      return results.find((item) => item.id === ids.student);
    }

    const restrictedFieldsHidden = (result) => {
      assert.ok(result);
      assert.equal(result.profession, '');
      assert.deepEqual(result.qualifications, []);
      assert.equal(result.workplaceLabel, '');
      assert.equal(result.organizationName, '');
      assert.equal(result.city, '');
      assert.equal(result.district, '');
      assert.equal(result.state, '');
      assert.ok(result.name);
    };

    const directorySensitiveKeys = [
      'email',
      'phone',
      'headline',
      'bio',
      'skills',
      'experience',
      'education',
      'website',
      'companySize',
      'founded',
      'professional',
      'verifiedProfession',
      'verifiedProfessionLabel',
      'trainerApproved',
      'isPrivate',
      'canViewFull'
    ];
    const sensitiveKeysAbsent = (results) => {
      for (const result of results) {
        for (const key of directorySensitiveKeys) {
          assert.ok(!(key in result), `directory result must not expose ${key}`);
        }
      }
    };

    const protectedQueries = [
      '?profession=vision_technician',
      `?qualification=${encodeURIComponent('Vision Technician')}`,
      '?workplaceType=vision_center',
      `?state=${encodeURIComponent('Maharashtra')}`,
      `?district=${encodeURIComponent('Pune District')}`,
      '?city=Pune'
    ];
    const combinedProtectedQueries = [
      '?profession=vision_technician&city=Pune',
      `?workplaceType=vision_center&district=${encodeURIComponent('Pune District')}`,
      `?state=${encodeURIComponent('Maharashtra')}&city=Pune&profession=vision_technician`,
      `?qualification=${encodeURIComponent('%')}`,
      `?qualification=${encodeURIComponent('%')}&city=Pune`
    ];
    const locationSearches = ['?q=Pune', '?q=pune', `?q=${encodeURIComponent('Pune District')}`];

    const nonConnectionResults = await directory(cookies.company);
    sensitiveKeysAbsent(nonConnectionResults);
    restrictedFieldsHidden(studentResult(nonConnectionResults));
    const resultNames = nonConnectionResults.map((item) => item.name);
    assert.deepEqual(
      resultNames,
      [...resultNames].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    );
    assert.ok(nonConnectionResults.length <= 60);

    const pendingResults = await directory(cookies.shop_owner);
    sensitiveKeysAbsent(pendingResults);
    restrictedFieldsHidden(studentResult(pendingResults));

    // Empty filters remain ignored and keep the unfiltered private-member view.
    const emptyFilters = await directory(
      cookies.company,
      '?profession=&qualification=&workplaceType=&state=&district=&city=&q='
    );
    sensitiveKeysAbsent(emptyFilters);
    restrictedFieldsHidden(studentResult(emptyFilters));

    // Oversized filter values are still handled without an error.
    const oversizedFilter = await api(`/api/directory?profession=${'x'.repeat(100)}`, {
      cookie: cookies.company
    });
    assert.equal(oversizedFilter.status, 200);
    assert.ok(Array.isArray(oversizedFilter.json.results));

    // Non-connections cannot infer private attributes through protected filters.
    for (const query of protectedQueries) {
      const filtered = await directory(cookies.company, query);
      assert.ok(
        !filtered.some((item) => item.id === ids.student),
        `non-connection must not find private member with ${query}`
      );
    }

    // Pending requesters are treated as non-connections.
    for (const query of protectedQueries) {
      const filtered = await directory(cookies.shop_owner, query);
      assert.ok(
        !filtered.some((item) => item.id === ids.student),
        `pending requester must not find private member with ${query}`
      );
    }

    // Combined and wildcard protected filters do not bypass the privacy guard.
    for (const query of combinedProtectedQueries) {
      const nonConnectionFiltered = await directory(cookies.company, query);
      assert.ok(
        !nonConnectionFiltered.some((item) => item.id === ids.student),
        `non-connection must not find private member with combined or wildcard filter ${query}`
      );
      const pendingFiltered = await directory(cookies.shop_owner, query);
      assert.ok(
        !pendingFiltered.some((item) => item.id === ids.student),
        `pending requester must not find private member with combined or wildcard filter ${query}`
      );
    }

    // Name search stays available but still hides restricted fields.
    const nameSearch = await directory(cookies.company, `?q=${encodeURIComponent('Sam Student')}`);
    restrictedFieldsHidden(studentResult(nameSearch));

    // Private locations do not match q search for non-connections or pending requesters.
    for (const query of locationSearches) {
      const nonConnectionSearch = await directory(cookies.company, query);
      assert.ok(!nonConnectionSearch.some((item) => item.id === ids.student));
      const pendingSearch = await directory(cookies.shop_owner, query);
      assert.ok(!pendingSearch.some((item) => item.id === ids.student));
    }

    // Public member search still works and remains case-insensitive.
    const lower = await directory(cookies.company, '?q=pune');
    const upper = await directory(cookies.company, '?q=PUNE');
    assert.ok(lower.some((item) => item.id === ids.optical_technician));
    assert.deepEqual(
      lower.map((item) => item.id),
      upper.map((item) => item.id)
    );

    // Owner, administrator and accepted connection can filter and search private attributes.
    const allowedViewers = [
      ['accepted connection', cookies.optician],
      ['owner', cookies.student],
      ['admin', cookies.admin]
    ];
    for (const [label, cookie] of allowedViewers) {
      for (const query of [...protectedQueries, ...combinedProtectedQueries, ...locationSearches]) {
        const results = await directory(cookie, query);
        const result = studentResult(results);
        assert.ok(result, `${label} must find private member with ${query}`);
        assert.ok(result.profession.length > 0);
      }
    }

    const connectedResults = await directory(cookies.optician);
    sensitiveKeysAbsent(connectedResults);
    const connectedStudent = studentResult(connectedResults);
    assert.ok(connectedStudent.profession.length > 0);
    assert.equal(connectedStudent.relation, 'connected');

    const ownerResults = await directory(cookies.student);
    const ownerStudent = studentResult(ownerResults);
    assert.ok(ownerStudent.profession.length > 0);

    const adminResults = await directory(cookies.admin);
    const adminStudent = studentResult(adminResults);
    assert.ok(adminStudent.profession.length > 0);
    sensitiveKeysAbsent(adminResults);

    // Blocked accounts remain excluded.
    const block = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Directory test' }
    });
    assert.equal(block.status, 200);
    const afterBlock = await directory(cookies.student);
    assert.ok(!afterBlock.some((item) => item.id === ids.recruiter));
    const unblock = await api(`/api/admin/users/${ids.recruiter}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    assert.equal(unblock.status, 200);

    // Public account retains full directory visibility, filters and location search.
    const publicStudent = await api('/api/profile/privacy', {
      method: 'PATCH',
      cookie: cookies.student,
      body: { isPrivate: false }
    });
    assert.equal(publicStudent.status, 200);
    const publicResults = await directory(cookies.company);
    sensitiveKeysAbsent(publicResults);
    const publicResult = studentResult(publicResults);
    assert.ok(publicResult.profession.length > 0);
    for (const query of [...protectedQueries, ...locationSearches]) {
      const results = await directory(cookies.company, query);
      const result = studentResult(results);
      assert.ok(result, `public member must match ${query}`);
      assert.ok(result.profession.length > 0);
    }
  });

  await t.test('G2b: directory pagination', async () => {
    const pageOne = await api('/api/directory?limit=2&offset=0', { cookie: cookies.company });
    assert.equal(pageOne.status, 200);
    assert.equal(pageOne.json.limit, 2);
    assert.equal(pageOne.json.offset, 0);
    assert.ok(Array.isArray(pageOne.json.results));
    assert.ok(pageOne.json.results.length <= 2);
    assert.equal(pageOne.json.results.length, Math.min(2, pageOne.json.total));

    const all = await api('/api/directory?limit=100&offset=0', { cookie: cookies.company });
    assert.equal(all.status, 200);
    assert.equal(all.json.total, pageOne.json.total);
    assert.ok(all.json.results.length <= all.json.total);

    const pageTwo = await api('/api/directory?limit=2&offset=2', { cookie: cookies.company });
    assert.equal(pageTwo.status, 200);
    assert.equal(pageTwo.json.offset, 2);
    const firstIds = new Set(pageOne.json.results.map((item) => item.id));
    assert.ok(!pageTwo.json.results.some((item) => firstIds.has(item.id)));

    const beyondEnd = await api('/api/directory?limit=2&offset=' + (all.json.total + 5), {
      cookie: cookies.company
    });
    assert.equal(beyondEnd.status, 200);
    assert.equal(beyondEnd.json.results.length, 0);

    const invalid = await api('/api/directory?limit=0&offset=-3', { cookie: cookies.company });
    assert.equal(invalid.status, 200);
    assert.equal(invalid.json.limit, 60);
    assert.equal(invalid.json.offset, 0);

    const emptyFilter = await api('/api/directory?profession=directory-pagination-no-match&limit=5', {
      cookie: cookies.company
    });
    assert.equal(emptyFilter.status, 200);
    assert.equal(emptyFilter.json.total, 0);
    assert.equal(emptyFilter.json.results.length, 0);

    await api('/api/profile/privacy', {
      method: 'PATCH',
      cookie: cookies.student,
      body: { isPrivate: true }
    });

    const nonConnectionFiltered = await api('/api/directory?profession=vision_technician&limit=100', {
      cookie: cookies.company
    });
    assert.equal(nonConnectionFiltered.status, 200);
    assert.ok(!nonConnectionFiltered.json.results.some((item) => item.id === ids.student));
    assert.equal(nonConnectionFiltered.json.total, nonConnectionFiltered.json.results.length);

    const connectedFiltered = await api('/api/directory?profession=vision_technician&limit=100', {
      cookie: cookies.optician
    });
    assert.equal(connectedFiltered.status, 200);
    assert.ok(connectedFiltered.json.results.some((item) => item.id === ids.student));
    assert.ok(connectedFiltered.json.total > 0);

    await api('/api/profile/privacy', {
      method: 'PATCH',
      cookie: cookies.student,
      body: { isPrivate: false }
    });

    const oneAtATime = await api('/api/directory?limit=1&offset=0', { cookie: cookies.company });
    assert.equal(oneAtATime.status, 200);
    if (oneAtATime.json.total > 1) {
      const second = await api('/api/directory?limit=1&offset=1', { cookie: cookies.company });
      assert.equal(second.status, 200);
      assert.notEqual(second.json.results[0].id, oneAtATime.json.results[0].id);
    }
  });

  await t.test('G2c: private profile hidden fields stay private in network search and profiles', async () => {
    const profileUpdate = await api('/api/profile', {
      method: 'PATCH',
      cookie: cookies.student,
      body: {
        headline: 'Private Headline Token',
        bio: 'Private Bio Token',
        skills: 'Private Skill Token',
        location: 'Private Location Token',
        organizationName: 'Private Org Token',
        phone: '+91 90000 00009',
        experience: 'Private Experience Token',
        education: 'Private Education Token',
        website: 'https://private.example.test/profile',
        companySize: 'Private Company Size Token',
        founded: '1999',
        profilePicture: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMB/ax6xQAAAABJRU5ErkJggg=='
      }
    });
    assert.equal(profileUpdate.status, 200, profileUpdate.text);

    const privacy = await api('/api/profile/privacy', {
      method: 'PATCH',
      cookie: cookies.student,
      body: { isPrivate: true }
    });
    assert.equal(privacy.status, 200);

    // Give the private member an administrator-verified profession and trainer approval.
    const verified = await api(`/api/admin/users/${ids.student}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'verify_profession', profession: 'vision_technician' }
    });
    assert.equal(verified.status, 200, verified.text);
    const trainerDb = new Database(DB_FILE);
    trainerDb.prepare('UPDATE users SET trainer_approved = 1 WHERE id = ?').run(ids.student);
    trainerDb.close();

    // Non-connection (company), accepted connection (optician), pending requester (shop owner).
    await api(`/api/connections/${ids.student}`, { method: 'DELETE', cookie: cookies.company });
    await api(`/api/connections/${ids.student}`, { method: 'DELETE', cookie: cookies.optician });
    const connectionRequest = await api(`/api/connections/${ids.student}/request`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.ok(connectionRequest.status === 201 || connectionRequest.status === 200);
    if (connectionRequest.status === 201) {
      const accept = await api(`/api/connections/${ids.optician}/respond`, {
        method: 'POST',
        cookie: cookies.student,
        body: { action: 'accept' }
      });
      assert.equal(accept.status, 200);
    }
    await api(`/api/connections/${ids.student}`, { method: 'DELETE', cookie: cookies.shop_owner });
    const pendingRequest = await api(`/api/connections/${ids.student}/request`, {
      method: 'POST',
      cookie: cookies.shop_owner,
      body: {}
    });
    assert.equal(pendingRequest.status, 201, pendingRequest.text);

    async function profileOf(cookie) {
      const response = await api(`/api/users/${ids.student}`, { cookie });
      assert.equal(response.status, 200, response.text);
      return response.json;
    }

    function hiddenProfile(data, expectedRelation) {
      const user = data.user;
      assert.equal(data.relation, expectedRelation);
      assert.equal(user.canViewFull, false);
      assert.equal(user.name, 'Sam Student');
      assert.equal(user.role, 'student');
      assert.equal(user.headline, '');
      assert.equal(user.bio, '');
      assert.equal(user.skills, '');
      assert.equal(user.location, '');
      assert.equal(user.organizationName, '');
      assert.equal(user.phone, '');
      assert.equal(user.experience, '');
      assert.equal(user.education, '');
      assert.equal(user.website, '');
      assert.equal(user.companySize, '');
      assert.equal(user.founded, '');
      assert.equal(user.professional, null);
      assert.equal(user.verifiedProfession, '');
      assert.equal(user.verifiedProfessionLabel, '');
      assert.equal(user.trainerApproved, false);
      assert.equal(user.email, '');
      assert.equal(user.profilePicture, '');
    }

    function fullProfile(data, canSeeEmail) {
      const user = data.user;
      assert.equal(user.canViewFull, true);
      assert.equal(user.headline, 'Private Headline Token');
      assert.equal(user.bio, 'Private Bio Token');
      assert.equal(user.skills, 'Private Skill Token');
      assert.equal(user.location, 'Private Location Token');
      assert.equal(user.organizationName, 'Private Org Token');
      assert.equal(user.phone, canSeeEmail ? '+91 90000 00009' : '');
      assert.equal(user.experience, 'Private Experience Token');
      assert.equal(user.education, 'Private Education Token');
      assert.equal(user.website, 'https://private.example.test/profile');
      assert.equal(user.companySize, 'Private Company Size Token');
      assert.equal(user.founded, '1999');
      assert.equal(user.professional.profession, 'vision_technician');
      assert.equal(user.verifiedProfession, 'vision_technician');
      assert.ok(user.verifiedProfessionLabel);
      assert.equal(user.trainerApproved, true);
      assert.equal(user.email, canSeeEmail ? EMAILS.student : '');
      assert.match(user.profilePicture, /^\/uploads\/avatars\//);
    }

    hiddenProfile(await profileOf(cookies.company), 'none');
    hiddenProfile(await profileOf(cookies.shop_owner), 'pending_out');
    fullProfile(await profileOf(cookies.optician), false);
    fullProfile(await profileOf(cookies.student), true);
    fullProfile(await profileOf(cookies.admin), true);

    async function networkPeople(cookie, query = '') {
      const response = await api(`/api/network${query}`, { cookie });
      assert.equal(response.status, 200, response.text);
      return response.json.people;
    }

    function networkStudent(people) {
      return people.find((person) => person.id === ids.student);
    }

    function hiddenNetworkPerson(person, expectedStatus) {
      assert.ok(person);
      assert.equal(person.connectionStatus, expectedStatus);
      assert.equal(person.canViewFull, false);
      assert.equal(person.name, 'Sam Student');
      assert.equal(person.headline, '');
      assert.equal(person.bio, '');
      assert.equal(person.skills, '');
      assert.equal(person.experience, '');
      assert.equal(person.location, '');
      assert.equal(person.education, '');
      assert.equal(person.website, '');
      assert.equal(person.organizationName, '');
      assert.equal(person.companySize, '');
      assert.equal(person.founded, '');
      assert.equal(person.phone, '');
      assert.equal(person.professional, null);
      assert.equal(person.verifiedProfession, '');
      assert.equal(person.verifiedProfessionLabel, '');
      assert.equal(person.trainerApproved, false);
      assert.equal(person.email, '');
      assert.equal(person.profilePicture, '');
    }

    // Full hidden-field matrix for non-connection and outgoing pending views.
    hiddenNetworkPerson(networkStudent(await networkPeople(cookies.company)), 'none');
    hiddenNetworkPerson(networkStudent(await networkPeople(cookies.shop_owner)), 'pending_out');

    // Reverse pending direction: student requests company, so company sees pending_in.
    const reverseRequest = await api(`/api/connections/${ids.company}/request`, {
      method: 'POST',
      cookie: cookies.student,
      body: {}
    });
    assert.ok(reverseRequest.status === 201 || reverseRequest.status === 200, reverseRequest.text);
    hiddenProfile(await profileOf(cookies.company), 'pending_in');
    hiddenNetworkPerson(networkStudent(await networkPeople(cookies.company)), 'pending_in');

    const hiddenTokens = [
      'Private Bio Token',
      'Private Skill Token',
      'Private Location Token',
      'Private Org Token',
      'Private Experience Token',
      'Private Education Token',
      'Private Company Size Token',
      'https://private.example.test/profile'
    ];

    // Hidden fields do not reveal a private member to non-connections or pending requesters.
    for (const cookie of [cookies.company, cookies.shop_owner]) {
      for (const token of hiddenTokens) {
        const people = await networkPeople(cookie, `?search=${encodeURIComponent(token)}`);
        assert.ok(!networkStudent(people), `hidden field token must not match: ${token}`);
      }
    }

    // Name search and role search/filter keep working for private members.
    const nameResults = await networkPeople(cookies.company, `?search=${encodeURIComponent('Sam Student')}`);
    assert.ok(networkStudent(nameResults));
    assert.equal(networkStudent(nameResults).bio, '');
    const roleSearch = await networkPeople(cookies.company, '?search=student');
    assert.ok(networkStudent(roleSearch), 'role search must still match a private member');
    const roleFilter = await networkPeople(cookies.company, '?role=student');
    assert.ok(networkStudent(roleFilter), 'role filter must still match a private member');

    // Connected members and administrators can search hidden fields.
    for (const cookie of [cookies.optician, cookies.admin]) {
      const match = networkStudent(
        await networkPeople(cookie, `?search=${encodeURIComponent('Private Location Token')}`)
      );
      assert.ok(match, 'allowed viewer must find private member by hidden location');
      assert.equal(match.bio, 'Private Bio Token');
      assert.equal(match.location, 'Private Location Token');
      assert.equal(match.verifiedProfession, 'vision_technician');
      assert.equal(match.trainerApproved, true);
    }

    await api(`/api/connections/${ids.company}`, { method: 'DELETE', cookie: cookies.student });
    const restoreProfile = await api('/api/profile', {
      method: 'PATCH',
      cookie: cookies.student,
      body: {
        phone: '',
        experience: '',
        education: '',
        website: '',
        companySize: '',
        founded: ''
      }
    });
    assert.equal(restoreProfile.status, 200, restoreProfile.text);
    await api('/api/profile/privacy', {
      method: 'PATCH',
      cookie: cookies.student,
      body: { isPrivate: false }
    });
    const cleanupDb = new Database(DB_FILE);
    cleanupDb.prepare('UPDATE users SET trainer_approved = 0 WHERE id = ?').run(ids.student);
    cleanupDb.close();
  });

  await t.test('G2d: Discover People name search includes role-only accounts', async () => {
    const roleOnlyCases = [
      { id: ids.optician, name: 'Oscar Optician' },
      { id: ids.trainer, name: 'Tara Trainer' },
      { id: ids.recruiter, name: 'Rita Recruiter' }
    ];

    for (const item of roleOnlyCases) {
      const response = await api(`/api/directory?q=${encodeURIComponent(item.name)}`, {
        cookie: cookies.company
      });
      assert.equal(response.status, 200, response.text);
      assert.ok(
        response.json.results.some((result) => result.name === item.name),
        `${item.name} should be found by name`
      );
    }

    const recruiterId = ids.recruiter;

    const adminResponse = await api(
      `/api/directory?q=${encodeURIComponent('Platform Administrator')}`,
      { cookie: cookies.company }
    );
    assert.equal(adminResponse.status, 200, adminResponse.text);
    assert.ok(
      !adminResponse.json.results.some(
        (item) => item.name === 'Platform Administrator'
      ),
      'administrator accounts must stay excluded'
    );

    const blockResponse = await api(`/api/admin/users/${recruiterId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'G2d blocked account' }
    });
    assert.equal(blockResponse.status, 200, blockResponse.text);
    const blockedResponse = await api(
      `/api/directory?q=${encodeURIComponent('Rita Recruiter')}`,
      { cookie: cookies.company }
    );
    assert.equal(blockedResponse.status, 200, blockedResponse.text);
    assert.ok(
      !blockedResponse.json.results.some((item) => item.id === recruiterId),
      'blocked accounts must stay excluded'
    );
    const unblockResponse = await api(`/api/admin/users/${recruiterId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'unblock' }
    });
    assert.equal(unblockResponse.status, 200, unblockResponse.text);
  });

  await t.test('profile page renders the private-account notice only for hidden profiles', async () => {
    const source = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app-profile.js'), 'utf8');

    function makeProfile(canViewFull) {
      return {
        id: 99,
        name: 'Sam Student',
        role: 'student',
        roleLabel: 'Student',
        email: '',
        phone: '',
        headline: '',
        bio: '',
        skills: '',
        experience: '',
        location: '',
        education: '',
        website: '',
        organizationName: '',
        companySize: '',
        founded: '',
        profilePicture: '',
        isAdmin: false,
        isPrivate: !canViewFull,
        isOrganization: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        connectionCount: 1,
        postCount: 2,
        canViewFull
      };
    }

    async function renderProfile(canViewFull) {
      let html = '';
      let feedOptions = null;
      const App = {
        pages: {},
        state: { user: { id: 1 } },
        api: async (pathname) => {
          if (pathname === '/api/users/99') {
            return { user: makeProfile(canViewFull), relation: 'none', isSelf: false };
          }
          return { jobs: [], counts: {} };
        },
        loading() {},
        render(markup) {
          html = markup;
        },
        loadFeed: async (_node, options) => {
          feedOptions = options;
        },
        esc(value) {
          return String(value ?? '');
        },
        escAttr(value) {
          return String(value ?? '');
        },
        avatar() {
          return '';
        },
        fullDate() {
          return 'Today';
        }
      };
      const document = {
        title: '',
        querySelector() {
          return null;
        }
      };
      const window = { OCApp: App, location: { replace() {} } };
      vm.runInNewContext(source, { window, document, console, URL, setTimeout, clearTimeout });
      await App.pages.profile({ params: { id: '99' } });
      return { html, feedOptions };
    }

    const hidden = await renderProfile(false);
    assert.ok(hidden.html.includes('data-private-notice'));
    assert.ok(hidden.html.includes('aria-labelledby="privateAccountNoticeTitle"'));
    assert.ok(!hidden.html.includes('role="status"'));
    assert.ok(hidden.html.includes('>Private account</h2>'));
    assert.ok(hidden.html.includes('This member keeps their full profile private. Connect with them to see more details.'));
    assert.ok(hidden.html.includes('data-profile-connect="99"'));
    assert.ok(hidden.html.includes('data-profile-report="99"'));
    assert.ok(hidden.html.includes('Profile details are shared with connections only.'));
    assert.ok(!hidden.html.includes('This member has not added a bio yet.'));
    assert.equal(hidden.feedOptions.emptyText, 'Activity is shared with connections only.');
    assert.equal(hidden.feedOptions.emptyHelp, '');
    assert.ok(!hidden.html.includes('Posts from this member will appear here.'));

    const full = await renderProfile(true);
    assert.ok(!full.html.includes('data-private-notice'));
    assert.ok(full.html.includes('data-profile-connect="99"'));
    assert.ok(full.html.includes('data-profile-report="99"'));
    assert.ok(full.html.includes('This member has not added a bio yet.'));
    assert.equal(full.feedOptions.emptyText, 'No activity yet');
    assert.equal(full.feedOptions.emptyHelp, undefined);
    const homeSource = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app-home.js'), 'utf8');
    assert.ok(homeSource.includes('emptyHelp !== undefined'));
    assert.ok(homeSource.includes("'Posts from this member will appear here.'"));
  });

  await t.test('real feed empty states keep private helper text hidden and default helper text intact', async () => {
    function makeNode() {
      return {
        innerHTML: '',
        textContent: '',
        hidden: false,
        disabled: false,
        style: {},
        dataset: {},
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        addEventListener() {},
        removeEventListener() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        insertAdjacentHTML() {},
        getAttribute() { return null; },
        setAttribute() {},
        removeAttribute() {},
        closest() { return null; },
        remove() {},
        focus() {},
        scrollIntoView() {}
      };
    }

    async function renderWithRealApp(apiResponder, page) {
      const appView = makeNode();
      const modalRoot = makeNode();
      const toastStack = makeNode();
      const feedNode = makeNode();
      const nodes = new Map([
        ['appView', appView],
        ['modalRoot', modalRoot],
        ['toastStack', toastStack]
      ]);
      const documentStub = {
        readyState: 'loading',
        hidden: false,
        title: '',
        documentElement: { style: {} },
        body: makeNode(),
        getElementById(id) { return nodes.get(id) || null; },
        querySelector(selector) { return selector === '[data-feed]' ? feedNode : null; },
        querySelectorAll() { return []; },
        addEventListener() {},
        removeEventListener() {},
        createElement() { return makeNode(); }
      };
      const windowStub = {
        location: { pathname: '/', search: '', hash: '', origin: 'http://127.0.0.1', replace() {}, assign() {}, reload() {} },
        history: { pushState() {} },
        addEventListener() {},
        scrollTo() {},
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        OC: {
          firstName: (name) => String(name || '').split(' ')[0],
          initials: (name) => String(name || '').slice(0, 2),
          api: apiResponder
        },
        getComputedStyle() { return { getPropertyValue() { return ''; } }; }
      };
      const sandbox = {
        window: windowStub,
        document: documentStub,
        console,
        URL,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        navigator: {},
        requestAnimationFrame: (callback) => setTimeout(callback, 0)
      };
      const context = vm.createContext(sandbox);
      for (const file of ['app-core.js', 'app-home.js', 'app-profile.js']) {
        vm.runInContext(
          fs.readFileSync(path.join(ROOT, 'public', 'js', file), 'utf8'),
          context,
          { filename: file }
        );
      }
      const App = windowStub.OCApp;
      await page(App);
      return { appView, feedNode };
    }

    function makeProfile({ canViewFull, role = 'student', roleLabel = 'Student' }) {
      return {
        id: 99,
        name: 'Sam Student',
        role,
        roleLabel,
        email: '',
        phone: '',
        headline: '',
        bio: '',
        skills: '',
        experience: '',
        location: '',
        education: '',
        website: '',
        organizationName: '',
        companySize: '',
        founded: '',
        profilePicture: '',
        isAdmin: false,
        isPrivate: !canViewFull,
        isOrganization: role !== 'student',
        createdAt: '2026-01-01T00:00:00.000Z',
        connectionCount: 1,
        postCount: 2,
        canViewFull
      };
    }

    async function renderProfile(profile) {
      return renderWithRealApp(async (pathname) => {
        if (pathname === '/api/users/99') {
          return { user: profile, relation: 'none', isSelf: false };
        }
        if (pathname.startsWith('/api/jobs')) return { jobs: [] };
        if (pathname.startsWith('/api/posts')) return { posts: [], nextBefore: null };
        throw new Error(`Unexpected API call: ${pathname}`);
      }, async (App) => {
        await App.pages.profile({ params: { id: '99' } });
      });
    }

    const privateProfile = await renderProfile(makeProfile({ canViewFull: false }));
    assert.ok(privateProfile.feedNode.innerHTML.includes('<h2>Activity is shared with connections only.</h2>'));
    assert.ok(!privateProfile.feedNode.innerHTML.includes('Posts from this member will appear here.'));

    const fullProfile = await renderProfile(makeProfile({ canViewFull: true }));
    assert.ok(fullProfile.feedNode.innerHTML.includes('<h2>No activity yet</h2>'));
    assert.ok(fullProfile.feedNode.innerHTML.includes('<p>Posts from this member will appear here.</p>'));

    const home = await renderWithRealApp(async (pathname) => {
      if (pathname === '/api/network') return { people: [], counts: {} };
      if (pathname.startsWith('/api/jobs')) return { jobs: [] };
      if (pathname.startsWith('/api/posts')) return { posts: [], nextBefore: null };
      throw new Error(`Unexpected API call: ${pathname}`);
    }, async (App) => {
      await App.pages.home({ user: { id: 1, name: 'Sam Student', role: 'student', roleLabel: 'Student' } });
    });
    assert.ok(home.feedNode.innerHTML.includes('<h2>No posts yet</h2>'));
    assert.ok(home.feedNode.innerHTML.includes('<p>Be the first to share an update.</p>'));

    const privateOrganization = await renderProfile(
      makeProfile({ canViewFull: false, role: 'company', roleLabel: 'Optical Company' })
    );
    assert.ok(privateOrganization.feedNode.innerHTML.includes('<h2>Updates are shared with connections only.</h2>'));
    assert.ok(!privateOrganization.feedNode.innerHTML.includes('Posts from this member will appear here.'));

    const fullOrganization = await renderProfile(
      makeProfile({ canViewFull: true, role: 'company', roleLabel: 'Optical Company' })
    );
    assert.ok(fullOrganization.feedNode.innerHTML.includes('<h2>No updates yet</h2>'));
    assert.ok(fullOrganization.feedNode.innerHTML.includes('<p>Posts from this member will appear here.</p>'));
  });

  function createDirectoryHarness() {
    const elements = {};
    const createdButtons = [];
    function makeElement(id) {
      const listeners = {};
      return {
        id: id || '',
        innerHTML: '',
        textContent: '',
        value: '',
        disabled: false,
        style: {},
        listeners,
        addEventListener(type, handler) {
          listeners[type] = handler;
        },
        appendChild() {},
        insertAdjacentElement(_position, child) {
          createdButtons.push(child);
        }
      };
    }
    [
      'directoryFilters',
      'directoryResults',
      'directoryCount',
      'dirProfession',
      'dirQualification',
      'dirWorkplace',
      'dirStates'
    ].forEach((id) => {
      elements[id] = makeElement(id);
    });

    const document = {
      getElementById(id) {
        return elements[id] || null;
      },
      createElement() {
        return makeElement();
      }
    };

    const directoryCalls = [];
    const window = {
      OC: {
        api(pathname) {
          if (pathname === '/api/registration/options') {
            return Promise.resolve({
              professions: [{ id: 'optometrist', label: 'Optometrist', qualifications: [] }],
              workplaceTypes: [],
              states: []
            });
          }
          return new Promise((resolve, reject) => {
            directoryCalls.push({ pathname, resolve, reject });
          });
        }
      },
      setTimeout,
      clearTimeout
    };

    class FakeFormData {
      forEach() {}
    }

    const source = fs.readFileSync(path.join(ROOT, 'public', 'js', 'directory.js'), 'utf8');
    vm.runInNewContext(source, {
      window,
      document,
      console,
      setTimeout,
      clearTimeout,
      FormData: FakeFormData,
      URLSearchParams
    });

    return {
      elements,
      directoryCalls,
      get button() {
        return createdButtons[0];
      }
    };
  }

  function directoryItem(id, name) {
    return { id, name, qualifications: [], city: 'City' };
  }

  async function flushDirectory() {
    for (let i = 0; i < 5; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  await t.test('directory stale request protection is present and load more errors restore state', async () => {
    const ui = fs.readFileSync(path.join(ROOT, 'public', 'js', 'directory.js'), 'utf8');
    assert.ok(ui.includes('const id = ++requestId;'));
    assert.ok(ui.includes("if (id !== requestId) return 'stale';"));
    assert.ok(ui.includes('const outcome = await load(false);'));
    assert.ok(ui.includes("if (outcome === 'stale') return;"));
    assert.ok(ui.includes('async function loadMore'));

    const harness = createDirectoryHarness();
    const button = harness.button;
    await flushDirectory();
    assert.equal(harness.directoryCalls.length, 1);
    harness.directoryCalls[0].resolve({
      results: [directoryItem(1, 'First Person')],
      total: 3
    });
    await flushDirectory();
    assert.equal(button.textContent, 'Load more');
    assert.equal(button.disabled, false);
    assert.equal(button.style.display, '');

    const failedClick = button.listeners.click();
    assert.equal(button.disabled, true);
    assert.equal(button.textContent, 'Loading...');
    assert.equal(harness.directoryCalls.length, 2);
    harness.directoryCalls[1].reject(new Error('network fail'));
    await failedClick;
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Load more');
    assert.match(harness.elements.directoryResults.innerHTML, /Could not load the directory/);

    const retryClick = button.listeners.click();
    assert.equal(harness.directoryCalls.length, 3, 'loadingMore is reset after a failed load more');
    harness.directoryCalls[2].resolve({
      results: [directoryItem(2, 'Second Person')],
      total: 3
    });
    await retryClick;
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Load more');
    assert.match(harness.elements.directoryResults.innerHTML, /First Person/);
    assert.match(harness.elements.directoryResults.innerHTML, /Second Person/);
  });

  await t.test('stale failed load more cannot overwrite newer load more state', async () => {
    const harness = createDirectoryHarness();
    const button = harness.button;
    await flushDirectory();
    harness.directoryCalls[0].resolve({
      results: [directoryItem(1, 'First Person')],
      total: 3
    });
    await flushDirectory();

    const staleClick = button.listeners.click();
    assert.equal(button.disabled, true);
    assert.equal(button.textContent, 'Loading...');
    assert.equal(harness.directoryCalls.length, 2);

    harness.elements.directoryFilters.listeners.submit({ preventDefault() {} });
    await flushDirectory();
    assert.equal(harness.directoryCalls.length, 3);
    harness.directoryCalls[2].resolve({
      results: [directoryItem(1, 'First Person')],
      total: 3
    });
    await flushDirectory();
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Load more');

    const newerClick = button.listeners.click();
    assert.equal(button.disabled, true);
    assert.equal(button.textContent, 'Loading...');
    assert.equal(harness.directoryCalls.length, 4);

    harness.directoryCalls[1].reject(new Error('stale network fail'));
    await staleClick;
    assert.equal(button.disabled, true, 'stale failure must not enable the button');
    assert.equal(button.textContent, 'Loading...', 'stale failure must not change the button text');
    assert.doesNotMatch(harness.elements.directoryResults.innerHTML, /Could not load the directory/);

    harness.directoryCalls[3].resolve({
      results: [directoryItem(2, 'Second Person')],
      total: 3
    });
    await newerClick;
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Load more');
    assert.match(harness.elements.directoryResults.innerHTML, /Second Person/);
  });

  await t.test('directory cards render redacted private members with safe fallback text', async () => {
    const harness = createDirectoryHarness();
    await flushDirectory();
    assert.equal(harness.directoryCalls.length, 1);
    harness.directoryCalls[0].resolve({
      results: [
        {
          id: 99,
          name: 'Sam Student',
          role: 'student',
          profilePicture: '',
          profession: '',
          professionLabel: '',
          qualifications: [],
          workplaceLabel: '',
          organizationName: '',
          city: '',
          district: '',
          state: '',
          isSelf: false,
          relation: 'none'
        }
      ],
      total: 1
    });
    await flushDirectory();
    const html = harness.elements.directoryResults.innerHTML;
    assert.ok(html.includes('Sam Student'));
    assert.ok(html.includes('<p class="ec-role">Member</p>'));
    assert.ok(html.includes('Independent'));
    assert.ok(html.includes('Location not shared'));
    assert.ok(html.includes('View profile'));
    assert.doesNotMatch(html, /undefined|null|NaN/);
    assert.equal(harness.elements.directoryCount.textContent, '1 of 1 professional found');
  });

  await t.test('G6: reverse connection requests after decline', async () => {
    await api(`/api/connections/${ids.optician}`, { method: 'DELETE', cookie: cookies.student });
    await api(`/api/connections/${ids.student}`, { method: 'DELETE', cookie: cookies.optician });

    const requestAB = await api(`/api/connections/${ids.optician}/request`, {
      method: 'POST',
      cookie: cookies.student,
      body: {}
    });
    assert.equal(requestAB.status, 201);
    assert.equal(requestAB.json.status, 'pending_out');

    const decline = await api(`/api/connections/${ids.student}/respond`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { action: 'decline' }
    });
    assert.equal(decline.status, 200);
    assert.equal(decline.json.status, 'declined');

    const declinedNetwork = await api('/api/network', { cookie: cookies.student });
    assert.ok(declinedNetwork.status === 200);

    const baselineA = (await api('/api/network', { cookie: cookies.student })).json.counts;
    const baselineB = (await api('/api/network', { cookie: cookies.optician })).json.counts;

    const requestBA = await api(`/api/connections/${ids.student}/request`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(requestBA.status, 200);
    assert.equal(requestBA.json.status, 'pending_out');

    const networkA = await api('/api/network', { cookie: cookies.student });
    const networkB = await api('/api/network', { cookie: cookies.optician });
    const bForA = networkA.json.people.find((person) => person.id === ids.optician);
    const aForB = networkB.json.people.find((person) => person.id === ids.student);
    assert.equal(bForA.connectionStatus, 'pending_in');
    assert.equal(aForB.connectionStatus, 'pending_out');
    assert.equal(networkA.json.counts.incoming, baselineA.incoming + 1);
    assert.equal(networkB.json.counts.outgoing, baselineB.outgoing + 1);

    const db = new Database(DB_FILE);
    const row = db
      .prepare(
        `SELECT requester_id, receiver_id, status FROM connections
         WHERE (requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?)`
      )
      .get(ids.student, ids.optician, ids.optician, ids.student);
    assert.equal(row.requester_id, ids.optician);
    assert.equal(row.receiver_id, ids.student);
    assert.equal(row.status, 'pending');
    db.close();

    const noticesBeforeAccept = await api('/api/notifications', { cookie: cookies.student });
    assert.ok(noticesBeforeAccept.json.notifications.some((item) => item.type === 'connection_request'));

    const accept = await api(`/api/connections/${ids.optician}/respond`, {
      method: 'POST',
      cookie: cookies.student,
      body: { action: 'accept' }
    });
    assert.equal(accept.status, 200);
    assert.equal(accept.json.status, 'connected');

    const acceptedA = await api('/api/network', { cookie: cookies.student });
    const acceptedB = await api('/api/network', { cookie: cookies.optician });
    const bForAAccepted = acceptedA.json.people.find((person) => person.id === ids.optician);
    const aForBAccepted = acceptedB.json.people.find((person) => person.id === ids.student);
    assert.equal(bForAAccepted.connectionStatus, 'connected');
    assert.equal(aForBAccepted.connectionStatus, 'connected');
    assert.ok(acceptedA.json.counts.connections >= 1);

    const duplicateForward = await api(`/api/connections/${ids.optician}/request`, {
      method: 'POST',
      cookie: cookies.student,
      body: {}
    });
    assert.equal(duplicateForward.status, 200);
    assert.equal(duplicateForward.json.status, 'connected');

    const duplicateReverse = await api(`/api/connections/${ids.student}/request`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(duplicateReverse.status, 200);
    assert.equal(duplicateReverse.json.status, 'connected');

    const noticesAfterAccept = await api('/api/notifications', { cookie: cookies.optician });
    assert.ok(noticesAfterAccept.json.notifications.some((item) => item.type === 'connection_accepted'));
  });

  await t.test('connection requests are atomic and duplicate removal clears both directions', async () => {
    const { student, optician, shop_owner, company } = ids;
    const otherFirst = company;
    const otherSecond = shop_owner;
    const clearPair = (firstId, secondId) => {
      const db = new Database(DB_FILE);
      db.prepare(
        `DELETE FROM connections
         WHERE (requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?)`
      ).run(firstId, secondId, secondId, firstId);
      db.close();
    };
    const pairRows = (firstId, secondId) => {
      const db = new Database(DB_FILE);
      const rows = db
        .prepare(
          `SELECT requester_id, receiver_id, status FROM connections
           WHERE (requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?)`
        )
        .all(firstId, secondId, secondId, firstId);
      db.close();
      return rows;
    };

    clearPair(student, optician);
    clearPair(otherFirst, otherSecond);

    // Opposite-direction requests submitted together must leave one accepted row.
    const [oppositeFirst, oppositeSecond] = await Promise.all([
      api(`/api/connections/${optician}/request`, {
        method: 'POST',
        cookie: cookies.student,
        body: {}
      }),
      api(`/api/connections/${student}/request`, {
        method: 'POST',
        cookie: cookies.optician,
        body: {}
      })
    ]);
    assert.deepEqual(
      [oppositeFirst.status, oppositeSecond.status].sort((a, b) => a - b),
      [200, 201],
      `${oppositeFirst.text} / ${oppositeSecond.text}`
    );
    assert.deepEqual(
      [oppositeFirst.json.status, oppositeSecond.json.status].sort(),
      ['connected', 'pending_out']
    );
    let rows = pairRows(student, optician);
    assert.equal(rows.length, 1, 'opposite concurrent requests must not create duplicates');
    assert.equal(rows[0].status, 'accepted', 'the existing pending request is accepted');

    // Same-direction requests submitted together must not produce a server error.
    clearPair(student, optician);
    const [sameFirst, sameSecond] = await Promise.all([
      api(`/api/connections/${optician}/request`, {
        method: 'POST',
        cookie: cookies.student,
        body: {}
      }),
      api(`/api/connections/${optician}/request`, {
        method: 'POST',
        cookie: cookies.student,
        body: {}
      })
    ]);
    for (const result of [sameFirst, sameSecond]) {
      assert.ok(
        result.status === 200 || result.status === 201,
        `same-direction request failed: ${result.status} ${result.text}`
      );
      assert.equal(result.json.status, 'pending_out');
    }
    assert.ok([sameFirst.status, sameSecond.status].includes(201));
    rows = pairRows(student, optician);
    assert.equal(rows.length, 1, 'same-direction concurrent requests must keep one row');
    assert.equal(rows[0].status, 'pending');

    // Existing pending, declined and accepted flows still work without extra rows.
    const repeatPending = await api(`/api/connections/${optician}/request`, {
      method: 'POST',
      cookie: cookies.student,
      body: {}
    });
    assert.equal(repeatPending.status, 200);
    assert.equal(repeatPending.json.status, 'pending_out');
    assert.equal(pairRows(student, optician).length, 1);

    const decline = await api(`/api/connections/${student}/respond`, {
      method: 'POST',
      cookie: cookies.optician,
      body: { action: 'decline' }
    });
    assert.equal(decline.status, 200);
    assert.equal(decline.json.status, 'declined');
    const reverseRetry = await api(`/api/connections/${student}/request`, {
      method: 'POST',
      cookie: cookies.optician,
      body: {}
    });
    assert.equal(reverseRetry.status, 200);
    assert.equal(reverseRetry.json.status, 'pending_out');
    rows = pairRows(student, optician);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'pending');
    assert.equal(rows[0].requester_id, optician);
    assert.equal(rows[0].receiver_id, student);
    const acceptRetry = await api(`/api/connections/${optician}/respond`, {
      method: 'POST',
      cookie: cookies.student,
      body: { action: 'accept' }
    });
    assert.equal(acceptRetry.status, 200);
    assert.equal(acceptRetry.json.status, 'connected');

    // One deletion removes duplicate accepted and pending rows in both directions.
    clearPair(student, optician);
    const duplicateDb = new Database(DB_FILE);
    duplicateDb
      .prepare(`INSERT INTO connections (requester_id, receiver_id, status) VALUES (?, ?, 'accepted')`)
      .run(student, optician);
    duplicateDb
      .prepare(`INSERT INTO connections (requester_id, receiver_id, status) VALUES (?, ?, 'pending')`)
      .run(optician, student);
    duplicateDb
      .prepare(`INSERT INTO connections (requester_id, receiver_id, status) VALUES (?, ?, 'pending')`)
      .run(otherFirst, otherSecond);
    duplicateDb.close();
    assert.equal(pairRows(student, optician).length, 2);
    assert.equal(pairRows(otherFirst, otherSecond).length, 1);

    const removed = await api(`/api/connections/${optician}`, {
      method: 'DELETE',
      cookie: cookies.student
    });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.json, { ok: true });
    assert.equal(pairRows(student, optician).length, 0, 'both directional rows are deleted');
    assert.equal(pairRows(otherFirst, otherSecond).length, 1, 'other users remain connected');

    clearPair(student, optician);
    clearPair(otherFirst, otherSecond);
  });
  await t.test('job security regression coverage', async () => {
    // Unauthenticated access is blocked for protected job and application APIs.
    assert.equal((await api('/api/jobs/my')).status, 401);
    assert.equal((await api('/api/jobs/permission/me')).status, 401);
    assert.equal((await api('/api/applications/mine')).status, 401);

    const created = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Security Test Job' })
    });
    assert.equal(created.status, 201, created.text);
    const jobId = created.json.job.id;
    const approved = await api(`/api/admin/jobs/${jobId}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'approve' }
    });
    assert.equal(approved.status, 200);

    assert.equal((await api(`/api/jobs/${jobId}/applications`)).status, 401);
    assert.equal((await api(`/api/applications/${jobId}`)).status, 401);

    // Non-admin cannot use admin job endpoints.
    const nonAdminAdmin = await api(`/api/admin/jobs/${jobId}`, {
      method: 'PATCH',
      cookie: cookies.student,
      body: { action: 'close' }
    });
    assert.equal(nonAdminAdmin.status, 403, nonAdminAdmin.text);

    // A non-owner cannot update an application status.
    const application = await api(`/api/jobs/${jobId}/apply`, {
      method: 'POST',
      cookie: cookies.student,
      body: {}
    });
    assert.equal(application.status, 201, application.text);
    // Read the application id from the owner's applicant list.
    const applicants = await api(`/api/jobs/${jobId}/applications`, {
      cookie: cookies.company
    });
    assert.equal(applicants.status, 200);
    const targetApplication = applicants.json.applications[0];
    const foreignUpdate = await api(`/api/applications/${targetApplication.id}`, {
      method: 'PATCH',
      cookie: cookies.optician,
      body: { status: 'shortlisted' }
    });
    assert.equal(foreignUpdate.status, 403, foreignUpdate.text);

    // Closed jobs can be reopened by the owner, but not by another user.
    const closed = await api(`/api/jobs/${jobId}`, {
      method: 'PATCH',
      cookie: cookies.company,
      body: { status: 'closed' }
    });
    assert.equal(closed.status, 200, closed.text);
    const nonOwnerReopen = await api(`/api/jobs/${jobId}`, {
      method: 'PATCH',
      cookie: cookies.optician,
      body: { status: 'active' }
    });
    assert.equal(nonOwnerReopen.status, 403, nonOwnerReopen.text);
    const ownerReopen = await api(`/api/jobs/${jobId}`, {
      method: 'PATCH',
      cookie: cookies.company,
      body: { status: 'active' }
    });
    assert.equal(ownerReopen.status, 200, ownerReopen.text);

    // A pending job cannot be reopened by a non-admin publisher.
    const pendingJob = await api('/api/jobs', {
      method: 'POST',
      cookie: cookies.company,
      body: jobBody({ title: 'Pending Security Job' })
    });
    assert.equal(pendingJob.status, 201, pendingJob.text);
    const pendingJobId = pendingJob.json.job.id;
    const pendingReopen = await api(`/api/jobs/${pendingJobId}`, {
      method: 'PATCH',
      cookie: cookies.company,
      body: { status: 'active' }
    });
    assert.equal(pendingReopen.status, 403, pendingReopen.text);

    // Expired jobs stay visible but reject applications.
    const db = new Database(DB_FILE);
    db.prepare('UPDATE jobs SET deadline = ? WHERE id = ?').run('2020-01-01', jobId);
    db.close();
    try {
      const expiredDetail = await api(`/api/jobs/${jobId}`, { cookie: cookies.student });
      assert.equal(expiredDetail.status, 200, expiredDetail.text);
      assert.equal(expiredDetail.json.job.effectiveStatus, 'expired');
      const expiredApply = await api(`/api/jobs/${jobId}/apply`, {
        method: 'POST',
        cookie: cookies.optician,
        body: {}
      });
      assert.equal(expiredApply.status, 400, expiredApply.text);
    } finally {
      // Restore the job even if an assertion fails.
      const restoreDb = new Database(DB_FILE);
      restoreDb.prepare('UPDATE jobs SET deadline = NULL, status = ? WHERE id = ?').run('active', jobId);
      restoreDb.close();
    }
  });
});
