'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const MEDIA_DIR = path.join(__dirname, '..', 'fixtures', 'media');
const ATTACHMENT_DIR = path.join(__dirname, '..', 'fixtures', 'attachments');
const PASSWORD = 'Password123!';

const PROFESSION = {
  optometrist: {
    profession: 'optometrist',
    qualifications: ['Bachelor of Optometry'],
    workplaceType: 'eye_hospital',
    organizationName: 'Attachment Eye Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'Attachment College',
    studyState: 'Maharashtra',
    studyCity: 'Pune',
    workState: 'Maharashtra',
    workCity: 'Pune'
  }
};

function mediaFixture(name) {
  return fs.readFileSync(path.join(MEDIA_DIR, name));
}

function attachmentFixture(name) {
  return fs.readFileSync(path.join(ATTACHMENT_DIR, name));
}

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

function createChatTestApp(prefix, options = {}) {
  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), `optical-${prefix}-`));
  const dbFile = path.join(testDir, `${prefix}.db`);
  const uploadDir = path.join(testDir, 'uploads');
  const liveDatabaseUrl = process.env.TEST_DATABASE_URL || '';
  const emailSuffix = `${prefix}-${process.pid}-${Date.now()}`;
  const cookies = {};
  const ids = {};
  let child = null;
  let baseUrl = '';
  let output = '';
  let emailCount = 0;

  async function start() {
    if (liveDatabaseUrl) {
      const migration = spawnSync(process.execPath, ['scripts/migrate.js'], {
        cwd: ROOT,
        env: { ...process.env, DATABASE_MIGRATION_URL: liveDatabaseUrl, DATABASE_URL: '' },
        encoding: 'utf8'
      });
      assert.equal(migration.status, 0, migration.stderr || migration.stdout);
    }
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [SERVER_ENTRY], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        NODE_ENV: 'test',
        DATABASE_URL: liveDatabaseUrl,
        SUPABASE_DB_URL: '',
        DATABASE_MIGRATION_URL: '',
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        SUPABASE_SERVICE_KEY: '',
        DB_FILE: dbFile,
        UPLOAD_DIR: uploadDir,
        APP_ORIGIN: baseUrl,
        BCRYPT_ROUNDS: '10',
        APP_ENCRYPTION_KEY: '',
        ADMIN_EMAIL: '',
        ADMIN_PASSWORD: '',
        ...(options.env || {})
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      output += chunk.toString();
    });
    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (child.exitCode !== null) throw new Error(`Server exited.\n${output}`);
      try {
        if ((await fetch(`${baseUrl}/api/health`)).ok) return;
      } catch {
        /* still starting */
      }
      await sleep(100);
    }
    throw new Error(`Server did not become ready.\n${output}`);
  }

  async function stop() {
    if (child && child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGTERM');
      await Promise.race([exited, sleep(5000)]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    fs.rmSync(testDir, { recursive: true, force: true });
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
    return { status: response.status, json, text, cookie: cookieOf(response), headers: response.headers };
  }

  async function register(key, name, role = 'student') {
    emailCount += 1;
    const result = await api('/api/register', {
      method: 'POST',
      body: {
        name,
        email: `${key}-${emailSuffix}-${emailCount}@attachments.test`,
        role,
        password: PASSWORD,
        confirmPassword: PASSWORD,
        ...PROFESSION[role]
      }
    });
    assert.equal(result.status, 201, result.text);
    ids[key] = result.json.user.id;
    cookies[key] = result.cookie;
    return result.json.user;
  }

  async function sendAttachment(conversationId, cookie, { name, mime, buffer, body = '' }) {
    return api(`/api/chat/conversations/${conversationId}/messages`, {
      method: 'POST',
      cookie,
      body: {
        body,
        attachment: {
          name,
          dataUrl: `data:${mime};base64,${buffer.toString('base64')}`
        }
      }
    });
  }

  function uploadPath(attachmentPath) {
    return path.join(uploadDir, String(attachmentPath).replace(/^\/uploads\//, ''));
  }

  function storedChatFiles() {
    const dir = path.join(uploadDir, 'chat');
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  }

  return {
    get baseUrl() {
      return baseUrl;
    },
    get liveDatabaseUrl() {
      return liveDatabaseUrl;
    },
    cookies,
    ids,
    start,
    stop,
    api,
    register,
    sendAttachment,
    uploadPath,
    storedChatFiles
  };
}

module.exports = {
  createChatTestApp,
  mediaFixture,
  attachmentFixture
};
