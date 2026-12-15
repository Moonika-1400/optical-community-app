'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-mobile-test-'));
const DB_FILE = path.join(TEST_DIR, 'mobile.db');
const ENCRYPTION_KEY = 'a'.repeat(64);

let port;
let baseUrl;
let child;
let serverOutput = '';

const registered = {
  optometrist: { token: '', id: null, phone: '+91 90000 00001', email: 'mobile.optometrist@example.com' },
  owner: { token: '', id: null, phone: '+91 90000 00002', email: 'mobile.owner@example.com' }
};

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
      DATABASE_URL: '',
      SUPABASE_DB_URL: '',
      DATABASE_MIGRATION_URL: '',
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      SUPABASE_SERVICE_KEY: '',
      UPLOAD_DIR: path.join(TEST_DIR, 'uploads'),
      DB_FILE,
      APP_ORIGIN: baseUrl,
      APP_MOBILE_ORIGINS: 'http://localhost:8081',
      APP_ENCRYPTION_KEY: ENCRYPTION_KEY,
      BCRYPT_ROUNDS: '10'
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

  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited during startup.\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      /* not ready yet */
    }
    await sleep(100);
  }
  throw new Error(`Server did not become ready.\n${serverOutput}`);
}

async function stopServer() {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await Promise.race([exited, sleep(5000)]);
}

