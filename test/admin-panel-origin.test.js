'use strict';

/* Focused coverage for the separate Admin Panel origin rules (PR-1).
   The server is started with a dedicated admin-panel origin and a mobile
   origin. It runs against a throwaway SQLite file. */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-admin-origin-'));
const DB_FILE = path.join(TEST_DIR, 'admin-origin.db');

const ADMIN_ORIGIN = 'https://admin-panel.test';
const MOBILE_ORIGIN = 'https://mobile-app.test';
const FOREIGN_ORIGIN = 'https://evil.example';
const ADMIN_EMAIL = 'admin@origin.test';
const ADMIN_PASSWORD = 'AdminPass123!';
const MEMBER_PASSWORD = 'MemberPass123!';

let port;
let baseUrl;
let child;
let serverOutput = '';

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
      DATABASE_URL: '',
      SUPABASE_DB_URL: '',
      DATABASE_MIGRATION_URL: '',
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      SUPABASE_SERVICE_KEY: '',
      UPLOAD_DIR: path.join(TEST_DIR, 'uploads'),
      DB_FILE,
      APP_ORIGIN: baseUrl,
      APP_MOBILE_ORIGINS: MOBILE_ORIGIN,
      ADMIN_PANEL_ORIGINS: ADMIN_ORIGIN,
      ADMIN_EMAIL,
      ADMIN_PASSWORD,
      BCRYPT_ROUNDS: '10',
      APP_ENCRYPTION_KEY: ''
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
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await Promise.race([exited, sleep(5000)]);
  if (child.exitCode === null) {
    child.kill('SIGKILL');
    await Promise.race([exited, sleep(2000)]);
  }
}

function readSessionCookie(response) {
  const values =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  for (const value of values) {
    if (value.startsWith('oc_session=')) return value;
  }
  return '';
}

async function request(pathname, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.origin) headers.Origin = options.origin;
  if (options.cookie) headers.Cookie = options.cookie;
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: options.method || (options.body !== undefined ? 'POST' : 'GET'),
    headers,
    body:
      options.body === undefined
        ? undefined
        : typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body)
  });
  const setCookie = readSessionCookie(response);
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return {
    status: response.status,
    headers: response.headers,
    json,
    text,
    setCookie,
    cookie: setCookie ? setCookie.split(';')[0] : ''
  };
}

after(stopServer);

