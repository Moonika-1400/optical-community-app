'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-community-test-'));
const DB_FILE = path.join(TEST_DIR, 'test.db');
const SHOULD_KEEP_DB = process.env.KEEP_TEST_DB === '1';

let port;
let baseUrl;
let child;
let serverOutput = '';
let cookie = '';
let registeredPassword;
let sessionCookieHeader = '';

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
  port = port || (await getFreePort());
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
      APP_MOBILE_ORIGINS: 'http://localhost:8081',
      BCRYPT_ROUNDS: '10',
      // With no environment key, the server creates a local key file next to
      // the test database. Sensitive fields are always encrypted at rest.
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
  for (let attempt = 0; attempt < 80; attempt += 1) {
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

function readCookie(response) {
  const values =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);

  for (const value of values) {
    if (value.startsWith('oc_session=')) {
      sessionCookieHeader = value;
      const pair = value.split(';')[0];
      const token = pair.slice('oc_session='.length);
      cookie = token ? pair : '';
      return value;
    }
  }
  return '';
}

async function request(pathname, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.origin !== false) headers.Origin = baseUrl;
  if (options.cookie !== false && cookie) headers.Cookie = cookie;

  const response = await fetch(`${baseUrl}${pathname}`, {
    method: options.method || (options.body !== undefined ? 'POST' : 'GET'),
    headers,
    body:
      options.body === undefined
        ? undefined
        : typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body),
    redirect: options.redirect || 'follow'
  });

  const setCookie = readCookie(response);
  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { response, text, json, setCookie };
}

function openDatabase() {
  return new Database(DB_FILE, { readonly: true, fileMustExist: true });
}