// Same headers the Expo app sends.
async function mobile(pathname, { token, method, body } = {}) {
  const headers = { Accept: 'application/json', 'X-Client-Type': 'mobile' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${baseUrl}${pathname}`, {
    method: method || (body !== undefined ? 'POST' : 'GET'),
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status: response.status, json, text };
}

function optometristPayload() {
  return {
    client: 'mobile',
    role: 'optometrist',
    email: registered.optometrist.email,
    phone: registered.optometrist.phone,
    password: 'mobile-password-123',
    confirmPassword: 'mobile-password-123',
    name: 'Mobile Optometrist',
    profession: 'optometrist',
    professionOther: '',
    qualifications: ['Bachelor of Optometry'],
    qualificationOther: '',
    workplaceType: 'eye_hospital',
    workplaceOther: '',
    organizationName: 'City Eye Hospital',
    experienceLevel: '3–5 years',
    about: 'Contact lens and refraction work.',
    state: 'Delhi',
    district: 'New Delhi',
    city: 'New Delhi',
    workState: 'Delhi',
    workDistrict: 'New Delhi',
    workCity: 'New Delhi',
    studyCollege: '',
    studyState: '',
    studyDistrict: '',
    studyCity: ''
  };
}

function ownerPayload() {
  return {
    client: 'mobile',
    role: 'shop_owner',
    email: registered.owner.email,
    phone: registered.owner.phone,
    password: 'mobile-password-456',
    confirmPassword: 'mobile-password-456',
    name: 'Mobile Shop Owner',
    profession: 'optical_store_owner',
    qualifications: ['Optical Store Owner'],
    workplaceType: 'optical_shop',
    organizationName: 'Lens Point',
    experienceLevel: '5–10 years',
    state: 'Karnataka',
    district: 'Bengaluru',
    city: 'Bengaluru',
    workState: 'Karnataka',
    workDistrict: 'Bengaluru',
    workCity: 'Bengaluru'
  };
}

test('Expo mobile integration', async (t) => {
  const tokenStoreModule = await import('../mobile/src/token-store.js');
  const apiClientModule = await import('../mobile/src/api-client.js');
  const registrationModule = await import('../mobile/src/registration.js');

  await t.test('token store saves, reloads and clears the token', async () => {
    const saved = new Map();
    const fakeSecureStore = {
      async getItemAsync(key) {
        return saved.has(key) ? saved.get(key) : null;
      },
      async setItemAsync(key, value) {
        saved.set(key, value);
      },
      async deleteItemAsync(key) {
        saved.delete(key);
      }
    };

    const store = tokenStoreModule.createTokenStore(fakeSecureStore);
    assert.equal(await store.get(), null);
    await store.set('token-abc-123');
    assert.equal(await store.get(), 'token-abc-123');

    // A new store instance reads the same secure storage, like an app restart.
    const reopened = tokenStoreModule.createTokenStore(fakeSecureStore);
    assert.equal(await reopened.get(), 'token-abc-123');

    await reopened.clear();
    assert.equal(saved.size, 0);

    const afterClear = tokenStoreModule.createTokenStore(fakeSecureStore);
    assert.equal(await afterClear.get(), null);
  });

  await t.test('api client sends the bearer token and stores a new one', async () => {
    const saved = new Map();
    const store = tokenStoreModule.createTokenStore({
      async getItemAsync(key) {
        return saved.get(key) || null;
      },
      async setItemAsync(key, value) {
        saved.set(key, value);
      },
      async deleteItemAsync(key) {
        saved.delete(key);
      }
    });

    const calls = [];
    const fakeFetch = async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith('/api/login')) {
        return new Response(JSON.stringify({ ok: true, token: 'session-token-1', user: { id: 1 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({ user: { id: 1 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    };

    const client = apiClientModule.createApiClient({
      baseUrl: 'https://example.test',
      tokenStore: store,
      fetchImpl: fakeFetch
    });

    await client.request('/api/login', { method: 'POST', body: { identifier: 'a@b.co', password: 'x' } });
    assert.equal(await store.get(), 'session-token-1');
    assert.equal(calls[0].options.headers['X-Client-Type'], 'mobile');
    assert.equal(calls[0].options.headers.Authorization, undefined);

    await client.request('/api/me');
    assert.equal(calls[1].options.headers.Authorization, 'Bearer session-token-1');
  });

  await t.test('api client clears the token on 401', async () => {
    const saved = new Map([['oc_session_token', 'stale-token']]);
    const store = tokenStoreModule.createTokenStore({
      async getItemAsync(key) {
        return saved.get(key) || null;
      },
      async setItemAsync(key, value) {
        saved.set(key, value);
      },
      async deleteItemAsync(key) {
        saved.delete(key);
      }
    });

    let unauthorized = false;
    const client = apiClientModule.createApiClient({
      baseUrl: 'https://example.test',
      tokenStore: store,
      onUnauthorized: async () => {
        unauthorized = true;
        await store.clear();
      },
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: 'Please log in to continue.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        })
    });

    await assert.rejects(() => client.request('/api/me'), (error) => error.status === 401);
    assert.equal(unauthorized, true);
    assert.equal(saved.size, 0);
  });

  await t.test('wizard validation and payload follow the server rules', async () => {
    const options = JSON.parse(
      JSON.stringify(require('../config/registration-options.js'))
    );
    const empty = registrationModule.emptyRegistrationForm();

    const step1 = registrationModule.validateStep(
      1,
      { ...empty, password: 'short', confirmPassword: 'different' },
      options
    );
    assert.ok(step1.email);
    assert.ok(step1.password);
    assert.ok(step1.confirmPassword);

    const step2 = registrationModule.validateStep(2, empty, options);
    assert.ok(step2.profession);

    const step3 = registrationModule.validateStep(
      3,
      { ...empty, profession: 'optometrist' },
      options
    );
    assert.equal(step3.qualifications, 'Choose your qualification.');

    const step4 = registrationModule.validateStep(4, { ...empty, workplaceType: 'eye_hospital' }, options);
    assert.ok(step4.organizationName);
    assert.ok(step4.workState);
    assert.ok(step4.workCity);

    const step5 = registrationModule.validateStep(5, { ...empty, name: 'A' }, options);
    assert.ok(step5.name);

    const payload = registrationModule.buildRegistrationPayload(
      {
        ...empty,
        email: 'a@b.co',
        password: 'password-123',
        confirmPassword: 'password-123',
        profession: 'optometrist',
        qualifications: ['Bachelor of Optometry'],
        workplaceType: 'eye_hospital',
        organizationName: 'City Eye Hospital',
        workState: 'Delhi',
        workCity: 'New Delhi',
        name: 'Test Person'
      },
      options
    );
    assert.equal(payload.role, 'optometrist');
    assert.equal(payload.client, 'mobile');
    assert.equal(payload.studyCollege, '');
    assert.deepEqual(payload.qualifications, ['Bachelor of Optometry']);
  });

  await startServer();

  await t.test('mobile registration creates the account and returns a token', async () => {
    const result = await mobile('/api/register', { body: optometristPayload() });
    assert.equal(result.status, 201);
    assert.ok(result.json.token, 'registration returns a bearer token for the app');
    assert.equal(result.json.user.name, 'Mobile Optometrist');
    assert.equal(result.json.user.profileCompleted, true);
    assert.doesNotMatch(result.text, /enc:v1:/);

    registered.optometrist.token = result.json.token;

    const me = await mobile('/api/me', { token: result.json.token });
    assert.equal(me.status, 200);
    assert.equal(me.json.user.email, registered.optometrist.email);
    assert.equal(me.json.user.professional.professionLabel, 'Optometrist');
    registered.optometrist.id = me.json.user.id;
  });

  await t.test('a candidate can sign in with the mobile number', async () => {
    const result = await mobile('/api/login', {
      body: {
        identifier: registered.optometrist.phone,
        password: 'mobile-password-123',
        client: 'mobile'
      }
    });
    assert.equal(result.status, 200);
    assert.ok(result.json.token);
    registered.optometrist.token = result.json.token;
  });

  await t.test('invalid tokens are rejected', async () => {
    const bad = await mobile('/api/me', { token: 'not-a-real-token-value-1234567890' });
    assert.equal(bad.status, 401);
  });

  await t.test('professional profile updates save through the mobile token', async () => {
    const update = await mobile('/api/profile', {
      method: 'PATCH',
      token: registered.optometrist.token,
      body: {
        name: 'Mobile Optometrist',
        headline: 'Optometrist at City Eye Hospital',
        profession: 'optometrist',
        qualifications: ['Master of Optometry'],
        workplaceType: 'vision_center',
        organizationName: 'Vision Care Center',
        workState: 'Delhi',
        workDistrict: 'South Delhi',
        workCity: 'Saket',
        state: 'Delhi',
        district: 'South Delhi',
        city: 'Saket',
        experienceLevel: '3–5 years',
        about: 'Primary eye care and contact lenses.'
      }
    });
    assert.equal(update.status, 200);
    assert.equal(update.json.user.headline, 'Optometrist at City Eye Hospital');
    assert.equal(update.json.user.professional.workplaceType, 'vision_center');
    assert.equal(update.json.user.professional.organizationName, 'Vision Care Center');
    assert.deepEqual(update.json.user.professional.qualifications, ['Master of Optometry']);
    assert.equal(update.json.user.profileCompleted, true);
    assert.doesNotMatch(update.text, /enc:v1:/);
  });

  await t.test('directory search and filters work with the mobile token', async () => {
    const second = await mobile('/api/register', { body: ownerPayload() });
    assert.equal(second.status, 201);
    registered.owner.token = second.json.token;
    registered.owner.id = second.json.user.id;

    const all = await mobile('/api/directory', { token: registered.optometrist.token });
    assert.equal(all.status, 200);
    assert.equal(all.json.total, 2);

    const byProfession = await mobile('/api/directory?profession=optometrist', {
      token: registered.optometrist.token
    });
    assert.equal(byProfession.json.total, 1);
    assert.equal(byProfession.json.results[0].name, 'Mobile Optometrist');

    const bySearch = await mobile('/api/directory?q=Bengaluru', {
      token: registered.optometrist.token
    });
    assert.equal(bySearch.json.total, 1);
    assert.equal(bySearch.json.results[0].name, 'Mobile Shop Owner');

    const byWorkplace = await mobile('/api/directory?workplaceType=vision_center', {
      token: registered.optometrist.token
    });
    assert.equal(byWorkplace.json.total, 1);
    assert.equal(byWorkplace.json.results[0].organizationName, 'Vision Care Center');

    const anonymous = await mobile('/api/directory');
    assert.equal(anonymous.status, 401);
  });

  await t.test('connections use the existing request, accept and remove APIs', async () => {
    const request = await mobile(`/api/connections/${registered.optometrist.id}/request`, {
      method: 'POST',
      token: registered.owner.token,
      body: {}
    });
    assert.equal(request.status, 201);
    assert.equal(request.json.status, 'pending_out');

    const incoming = await mobile('/api/network', { token: registered.optometrist.token });
    const requester = incoming.json.people.find((person) => person.id === registered.owner.id);
    assert.equal(requester.connectionStatus, 'pending_in');
    assert.equal(incoming.json.counts.incoming, 1);

    const accept = await mobile(
      `/api/connections/${registered.owner.id}/respond`,
      { method: 'POST', token: registered.optometrist.token, body: { action: 'accept' } }
    );
    assert.equal(accept.status, 200);
    assert.equal(accept.json.status, 'connected');

    const network = await mobile('/api/network', { token: registered.owner.token });
    const connected = network.json.people.find((person) => person.id === registered.optometrist.id);
    assert.equal(connected.connectionStatus, 'connected');
    assert.equal(network.json.counts.connections, 1);

    const profile = await mobile(`/api/users/${registered.optometrist.id}`, {
      token: registered.owner.token
    });
    assert.equal(profile.json.relation, 'connected');

    const remove = await mobile(`/api/connections/${registered.optometrist.id}`, {
      method: 'DELETE',
      token: registered.owner.token
    });
    assert.equal(remove.status, 200);

    const afterRemove = await mobile('/api/network', { token: registered.owner.token });
    assert.equal(afterRemove.json.counts.connections, 0);
  });

  await t.test('mobile logout ends the session for the token', async () => {
    const before = await mobile('/api/me', { token: registered.owner.token });
    assert.equal(before.status, 200);

    const logout = await mobile('/api/logout', { method: 'POST', token: registered.owner.token, body: {} });
    assert.equal(logout.status, 200);

    const afterLogout = await mobile('/api/me', { token: registered.owner.token });
    assert.equal(afterLogout.status, 401);

    // The other member's session is unaffected.
    const other = await mobile('/api/me', { token: registered.optometrist.token });
    assert.equal(other.status, 200);
  });

  await t.test('web login reply still has no token field', async () => {
    const response = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        email: registered.optometrist.email,
        password: 'mobile-password-123'
      })
    });
    const json = await response.json();
    assert.equal(response.status, 200);
    assert.equal(json.token, undefined);
    assert.match(response.headers.get('set-cookie') || '', /oc_session=/);
  });

  await stopServer();
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});