test('Admin Panel origin is limited to approved paths for reads and writes', async (t) => {
  await startServer();

  let adminCookie;
  let memberCookie;
  let mobileToken;

  await t.test('setup: login admin, member and mobile session', async () => {
    const adminLogin = await request('/api/login', {
      method: 'POST',
      origin: baseUrl,
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }
    });
    assert.equal(adminLogin.status, 200, adminLogin.text);
    assert.ok(adminLogin.cookie);
    adminCookie = adminLogin.cookie;

    const registered = await request('/api/register', {
      method: 'POST',
      origin: baseUrl,
      body: {
        name: 'Origin Member',
        email: 'member@origin.test',
        role: 'professional',
        password: MEMBER_PASSWORD,
        confirmPassword: MEMBER_PASSWORD
      }
    });
    assert.equal(registered.status, 201, registered.text);
    memberCookie = registered.cookie;

    const mobileLogin = await request('/api/login', {
      method: 'POST',
      headers: { 'X-Client-Type': 'mobile' },
      body: { email: 'member@origin.test', password: MEMBER_PASSWORD, client: 'mobile' }
    });
    assert.equal(mobileLogin.status, 200, mobileLogin.text);
    assert.ok(mobileLogin.json.token, 'mobile login returns a bearer token');
    mobileToken = mobileLogin.json.token;
  });

  await t.test('admin origin GET /api/admin route is allowed with CORS headers', async () => {
    const stats = await request('/api/admin/stats', {
      origin: ADMIN_ORIGIN,
      cookie: adminCookie
    });
    assert.equal(stats.status, 200, stats.text);
    assert.equal(stats.headers.get('access-control-allow-origin'), ADMIN_ORIGIN);
    assert.equal(stats.headers.get('access-control-allow-credentials'), 'true');
    assert.match(stats.headers.get('vary') || '', /Origin/i);
  });

  await t.test('admin origin GET /api/me is allowed (Admin Panel session check)', async () => {
    const me = await request('/api/me', { origin: ADMIN_ORIGIN, cookie: adminCookie });
    assert.equal(me.status, 200, me.text);
    assert.equal(me.json.user.isAdmin, true);
    assert.equal(me.headers.get('access-control-allow-origin'), ADMIN_ORIGIN);
    assert.equal(me.headers.get('access-control-allow-credentials'), 'true');
  });

  await t.test('admin origin GET on member paths is blocked with no CORS headers', async () => {
    for (const route of ['/api/posts', '/api/conversations']) {
      const blocked = await request(route, { origin: ADMIN_ORIGIN, cookie: adminCookie });
      assert.equal(blocked.status, 403, `${route}: ${blocked.status} ${blocked.text}`);
      assert.match(blocked.json.error, /origin is not allowed/i);
      assert.equal(
        blocked.headers.get('access-control-allow-origin'),
        null,
        `${route} must not expose CORS read headers`
      );
    }
  });

  await t.test('admin API still requires an admin account', async () => {
    const stats = await request('/api/admin/stats', {
      origin: ADMIN_ORIGIN,
      cookie: memberCookie
    });
    assert.equal(stats.status, 403);
    assert.match(stats.json.error, /admin access is required/i);
  });

  await t.test('admin origin writes work on admin paths and stay blocked on member paths', async () => {
    const adminWrite = await request('/api/admin/credentials', {
      method: 'POST',
      origin: ADMIN_ORIGIN,
      cookie: adminCookie,
      body: { currentPassword: 'wrong-password', email: ADMIN_EMAIL }
    });
    assert.equal(adminWrite.status, 400, adminWrite.text);
    assert.equal(adminWrite.headers.get('access-control-allow-origin'), ADMIN_ORIGIN);

    const memberWrite = await request('/api/posts', {
      method: 'POST',
      origin: ADMIN_ORIGIN,
      cookie: adminCookie,
      body: { content: 'Blocked cross-origin write' }
    });
    assert.equal(memberWrite.status, 403, memberWrite.text);
    assert.match(memberWrite.json.error, /origin is not allowed/i);
    assert.equal(memberWrite.headers.get('access-control-allow-origin'), null);
  });

  await t.test('write requests still require JSON content type', async () => {
    const wrongType = await request('/api/login', {
      method: 'POST',
      origin: ADMIN_ORIGIN,
      headers: { 'Content-Type': 'text/plain' },
      body: 'email=x&password=y'
    });
    assert.equal(wrongType.status, 415);

    const wrongTypeSameOrigin = await request('/api/login', {
      method: 'POST',
      origin: baseUrl,
      headers: { 'Content-Type': 'text/plain' },
      body: 'email=x&password=y'
    });
    assert.equal(wrongTypeSameOrigin.status, 415);
  });

  await t.test('foreign origin GET and write requests are rejected', async () => {
    const foreignGet = await request('/api/me', {
      origin: FOREIGN_ORIGIN,
      cookie: adminCookie
    });
    assert.equal(foreignGet.status, 403, foreignGet.text);
    assert.match(foreignGet.json.error, /origin is not allowed/i);
    assert.equal(foreignGet.headers.get('access-control-allow-origin'), null);

    const foreignWrite = await request('/api/login', {
      method: 'POST',
      origin: FOREIGN_ORIGIN,
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }
    });
    assert.equal(foreignWrite.status, 403, foreignWrite.text);
    assert.equal(foreignWrite.headers.get('access-control-allow-origin'), null);
  });

  await t.test('mobile origin keeps bearer-token rules', async () => {
    const withToken = await request('/api/me', {
      origin: MOBILE_ORIGIN,
      headers: { Authorization: `Bearer ${mobileToken}` }
    });
    assert.equal(withToken.status, 200, withToken.text);
    assert.equal(withToken.headers.get('access-control-allow-origin'), MOBILE_ORIGIN);

    const writeWithoutToken = await request('/api/posts', {
      method: 'POST',
      origin: MOBILE_ORIGIN,
      cookie: memberCookie,
      body: { content: 'Mobile cookie write must fail' }
    });
    assert.equal(writeWithoutToken.status, 403, writeWithoutToken.text);
    assert.match(writeWithoutToken.json.error, /origin is not allowed/i);

    const writeWithToken = await request('/api/posts', {
      method: 'POST',
      origin: MOBILE_ORIGIN,
      headers: { Authorization: `Bearer ${mobileToken}` },
      body: { content: 'Mobile bearer write is allowed' }
    });
    assert.equal(writeWithToken.status, 201, writeWithToken.text);
  });

  await t.test('OPTIONS preflight follows the same Admin Panel path rules', async () => {
    const adminPreflight = await request('/api/admin/stats', {
      method: 'OPTIONS',
      origin: ADMIN_ORIGIN,
      headers: {
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization, content-type'
      }
    });
    assert.equal(adminPreflight.status, 204);
    assert.equal(adminPreflight.headers.get('access-control-allow-origin'), ADMIN_ORIGIN);
    assert.match(adminPreflight.headers.get('access-control-allow-methods') || '', /GET/);

    const mePreflight = await request('/api/me', {
      method: 'OPTIONS',
      origin: ADMIN_ORIGIN,
      headers: { 'Access-Control-Request-Method': 'GET' }
    });
    assert.equal(mePreflight.status, 204);
    assert.equal(mePreflight.headers.get('access-control-allow-origin'), ADMIN_ORIGIN);

    const memberPreflight = await request('/api/posts', {
      method: 'OPTIONS',
      origin: ADMIN_ORIGIN,
      headers: { 'Access-Control-Request-Method': 'GET' }
    });
    assert.equal(memberPreflight.status, 403, memberPreflight.text);
    assert.equal(memberPreflight.headers.get('access-control-allow-origin'), null);

    const mePreflightWrite = await request('/api/me', {
      method: 'OPTIONS',
      origin: ADMIN_ORIGIN,
      headers: { 'Access-Control-Request-Method': 'POST' }
    });
    assert.equal(mePreflightWrite.status, 403, mePreflightWrite.text);
    assert.equal(mePreflightWrite.headers.get('access-control-allow-origin'), null);

    const mobilePreflight = await request('/api/me', {
      method: 'OPTIONS',
      origin: MOBILE_ORIGIN,
      headers: {
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization'
      }
    });
    assert.equal(mobilePreflight.status, 204);
    assert.equal(mobilePreflight.headers.get('access-control-allow-origin'), MOBILE_ORIGIN);
    assert.match(mobilePreflight.headers.get('access-control-allow-headers') || '', /authorization/i);

    const foreignPreflight = await request('/api/me', {
      method: 'OPTIONS',
      origin: FOREIGN_ORIGIN,
      headers: { 'Access-Control-Request-Method': 'GET' }
    });
    assert.equal(foreignPreflight.headers.get('access-control-allow-origin'), null);
  });

  await t.test('Admin Panel login and logout from its origin still work', async () => {
    const login = await request('/api/login', {
      method: 'POST',
      origin: ADMIN_ORIGIN,
      headers: { 'X-Client-Type': 'mobile' },
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, client: 'mobile' }
    });
    assert.equal(login.status, 200, login.text);
    assert.equal(login.headers.get('access-control-allow-origin'), ADMIN_ORIGIN);
    assert.equal(login.headers.get('access-control-allow-credentials'), 'true');
    assert.ok(login.json.token);
    assert.match(login.setCookie, /SameSite=None/i);

    const me = await request('/api/me', { origin: ADMIN_ORIGIN, cookie: login.cookie });
    assert.equal(me.status, 200, me.text);
    assert.equal(me.json.user.isAdmin, true);

    const logout = await request('/api/logout', {
      method: 'POST',
      origin: ADMIN_ORIGIN,
      cookie: login.cookie,
      body: {}
    });
    assert.equal(logout.status, 200, logout.text);
    assert.equal(logout.headers.get('access-control-allow-origin'), ADMIN_ORIGIN);
  });

  await t.test('same-origin User Panel reads and writes are unchanged', async () => {
    const me = await request('/api/me', { origin: baseUrl, cookie: memberCookie });
    assert.equal(me.status, 200, me.text);
    assert.equal(me.headers.get('access-control-allow-origin'), baseUrl);

    const post = await request('/api/posts', {
      method: 'POST',
      origin: baseUrl,
      cookie: memberCookie,
      body: { content: 'Same-origin User Panel post' }
    });
    assert.equal(post.status, 201, post.text);
    assert.equal(post.headers.get('access-control-allow-origin'), baseUrl);
  });
});
