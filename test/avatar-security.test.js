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
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-avatar-security-'));
const DB_FILE = path.join(TEST_DIR, 'avatar-security.db');
const PASSWORD = 'Password123!';
const ADMIN_EMAIL = 'admin@avatar-security.test';
const ADMIN_PASSWORD = 'AdminPass123!';
const AVATAR_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMB/ax6xQAAAABJRU5ErkJggg==';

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

async function fetchAvatar(pathname, cookie) {
  const response = await fetch(baseUrl + pathname, {
    headers: cookie ? { Cookie: cookie } : {}
  });
  const contentType = response.headers.get('content-type') || '';
  const length = (await response.arrayBuffer()).byteLength;
  return { status: response.status, contentType, length };
}

const STUDENT_PROFILE = {
  profession: 'student',
  qualifications: ['Student'],
  workplaceType: 'student',
  studyCollege: 'Avatar Security College',
  studyState: 'Maharashtra',
  studyCity: 'Pune',
  workState: 'Maharashtra',
  workCity: 'Pune'
};

async function register(key, name, email) {
  const result = await api('/api/register', {
    method: 'POST',
    body: {
      name,
      email,
      role: 'student',
      password: PASSWORD,
      confirmPassword: PASSWORD,
      ...STUDENT_PROFILE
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

async function setAvatar(key) {
  const result = await api('/api/profile', {
    method: 'PATCH',
    cookie: cookies[key],
    body: { profilePicture: AVATAR_DATA_URL }
  });
  assert.equal(result.status, 200, result.text);
  const picture = result.json.user.profilePicture;
  assert.match(picture, /^\/uploads\/avatars\//);
  return picture;
}

before(async () => {
  await startServer();
  cookies.admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  await register('privateOwner', 'Private Avatar Owner', 'private-owner@avatar-security.test');
  await register('outsider', 'Avatar Outsider', 'outsider@avatar-security.test');
  await register('pending', 'Avatar Pending', 'pending@avatar-security.test');
  await register('connected', 'Avatar Connected', 'connected@avatar-security.test');
  await register('publicOwner', 'Public Avatar Owner', 'public-owner@avatar-security.test');
  await register('blockedOwner', 'Blocked Avatar Owner', 'blocked-owner@avatar-security.test');
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('avatar downloads follow private profile and block access rules', async (t) => {
  const privateAvatar = await setAvatar('privateOwner');
  const privacy = await api('/api/profile/privacy', {
    method: 'PATCH',
    cookie: cookies.privateOwner,
    body: { isPrivate: true }
  });
  assert.equal(privacy.status, 200, privacy.text);

  await t.test('unauthenticated users cannot download an avatar', async () => {
    const result = await fetchAvatar(privateAvatar, '');
    assert.equal(result.status, 401);
  });

  await t.test('private avatar is denied to a non-connection', async () => {
    const result = await fetchAvatar(privateAvatar, cookies.outsider);
    assert.equal(result.status, 404);
  });

  await t.test('private avatar is denied to a pending connection', async () => {
    const request = await api(`/api/connections/${ids.privateOwner}/request`, {
      method: 'POST',
      cookie: cookies.pending,
      body: {}
    });
    assert.equal(request.status, 201, request.text);
    const result = await fetchAvatar(privateAvatar, cookies.pending);
    assert.equal(result.status, 404);
  });

  await t.test('private avatar is allowed to an accepted connection', async () => {
    const request = await api(`/api/connections/${ids.privateOwner}/request`, {
      method: 'POST',
      cookie: cookies.connected,
      body: {}
    });
    assert.equal(request.status, 201, request.text);
    const accept = await api(`/api/connections/${ids.connected}/respond`, {
      method: 'POST',
      cookie: cookies.privateOwner,
      body: { action: 'accept' }
    });
    assert.equal(accept.status, 200, accept.text);
    const result = await fetchAvatar(privateAvatar, cookies.connected);
    assert.equal(result.status, 200);
    assert.equal(result.contentType, 'image/png');
    assert.ok(result.length > 0);
  });

  await t.test('private avatar is denied after a connection is removed', async () => {
    const removed = await api(`/api/connections/${ids.connected}`, {
      method: 'DELETE',
      cookie: cookies.privateOwner
    });
    assert.equal(removed.status, 200, removed.text);
    const result = await fetchAvatar(privateAvatar, cookies.connected);
    assert.equal(result.status, 404);
  });

  await t.test('private owner can download their own avatar', async () => {
    const result = await fetchAvatar(privateAvatar, cookies.privateOwner);
    assert.equal(result.status, 200);
    assert.equal(result.contentType, 'image/png');
  });

  await t.test('administrator can download a private avatar', async () => {
    const result = await fetchAvatar(privateAvatar, cookies.admin);
    assert.equal(result.status, 200);
    assert.equal(result.contentType, 'image/png');
  });

  const publicAvatar = await setAvatar('publicOwner');

  await t.test('public profile avatar remains available to signed-in members', async () => {
    const profile = await api(`/api/users/${ids.publicOwner}`, { cookie: cookies.outsider });
    assert.equal(profile.status, 200, profile.text);
    assert.equal(profile.json.user.profilePicture, publicAvatar);
    const result = await fetchAvatar(publicAvatar, cookies.outsider);
    assert.equal(result.status, 200);
    assert.equal(result.contentType, 'image/png');
    assert.ok(result.length > 0);
  });

  await t.test('blocked profile avatar is denied to members and allowed to admin', async () => {
    const blockedAvatar = await setAvatar('blockedOwner');
    const block = await api(`/api/admin/users/${ids.blockedOwner}`, {
      method: 'PATCH',
      cookie: cookies.admin,
      body: { action: 'block', reason: 'Avatar access test block' }
    });
    assert.equal(block.status, 200, block.text);

    const memberResult = await fetchAvatar(blockedAvatar, cookies.outsider);
    assert.equal(memberResult.status, 404);
    const adminResult = await fetchAvatar(blockedAvatar, cookies.admin);
    assert.equal(adminResult.status, 200);
    assert.equal(adminResult.contentType, 'image/png');
  });
});