test('Optical Community authentication and persistence flow', async (t) => {
  await startServer();

  await t.test('1. homepage and auth pages load', async () => {
    const home = await request('/');
    assert.equal(home.response.status, 200);
    assert.match(home.text, /Optical Community/);
    assert.match(home.text, /Get started/i);
    assert.match(home.text, /href="\/register"/);
    assert.match(home.text, /href="\/login"/);

    const register = await request('/register');
    assert.equal(register.response.status, 200);
    assert.match(register.text, /Confirm password/);
    assert.match(register.text, /name="phone"/);
    assert.match(register.text, /name="role"/);

    const login = await request('/login');
    assert.equal(login.response.status, 200);
    assert.match(login.text, /Keep me signed in/);
    assert.match(login.text, /data-password-toggle="password"/);
  });

  await t.test('2-4. registration stores a bcrypt hash and no plain password', async () => {
    registeredPassword = `Oc-${crypto.randomBytes(12).toString('hex')}`;
    const result = await request('/api/register', {
      body: {
        name: 'Test Optometrist',
        email: 'Test.User@Example.com',
        phone: '+1 555 010 2030',
        role: 'professional',
        password: registeredPassword,
        confirmPassword: registeredPassword
      }
    });

    assert.equal(result.response.status, 201);
    assert.equal(result.json.ok, true);
    assert.equal(result.json.user.email, undefined);
    assert.doesNotMatch(result.text, /password_hash|Oc-[a-f0-9]{20}/i);

    const database = openDatabase();
    const user = database
      .prepare('SELECT name, email, phone, role, password_hash FROM users WHERE email = ?')
      .get('test.user@example.com');
    database.close();

    assert.ok(user, 'registered user exists in SQLite');
    assert.equal(user.name, 'Test Optometrist');
    assert.match(user.phone, /^enc:v1:/, 'phone number is encrypted at rest');
    assert.doesNotMatch(user.phone, /5550102030/, 'the raw number is not stored');
    assert.equal(user.role, 'professional');
    assert.match(user.password_hash, /^\$2[aby]\$\d{2}\$/);
    assert.notEqual(user.password_hash, registeredPassword);
    assert.equal(await bcrypt.compare(registeredPassword, user.password_hash), true);

    // Registration starts the session, so the last wizard step ends in the
    // user panel without a second login.
    assert.match(result.setCookie || '', /^oc_session=/);
    const signedIn = await request('/api/me');
    assert.equal(signedIn.response.status, 200);
    assert.equal(signedIn.json.user.name, 'Test Optometrist');
    assert.equal(signedIn.json.user.profileCompleted, false);
    await request('/api/logout', { body: {} });
  });

  await t.test('5. duplicate email registration is rejected (case-insensitive)', async () => {
    const result = await request('/api/register', {
      body: {
        name: 'Another User',
        email: 'TEST.USER@example.com',
        role: 'trainer',
        password: 'another-password-123',
        confirmPassword: 'another-password-123'
      }
    });
    assert.equal(result.response.status, 409);
    assert.match(result.json.error, /already exists/i);
  });

  await t.test('server-side registration validation works', async () => {
    const missing = await request('/api/register', {
      body: {
        name: '',
        email: 'not-an-email',
        role: 'unknown',
        password: 'short',
        confirmPassword: 'different'
      }
    });
    assert.equal(missing.response.status, 400);
    assert.match(missing.json.error, /correct the highlighted fields/i);
    assert.ok(missing.json.fields.name);
    assert.ok(missing.json.fields.email);
    assert.ok(missing.json.fields.role);
    assert.ok(missing.json.fields.password);
    assert.ok(missing.json.fields.confirmPassword);
  });

  await t.test('6-7. invalid credentials are rejected and valid login succeeds', async () => {
    const wrong = await request('/api/login', {
      body: { email: 'test.user@example.com', password: 'definitely-wrong-password' }
    });
    assert.equal(wrong.response.status, 401);
    assert.match(wrong.json.error, /incorrect/i);

    const unknown = await request('/api/login', {
      body: { email: 'nobody@example.com', password: 'definitely-wrong-password' }
    });
    assert.equal(unknown.response.status, 401);
    assert.equal(unknown.json.error, wrong.json.error);

    const success = await request('/api/login', {
      body: { email: 'TEST.USER@example.com', password: registeredPassword, remember: false },
      cookie: false
    });
    assert.equal(success.response.status, 200);
    assert.equal(success.json.user.name, 'Test Optometrist');
    assert.equal(success.json.user.role, 'professional');
    assert.doesNotMatch(success.text, /password_hash/i);
    assert.ok(cookie.startsWith('oc_session='), 'session cookie was set');

    const header = success.setCookie;
    assert.match(header, /HttpOnly/i);
    assert.match(header, /SameSite=Lax/i);
    assert.match(header, /Path=\//i);
    assert.match(header, /Max-Age=/i, 'login sets a persistent cookie so updates do not sign users out');
  });

  await t.test('session tokens are stored hashed, never raw', async () => {
    const rawToken = decodeURIComponent(cookie.slice('oc_session='.length));
    assert.ok(rawToken.length >= 40);
    const database = openDatabase();
    const sessions = database.prepare('SELECT token_hash, remember FROM sessions').all();
    database.close();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].token_hash.length, 64);
    assert.notEqual(sessions[0].token_hash, rawToken);
    assert.equal(sessions[0].remember, 0);
  });

  await t.test('8. authenticated session survives a refresh (new request with cookie)', async () => {
    const me = await request('/api/me');
    assert.equal(me.response.status, 200);
    assert.equal(me.json.user.email, 'test.user@example.com');
    assert.equal(me.json.user.phone, '+1 555 010 2030');
    assert.equal(me.response.headers.get('cache-control'), 'no-store');

    const repeat = await request('/api/me');
    assert.equal(repeat.response.status, 200);
    assert.equal(repeat.json.user.name, 'Test Optometrist');
  });

  await t.test('phone changes update the encrypted value and the lookup hash', async () => {
    const changed = await request('/api/profile', {
      method: 'PATCH',
      body: { phone: '+1 555 010 7777' }
    });
    assert.equal(changed.response.status, 200);
    assert.equal(changed.json.user.phone, '+1 555 010 7777');

    const database = openDatabase();
    const row = database
      .prepare('SELECT phone, phone_hash FROM users WHERE email = ?')
      .get('test.user@example.com');
    database.close();
    assert.match(row.phone, /^enc:v1:/, 'phone number is encrypted at rest');
    assert.doesNotMatch(row.phone, /5550107777/, 'the raw number is not stored');
    assert.equal(typeof row.phone_hash, 'string');
    assert.equal(row.phone_hash.length, 64);

    await request('/api/logout', { body: {} });

    // The old number no longer matches, the new one does.
    const oldNumber = await request('/api/login', {
      body: { identifier: '+15550102030', password: registeredPassword },
      cookie: false
    });
    assert.equal(oldNumber.response.status, 401);

    const byPhone = await request('/api/login', {
      body: { identifier: '+1 (555) 010-7777', password: registeredPassword },
      cookie: false
    });
    assert.equal(byPhone.response.status, 200);
    assert.equal(byPhone.json.user.name, 'Test Optometrist');
    assert.ok(cookie.startsWith('oc_session='), 'phone login sets the session cookie');
  });

  await t.test('9. protected dashboard cannot be accessed without authentication', async () => {
    const anonymous = await request('/dashboard', { cookie: false, redirect: 'manual' });
    assert.equal(anonymous.response.status, 302);
    assert.match(anonymous.response.headers.get('location') || '', /\/login/);

    const protectedApi = await request('/api/me', { cookie: false });
    assert.equal(protectedApi.response.status, 401);

    const authenticated = await request('/dashboard', { redirect: 'manual' });
    assert.equal(authenticated.response.status, 200);
    assert.match(authenticated.text, /data-dash-name/);
  });

  await t.test('remember-me creates a persistent cookie', async () => {
    await request('/api/logout', { body: {} });
    assert.equal(cookie, '');

    const login = await request('/api/login', {
      body: { email: 'test.user@example.com', password: registeredPassword, remember: true },
      cookie: false
    });
    assert.equal(login.response.status, 200);
    assert.match(login.setCookie, /Max-Age=/i);

    const rememberMe = await request('/api/me');
    assert.equal(rememberMe.response.status, 200);

    const database = openDatabase();
    const session = database.prepare('SELECT remember FROM sessions ORDER BY id DESC LIMIT 1').get();
    database.close();
    assert.equal(session.remember, 1);
  });

  await t.test('10. logout invalidates the session server-side', async () => {
    const logout = await request('/api/logout', { body: {} });
    assert.equal(logout.response.status, 200);
    assert.equal(cookie, '');

    const me = await request('/api/me', { cookie: false });
    assert.equal(me.response.status, 401);

    const database = openDatabase();
    const count = database.prepare('SELECT COUNT(*) AS count FROM sessions').get().count;
    database.close();
    assert.equal(count, 0);
  });

  await t.test('mobile bearer login, expired token rejection and logout', async () => {
    const mobile = await request('/api/login', {
      body: { identifier: 'test.user@example.com', password: registeredPassword },
      headers: { 'X-Client-Type': 'mobile' },
      cookie: false
    });
    assert.equal(mobile.response.status, 200);
    assert.ok(mobile.json.token, 'mobile login returns a session token');
    const token = mobile.json.token;
    assert.match(mobile.setCookie || '', /^oc_session=/);

    const meBearer = await request('/api/me', {
      cookie: false,
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(meBearer.response.status, 200);
    assert.equal(meBearer.json.user.email, 'test.user@example.com');

    const unknownToken = await request('/api/me', {
      cookie: false,
      headers: { Authorization: 'Bearer not-a-real-token-value-1234567890' }
    });
    assert.equal(unknownToken.response.status, 401);

    const wrongScheme = await request('/api/me', {
      cookie: false,
      headers: { Authorization: 'Token abcdefghijklmnopqrstuvwxyz' }
    });
    assert.equal(wrongScheme.response.status, 401);

    const expiredToken = crypto.randomBytes(32).toString('base64url');
    const writable = new Database(DB_FILE);
    const owner = writable
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('test.user@example.com');
    writable
      .prepare(
        'INSERT INTO sessions (token_hash, user_id, remember, expires_at, last_seen_at) VALUES (?, ?, 0, ?, ?)'
      )
      .run(
        crypto.createHash('sha256').update(expiredToken).digest('hex'),
        owner.id,
        new Date(Date.now() - 1000).toISOString(),
        new Date(Date.now() - 2000).toISOString()
      );
    writable.close();

    const expired = await request('/api/me', {
      cookie: false,
      headers: { Authorization: `Bearer ${expiredToken}` }
    });
    assert.equal(expired.response.status, 401);

    // Logging out with the bearer token ends that server session.
    const logout = await request('/api/logout', {
      method: 'POST',
      body: {},
      cookie: false,
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(logout.response.status, 200);

    const afterLogout = await request('/api/me', {
      cookie: false,
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(afterLogout.response.status, 401);
  });

  await t.test('cookie and bearer tokens are the same server session', async () => {
    const login = await request('/api/login', {
      body: { email: 'test.user@example.com', password: registeredPassword },
      cookie: false
    });
    assert.equal(login.response.status, 200);
    assert.equal(login.json.token, undefined, 'web login response shape is unchanged');
    const cookieToken = decodeURIComponent(cookie.slice('oc_session='.length));

    const viaBearer = await request('/api/me', {
      cookie: false,
      headers: { Authorization: `Bearer ${cookieToken}` }
    });
    assert.equal(viaBearer.response.status, 200);

    await request('/api/logout', { body: {} });

    const afterCookieLogout = await request('/api/me', {
      cookie: false,
      headers: { Authorization: `Bearer ${cookieToken}` }
    });
    assert.equal(afterCookieLogout.response.status, 401);
  });

  await t.test('CORS allows only the configured mobile origins', async () => {
    const allowed = await fetch(`${baseUrl}/api/me`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:8081',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization'
      }
    });
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:8081');
    assert.match(allowed.headers.get('access-control-allow-headers') || '', /authorization/i);

    const foreign = await fetch(`${baseUrl}/api/me`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'GET'
      }
    });
    assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  });

  await t.test('11. user data persists after a server restart', async () => {
    await stopServer();
    await startServer();

    const login = await request('/api/login', {
      body: { email: 'test.user@example.com', password: registeredPassword, remember: false },
      cookie: false
    });
    assert.equal(login.response.status, 200);
    assert.equal(login.json.user.name, 'Test Optometrist');

    const database = openDatabase();
    const count = database.prepare('SELECT COUNT(*) AS count FROM users').get().count;
    database.close();
    assert.equal(count, 1);
  });

  await t.test('mobile sign-in accepts the number with or without the country code', async () => {
    const email = 'phone.format@example.com';
    const registered = await request('/api/register', {
      body: {
        name: 'Phone Format',
        email,
        phone: '+91 98765 43210',
        role: 'professional',
        password: registeredPassword,
        confirmPassword: registeredPassword
      }
    });
    assert.equal(registered.response.status, 201, registered.text);

    for (const identifier of ['+91 98765 43210', '919876543210', '9876543210']) {
      const login = await request('/api/login', {
        body: { identifier, password: registeredPassword },
        cookie: false
      });
      assert.equal(login.response.status, 200, `login with ${identifier}: ${login.text}`);
      assert.equal(login.json.user.email, email);
    }

    const duplicate = await request('/api/register', {
      body: {
        name: 'Phone Format Again',
        email: 'phone.format.again@example.com',
        phone: '9876543210',
        role: 'professional',
        password: registeredPassword,
        confirmPassword: registeredPassword
      }
    });
    assert.equal(duplicate.response.status, 409, 'the same number in another form is a duplicate');
  });

  await t.test('security headers and invalid request handling are present', async () => {
    const home = await request('/');
    assert.ok(home.response.headers.get('content-security-policy'));
    assert.equal(home.response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(home.response.headers.get('x-powered-by'), null);

    const wrongContentType = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Origin: baseUrl },
      body: 'email=x&password=y'
    });
    assert.equal(wrongContentType.status, 415);

    const crossOrigin = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ email: 'test.user@example.com', password: registeredPassword })
    });
    assert.equal(crossOrigin.status, 403);

    assert.doesNotMatch(serverOutput, new RegExp(registeredPassword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });

  await stopServer();

  if (serverOutput.includes('Error')) {
    console.error(serverOutput);
  }
});

after(async () => {
  await stopServer();
  if (!SHOULD_KEEP_DB) {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  } else {
    console.log(`Test database kept at ${DB_FILE}`);
  }
});
