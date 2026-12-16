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
});
