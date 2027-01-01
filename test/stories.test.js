'use strict';

/*
 * Stories feature tests: upload, media delivery, privacy, views, deletion,
 * expiry cleanup, rate limiting and frontend source checks.
 *
 * Uses a throwaway SQLite database, temporary uploads and test-only accounts.
 * Expired-story cleanup is enabled only through STORY_CLEANUP_ENABLED=true in
 * these local test runs. The server never runs it automatically in production.
 */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, before, after } = require('node:test');
const Database = require('better-sqlite3');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-stories-'));
const DB_FILE = path.join(TEST_DIR, 'stories.db');
const UPLOAD_DIR = path.join(TEST_DIR, 'uploads');
const PASSWORD = 'Password123!';

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const PNG_BUFFER = Buffer.from(PNG_DATA_URL.split(',')[1], 'base64');
const MP4_BUFFER = fs.readFileSync(path.join(__dirname, 'fixtures', 'attachments', 'sample.mp4'));
const WEBM_BUFFER = fs.readFileSync(path.join(__dirname, 'fixtures', 'attachments', 'sample.webm'));

const PROFESSION = {
  optometrist: {
    profession: 'optometrist',
    qualifications: ['Bachelor of Optometry'],
    workplaceType: 'eye_hospital',
    organizationName: 'Stories Eye Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'Stories College',
    studyState: 'Maharashtra',
    studyCity: 'Pune',
    workState: 'Maharashtra',
    workCity: 'Pune'
  }
};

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

async function startServer(extraEnv = {}) {
  if (child && child.exitCode === null) await stopServer();
  const port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverOutput = '';
  child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
    env: (() => {
      const env = {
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
      UPLOAD_DIR,
      APP_ORIGIN: baseUrl,
      BCRYPT_ROUNDS: '10',
      APP_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      STORY_CLEANUP_ENABLED: '',
      ADMIN_EMAIL: 'admin@stories.test',
      ADMIN_PASSWORD: 'AdminPass123!',
      ...extraEnv
    };
    for (const key of Object.keys(env)) {
      if (env[key] === undefined) delete env[key];
    }
    return env;
  })(),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', (chunk) => {
    serverOutput += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    serverOutput += chunk.toString();
  });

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
  child = null;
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
  return { status: response.status, json, text, cookie: cookieOf(response), headers: response.headers };
}

async function fetchMedia(pathname, cookie) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  return fetch(baseUrl + pathname, { headers });
}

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

function uploadPath(mediaPath) {
  return path.join(UPLOAD_DIR, String(mediaPath).replace(/^\/uploads\//, ''));
}

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(target));
    else files.push(target);
  }
  return files;
}

function withDb(callback) {
  const database = new Database(DB_FILE);
  try {
    return callback(database);
  } finally {
    database.close();
  }
}

async function createStory(cookie, { dataUrl = PNG_DATA_URL, name = 'photo.png', caption = '' } = {}) {
  return api('/api/stories', {
    method: 'POST',
    cookie,
    body: { media: dataUrl, name, caption }
  });
}

before(async () => {
  await startServer();
  await register('owner', 'Story Owner', 'owner@stories.test', 'optometrist');
  await register('viewer', 'Story Viewer', 'viewer@stories.test', 'student');
  await register('outsider', 'Story Outsider', 'outsider@stories.test', 'student');
  await register('privateAuthor', 'Private Author', 'private@stories.test', 'optometrist');
  await register('limited', 'Limited Author', 'limited@stories.test', 'student');
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('Stories feature', async (t) => {
  await t.test('creates image/video stories with captions and serves media to signed-in members', async () => {
    const created = await createStory(cookies.owner, {
      dataUrl: PNG_DATA_URL,
      name: 'story-photo.png',
      caption: 'Morning clinic setup'
    });
    assert.equal(created.status, 201, created.text);
    const story = created.json.story;
    assert.equal(story.mediaType, 'image');
    assert.equal(story.caption, 'Morning clinic setup');
    assert.match(story.mediaPath, /^\/uploads\/chat\/[0-9]+-[a-f0-9]+\.png$/);
    const expiryMs = Date.parse(story.expiresAt) - Date.parse(story.createdAt);
    assert.ok(expiryMs >= 23 * 60 * 60 * 1000 && expiryMs <= 25 * 60 * 60 * 1000, 'expiry is 24 hours');
    assert.ok(fs.existsSync(uploadPath(story.mediaPath)), 'image file is stored');

    const feed = await api('/api/stories', { cookie: cookies.owner });
    assert.equal(feed.status, 200, feed.text);
    const listed = feed.json.stories.find((item) => item.id === story.id);
    assert.ok(listed, 'story is in the feed');
    assert.equal(listed.caption, 'Morning clinic setup');
    assert.equal(listed.authorName, 'Story Owner');
    assert.equal(listed.mediaPath, story.mediaPath);

    const longCaption = await createStory(cookies.owner, { caption: 'a'.repeat(320) });
    assert.equal(longCaption.status, 201, longCaption.text);
    assert.equal(longCaption.json.story.caption.length, 300, 'caption is limited to 300 characters');

    for (const [label, cookie] of [
      ['author', cookies.owner],
      ['viewer', cookies.viewer],
      ['other signed-in member', cookies.outsider]
    ]) {
      const media = await fetchMedia(story.mediaPath, cookie);
      assert.equal(media.status, 200, `${label} can load public story media`);
      assert.equal(media.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await media.arrayBuffer()), PNG_BUFFER);
    }
    const anonymous = await fetchMedia(story.mediaPath, '');
    assert.equal(anonymous.status, 401, 'anonymous media request is rejected');

    for (const sample of [
      { label: 'mp4', mime: 'video/mp4', buffer: MP4_BUFFER, name: 'clip.mp4', ext: 'mp4' },
      { label: 'webm', mime: 'video/webm', buffer: WEBM_BUFFER, name: 'clip.webm', ext: 'webm' }
    ]) {
      const uploaded = await createStory(cookies.owner, {
        dataUrl: `data:${sample.mime};base64,${sample.buffer.toString('base64')}`,
        name: sample.name,
        caption: `${sample.label} caption`
      });
      assert.equal(uploaded.status, 201, uploaded.text);
      assert.equal(uploaded.json.story.mediaType, 'video');
      assert.match(uploaded.json.story.mediaPath, new RegExp(`\\.${sample.ext}$`));
      const media = await fetchMedia(uploaded.json.story.mediaPath, cookies.viewer);
      assert.equal(media.status, 200, `${sample.label} media loads for a viewer`);
      assert.equal(media.headers.get('content-type'), sample.mime);
      assert.deepEqual(Buffer.from(await media.arrayBuffer()), sample.buffer);
    }
  });

  await t.test('rejects unsupported formats, mismatched content and oversized files without orphan files', async () => {
    const filesBefore = listFiles(UPLOAD_DIR).sort();
    const invalidUploads = [
      { label: 'GIF', dataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', name: 'anim.gif' },
      { label: 'HEIC', dataUrl: 'data:image/heic;base64,AAAA', name: 'photo.heic' },
      { label: 'MOV', dataUrl: 'data:video/quicktime;base64,AAAA', name: 'clip.mov' },
      { label: 'text', dataUrl: 'data:text/plain;base64,SGVsbG8=', name: 'note.txt' },
      { label: 'wrong bytes for PNG', dataUrl: 'data:image/png;base64,AAAA', name: 'fake.png' },
      { label: 'extension mismatch', dataUrl: PNG_DATA_URL, name: 'photo.gif' }
    ];
    for (const item of invalidUploads) {
      const result = await createStory(cookies.outsider, {
        dataUrl: item.dataUrl,
        name: item.name,
        caption: item.label
      });
      assert.equal(result.status, 400, `${item.label}: ${result.status} ${result.text}`);
      assert.ok(result.json && result.json.error, `${item.label}: has a safe error message`);
      assert.doesNotMatch(result.text, /[A-Za-z]:\\|server\.js|uploads/i, `${item.label}: no server paths`);
    }

    const bigImage = Buffer.alloc(3 * 1024 * 1024 + 1, 0);
    const imageTooLarge = await createStory(cookies.outsider, {
      dataUrl: `data:image/png;base64,${bigImage.toString('base64')}`,
      name: 'too-big.png'
    });
    assert.equal(imageTooLarge.status, 413, imageTooLarge.text);
    assert.match(imageTooLarge.json.error, /3 MB/);

    const bigVideo = Buffer.alloc(8 * 1024 * 1024 + 1, 0);
    const videoTooLarge = await createStory(cookies.outsider, {
      dataUrl: `data:video/mp4;base64,${bigVideo.toString('base64')}`,
      name: 'too-big.mp4'
    });
    assert.equal(videoTooLarge.status, 413, videoTooLarge.text);
    assert.match(videoTooLarge.json.error, /8 MB/);

    const filesAfter = listFiles(UPLOAD_DIR).sort();
    assert.deepEqual(filesAfter, filesBefore, 'rejected uploads do not leave files behind');
  });

  await t.test('records views once, excludes the owner view and limits viewer lists to the owner', async () => {
    const created = await createStory(cookies.owner, {
      dataUrl: PNG_DATA_URL,
      name: 'viewed.png',
      caption: 'View test'
    });
    assert.equal(created.status, 201, created.text);
    const storyId = created.json.story.id;

    const viewerView = await api(`/api/stories/${storyId}/view`, {
      method: 'POST',
      cookie: cookies.viewer,
      body: {}
    });
    assert.equal(viewerView.status, 200, viewerView.text);
    const duplicateView = await api(`/api/stories/${storyId}/view`, {
      method: 'POST',
      cookie: cookies.viewer,
      body: {}
    });
    assert.equal(duplicateView.status, 200, duplicateView.text);
    const outsiderView = await api(`/api/stories/${storyId}/view`, {
      method: 'POST',
      cookie: cookies.outsider,
      body: {}
    });
    assert.equal(outsiderView.status, 200, outsiderView.text);
    const ownerView = await api(`/api/stories/${storyId}/view`, {
      method: 'POST',
      cookie: cookies.owner,
      body: {}
    });
    assert.equal(ownerView.status, 200, ownerView.text);

    const viewerFeed = await api('/api/stories', { cookie: cookies.viewer });
    const viewerItem = viewerFeed.json.stories.find((item) => item.id === storyId);
    assert.ok(viewerItem);
    assert.equal(viewerItem.viewed, true, 'viewed story is marked for the viewer');
    assert.equal(viewerItem.viewCount, 0, 'non-owners cannot see story view counts');

    const ownerFeed = await api('/api/stories', { cookie: cookies.owner });
    const ownerItem = ownerFeed.json.stories.find((item) => item.id === storyId);
    assert.equal(ownerItem.viewCount, 2);

    const adminLogin = await api('/api/login', {
      method: 'POST',
      body: { email: 'admin@stories.test', password: 'AdminPass123!' }
    });
    assert.equal(adminLogin.status, 200, adminLogin.text);
    const adminFeed = await api('/api/stories', { cookie: adminLogin.cookie });
    const adminItem = adminFeed.json.stories.find((item) => item.id === storyId);
    assert.ok(adminItem);
    assert.equal(adminItem.viewCount, 2, 'admins can see story view counts');

    const viewers = await api(`/api/stories/${storyId}/viewers`, { cookie: cookies.owner });
    assert.equal(viewers.status, 200, viewers.text);
    const viewerIds = viewers.json.viewers.map((item) => item.id);
    assert.ok(viewerIds.includes(ids.viewer));
    assert.ok(viewerIds.includes(ids.outsider));
    assert.ok(!viewerIds.includes(ids.owner), 'owner is not listed as a viewer');

    const forbidden = await api(`/api/stories/${storyId}/viewers`, { cookie: cookies.viewer });
    assert.equal(forbidden.status, 403, forbidden.text);
    const anonymous = await api(`/api/stories/${storyId}/viewers`, {});
    assert.equal(anonymous.status, 401, anonymous.text);
  });

  await t.test('admin can access the story viewers endpoint', async () => {
    const created = await createStory(cookies.owner, {
      dataUrl: PNG_DATA_URL,
      name: 'admin-viewers.png',
      caption: 'Admin viewers test'
    });
    assert.equal(created.status, 201, created.text);
    const storyId = created.json.story.id;
    await api(`/api/stories/${storyId}/view`, { method: 'POST', cookie: cookies.viewer, body: {} });

    const adminLogin = await api('/api/login', {
      method: 'POST',
      body: { email: 'admin@stories.test', password: 'AdminPass123!' }
    });
    assert.equal(adminLogin.status, 200, adminLogin.text);
    const viewers = await api(`/api/stories/${storyId}/viewers`, { cookie: adminLogin.cookie });
    assert.equal(viewers.status, 200, viewers.text);
    assert.ok(Array.isArray(viewers.json.viewers));
  });

  await t.test('enforces private accounts and accepted-connection audiences', async () => {
    const privacy = await api('/api/profile/privacy', {
      method: 'PATCH',
      cookie: cookies.privateAuthor,
      body: { isPrivate: true }
    });
    assert.equal(privacy.status, 200, privacy.text);

    const created = await createStory(cookies.privateAuthor, {
      dataUrl: PNG_DATA_URL,
      name: 'private-story.png',
      caption: 'Connections only'
    });
    assert.equal(created.status, 201, created.text);
    const story = created.json.story;

    const outsiderFeed = await api('/api/stories', { cookie: cookies.outsider });
    assert.ok(!outsiderFeed.json.stories.some((item) => item.id === story.id), 'non-connection cannot see story');
    assert.equal((await fetchMedia(story.mediaPath, cookies.outsider)).status, 404);
    assert.equal(
      (await api(`/api/stories/${story.id}/view`, { method: 'POST', cookie: cookies.outsider, body: {} })).status,
      404
    );

    // A pending connection request is not enough.
    const requested = await api(`/api/connections/${ids.privateAuthor}/request`, {
      method: 'POST',
      cookie: cookies.viewer,
      body: {}
    });
    assert.equal(requested.status, 201, requested.text);
    const pendingFeed = await api('/api/stories', { cookie: cookies.viewer });
    assert.ok(!pendingFeed.json.stories.some((item) => item.id === story.id), 'pending connection cannot see story');
    assert.equal((await fetchMedia(story.mediaPath, cookies.viewer)).status, 404);
    assert.equal(
      (await api(`/api/stories/${story.id}/view`, { method: 'POST', cookie: cookies.viewer, body: {} })).status,
      404
    );

    const accepted = await api(`/api/connections/${ids.viewer}/respond`, {
      method: 'POST',
      cookie: cookies.privateAuthor,
      body: { action: 'accept' }
    });
    assert.equal(accepted.status, 200, accepted.text);

    const connectedFeed = await api('/api/stories', { cookie: cookies.viewer });
    assert.ok(connectedFeed.json.stories.some((item) => item.id === story.id), 'connection can see story');
    const connectedMedia = await fetchMedia(story.mediaPath, cookies.viewer);
    assert.equal(connectedMedia.status, 200);
    assert.equal(connectedMedia.headers.get('content-type'), 'image/png');
    const connectedView = await api(`/api/stories/${story.id}/view`, {
      method: 'POST',
      cookie: cookies.viewer,
      body: {}
    });
    assert.equal(connectedView.status, 200, connectedView.text);
    const viewers = await api(`/api/stories/${story.id}/viewers`, { cookie: cookies.privateAuthor });
    assert.equal(viewers.status, 200, viewers.text);
    assert.ok(viewers.json.viewers.some((item) => item.id === ids.viewer));

    // Removing the connection removes access again.
    const disconnected = await api(`/api/connections/${ids.privateAuthor}`, {
      method: 'DELETE',
      cookie: cookies.viewer
    });
    assert.equal(disconnected.status, 200, disconnected.text);
    assert.equal((await fetchMedia(story.mediaPath, cookies.viewer)).status, 404, 'removed connection loses access');
    const afterFeed = await api('/api/stories', { cookie: cookies.viewer });
    assert.ok(!afterFeed.json.stories.some((item) => item.id === story.id));
  });

  await t.test('deletes only for the owner and removes the stored file safely', async () => {
    const created = await createStory(cookies.owner, {
      dataUrl: PNG_DATA_URL,
      name: 'delete-me.png',
      caption: 'Delete test'
    });
    assert.equal(created.status, 201, created.text);
    const story = created.json.story;
    const file = uploadPath(story.mediaPath);
    assert.ok(fs.existsSync(file));

    const viewerDelete = await api(`/api/stories/${story.id}`, { method: 'DELETE', cookie: cookies.viewer });
    assert.equal(viewerDelete.status, 403, viewerDelete.text);
    assert.ok(fs.existsSync(file), 'rejected delete keeps the file');
    const anonymousDelete = await api(`/api/stories/${story.id}`, { method: 'DELETE' });
    assert.equal(anonymousDelete.status, 401, anonymousDelete.text);

    const ownerDelete = await api(`/api/stories/${story.id}`, { method: 'DELETE', cookie: cookies.owner });
    assert.equal(ownerDelete.status, 200, ownerDelete.text);
    assert.ok(!fs.existsSync(file), 'delete removes the stored file');
    assert.equal((await fetchMedia(story.mediaPath, cookies.owner)).status, 404);
    const feed = await api('/api/stories', { cookie: cookies.owner });
    assert.ok(!feed.json.stories.some((item) => item.id === story.id));
    const again = await api(`/api/stories/${story.id}`, { method: 'DELETE', cookie: cookies.owner });
    assert.equal(again.status, 404, 'second delete is safe');

    const missingFileStory = await createStory(cookies.owner, { dataUrl: PNG_DATA_URL, name: 'missing.png' });
    assert.equal(missingFileStory.status, 201, missingFileStory.text);
    const missingFile = uploadPath(missingFileStory.json.story.mediaPath);
    fs.unlinkSync(missingFile);
    const deleteMissing = await api(`/api/stories/${missingFileStory.json.story.id}`, {
      method: 'DELETE',
      cookie: cookies.owner
    });
    assert.equal(deleteMissing.status, 200, 'delete works when the file is already missing');
  });

  await t.test('hides expired stories and cleans up rows/media only when enabled for local use', async () => {
    const expired = await createStory(cookies.viewer, { dataUrl: PNG_DATA_URL, name: 'expired.png' });
    const missing = await createStory(cookies.viewer, { dataUrl: PNG_DATA_URL, name: 'missing-cleanup.png' });
    const active = await createStory(cookies.owner, { dataUrl: PNG_DATA_URL, name: 'active.png' });
    const shared = await createStory(cookies.owner, { dataUrl: PNG_DATA_URL, name: 'shared.png' });
    assert.equal(expired.status, 201, expired.text);
    assert.equal(missing.status, 201, missing.text);
    assert.equal(active.status, 201, active.text);
    assert.equal(shared.status, 201, shared.text);
    const expiredStory = expired.json.story;
    const missingStory = missing.json.story;
    const activeFile = uploadPath(active.json.story.mediaPath);
    const sharedFile = uploadPath(shared.json.story.mediaPath);
    const missingFile = uploadPath(missingStory.mediaPath);
    const expiredFile = uploadPath(expiredStory.mediaPath);

    // A chat attachment that points at the same stored path must keep its file.
    const conversation = await api('/api/chat/conversations', {
      method: 'POST',
      cookie: cookies.owner,
      body: { type: 'direct', memberIds: [ids.viewer] }
    });
    assert.equal(conversation.status, 201, conversation.text);
    const message = await api(`/api/chat/conversations/${conversation.json.conversation.id}/messages`, {
      method: 'POST',
      cookie: cookies.owner,
      body: {
        body: 'Keep this referenced file',
        attachment: { name: 'referenced.png', dataUrl: PNG_DATA_URL }
      }
    });
    assert.equal(message.status, 201, message.text);
    fs.writeFileSync(path.join(UPLOAD_DIR, 'chat', 'unrelated-keep.txt'), 'keep');
    const unrelatedFile = path.join(UPLOAD_DIR, 'chat', 'unrelated-keep.txt');

    await stopServer();
    const past = '2000-01-01T00:00:00.000Z';
    withDb((database) => {
      database
        .prepare('UPDATE stories SET expires_at = ? WHERE id IN (?, ?, ?)')
        .run(past, expiredStory.id, missingStory.id, shared.json.story.id);
      database
        .prepare('UPDATE messages SET attachment_path = ? WHERE id = ?')
        .run(shared.json.story.mediaPath, message.json.message.id);
    });
    fs.unlinkSync(missingFile);

    // Default local start: cleanup is not enabled, so nothing is removed.
    await startServer({ STORY_CLEANUP_ENABLED: 'false' });
    const hiddenFeed = await api('/api/stories', { cookie: cookies.owner });
    assert.ok(!hiddenFeed.json.stories.some((item) => item.id === expiredStory.id), 'expired story is hidden');
    assert.equal((await fetchMedia(expiredStory.mediaPath, cookies.owner)).status, 404);
    assert.equal(
      (await api(`/api/stories/${expiredStory.id}/view`, {
        method: 'POST',
        cookie: cookies.owner,
        body: {}
      })).status,
      404
    );
    assert.equal(
      (await api(`/api/stories/${expiredStory.id}/viewers`, { cookie: cookies.viewer })).status,
      404
    );
    assert.ok(fs.existsSync(expiredFile), 'file stays while cleanup is disabled');
    await stopServer();
    withDb((database) => {
      const remaining = database
        .prepare('SELECT id FROM stories WHERE id IN (?, ?, ?)')
        .all(expiredStory.id, missingStory.id, shared.json.story.id);
      assert.equal(remaining.length, 3, 'rows stay while cleanup is disabled');
    });

    // Local cleanup run: expired rows and unused media are removed.
    await startServer({ STORY_CLEANUP_ENABLED: 'true' });
    assert.ok(!fs.existsSync(expiredFile), 'expired story file is removed');
    assert.ok(!fs.existsSync(missingFile), 'missing file stays absent');
    assert.ok(fs.existsSync(activeFile), 'active story file is kept');
    assert.ok(fs.existsSync(sharedFile), 'file referenced by a chat message is kept');
    assert.ok(fs.existsSync(unrelatedFile), 'unrelated upload file is kept');

    assert.equal((await fetchMedia(active.json.story.mediaPath, cookies.owner)).status, 200);
    const sharedMedia = await fetchMedia(shared.json.story.mediaPath, cookies.owner);
    assert.equal(sharedMedia.status, 200, 'chat attachment still loads after story cleanup');
    assert.deepEqual(Buffer.from(await sharedMedia.arrayBuffer()), PNG_BUFFER);
    assert.equal((await api('/api/health')).status, 200);

    await stopServer();
    withDb((database) => {
      const removed = database
        .prepare('SELECT id FROM stories WHERE id IN (?, ?, ?)')
        .all(expiredStory.id, missingStory.id, shared.json.story.id);
      assert.equal(removed.length, 0, 'expired rows are deleted');
      const activeRow = database.prepare('SELECT id FROM stories WHERE id = ?').get(active.json.story.id);
      assert.ok(activeRow, 'active story row is kept');
    });

    // A second run must be safe and change nothing.
    await startServer({ STORY_CLEANUP_ENABLED: 'true' });
    assert.equal((await api('/api/health')).status, 200);
    assert.ok(fs.existsSync(activeFile), 'active file remains after a second cleanup');
    assert.ok(fs.existsSync(sharedFile), 'shared file remains after a second cleanup');
    assert.ok(fs.existsSync(unrelatedFile), 'unrelated file remains after a second cleanup');
  });

  await t.test('production cleanup runs by default and can be disabled with an env override', async () => {
    const expired = await createStory(cookies.viewer, { dataUrl: PNG_DATA_URL, name: 'prod-expired.png' });
    const active = await createStory(cookies.owner, { dataUrl: PNG_DATA_URL, name: 'prod-active.png' });
    assert.equal(expired.status, 201, expired.text);
    assert.equal(active.status, 201, active.text);
    const expiredStory = expired.json.story;
    const activeStory = active.json.story;
    const expiredFile = uploadPath(expiredStory.mediaPath);
    const activeFile = uploadPath(activeStory.mediaPath);

    await stopServer();
    const past = '2000-01-01T00:00:00.000Z';
    withDb((database) => {
      database.prepare('UPDATE stories SET expires_at = ? WHERE id = ?').run(past, expiredStory.id);
    });

    await startServer({
      NODE_ENV: 'production',
      STORY_CLEANUP_ENABLED: undefined,
      APP_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    });
    assert.ok(!fs.existsSync(expiredFile), 'expired file is removed by default in production');
    assert.ok(fs.existsSync(activeFile), 'active file is kept by default in production');
    await stopServer();
    withDb((database) => {
      assert.equal(
        database.prepare('SELECT id FROM stories WHERE id = ?').get(expiredStory.id),
        undefined,
        'expired row is removed by default in production'
      );
      assert.ok(
        database.prepare('SELECT id FROM stories WHERE id = ?').get(activeStory.id),
        'active row is kept by default in production'
      );
    });

    const disabled = await (async () => {
      await startServer({ STORY_CLEANUP_ENABLED: 'false' });
      const result = await createStory(cookies.viewer, { dataUrl: PNG_DATA_URL, name: 'prod-disabled.png' });
      await stopServer();
      return result;
    })();
    assert.equal(disabled.status, 201, disabled.text);
    const disabledStory = disabled.json.story;
    const disabledFile = uploadPath(disabledStory.mediaPath);
    withDb((database) => {
      database.prepare('UPDATE stories SET expires_at = ? WHERE id = ?').run(past, disabledStory.id);
    });

    await startServer({
      NODE_ENV: 'production',
      STORY_CLEANUP_ENABLED: 'false',
      APP_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    });
    assert.ok(fs.existsSync(disabledFile), 'file stays when cleanup is disabled in production');
    await stopServer();
    withDb((database) => {
      assert.ok(
        database.prepare('SELECT id FROM stories WHERE id = ?').get(disabledStory.id),
        'row stays when cleanup is disabled in production'
      );
    });

    await startServer();
  });

  await t.test('blocked author stories are hidden and media access is revoked', async () => {
    await register('lateBlockedAuthor', 'Late Blocked Author', 'late-blocked@stories.test', 'optometrist');
    const created = await createStory(cookies.lateBlockedAuthor, {
      dataUrl: PNG_DATA_URL,
      name: 'late-blocked-story.png',
      caption: 'Late blocked story'
    });
    assert.equal(created.status, 201, created.text);
    const story = created.json.story;

    // Story is visible before the block.
    const beforeFeed = await api('/api/stories', { cookie: cookies.viewer });
    assert.ok(beforeFeed.json.stories.some((item) => item.id === story.id), 'story is visible before block');
    assert.equal((await fetchMedia(story.mediaPath, cookies.viewer)).status, 200, 'media loads before block');

    withDb((database) => {
      database.prepare('UPDATE users SET is_blocked = 1 WHERE id = ?').run(ids.lateBlockedAuthor);
    });

    const afterFeed = await api('/api/stories', { cookie: cookies.viewer });
    assert.ok(!afterFeed.json.stories.some((item) => item.id === story.id), 'story is hidden after block');
    assert.equal((await fetchMedia(story.mediaPath, cookies.viewer)).status, 404, 'media is denied after block');
    assert.equal(
      (await api(`/api/stories/${story.id}/view`, { method: 'POST', cookie: cookies.viewer, body: {} })).status,
      404
    );

    withDb((database) => {
      database.prepare('UPDATE users SET is_blocked = 0 WHERE id = ?').run(ids.lateBlockedAuthor);
    });
  });

  await t.test('rate limits story uploads per user and keeps existing IP limiters working', async () => {
    const createdIds = [];
    for (let index = 0; index < 20; index += 1) {
      const result = await createStory(cookies.limited, {
        dataUrl: PNG_DATA_URL,
        name: `limit-${index}.png`,
        caption: `Story ${index}`
      });
      assert.equal(result.status, 201, `upload ${index + 1}: ${result.text}`);
      createdIds.push(result.json.story.id);
    }
    const blocked = await createStory(cookies.limited, { dataUrl: PNG_DATA_URL, name: 'limit-21.png' });
    assert.equal(blocked.status, 429, blocked.text);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0, 'rate limit sets Retry-After');
    assert.match(blocked.json.error, /Too many story uploads/);

    const otherUser = await createStory(cookies.owner, { dataUrl: PNG_DATA_URL, name: 'not-limited.png' });
    assert.equal(otherUser.status, 201, 'story limiter is per user, not shared');

    for (const id of createdIds) {
      const deleted = await api(`/api/stories/${id}`, { method: 'DELETE', cookie: cookies.limited });
      assert.equal(deleted.status, 200, deleted.text);
    }
    for (const id of [otherUser.json.story.id]) {
      await api(`/api/stories/${id}`, { method: 'DELETE', cookie: cookies.owner });
    }

    // Existing limiters without keyFn still key by IP. 21 login attempts from
    // this test connection hit the 20-per-15-minutes limit.
    let limitedResponse = null;
    for (let attempt = 0; attempt < 21; attempt += 1) {
      const response = await api('/api/login', {
        method: 'POST',
        body: { email: 'owner@stories.test', password: 'WrongPassword123!' }
      });
      if (attempt < 20) assert.notEqual(response.status, 429, `attempt ${attempt + 1} is not limited`);
      else limitedResponse = response;
    }
    assert.equal(limitedResponse.status, 429, limitedResponse.text);
    assert.ok(Number(limitedResponse.headers.get('retry-after')) > 0);
  });

  await t.test('frontend includes required story create, viewer, accessibility and responsive controls', async () => {
    const ui = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app-home.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'app-extras.css'), 'utf8');

    assert.match(ui, /image\/jpeg,image\/png,image\/webp,video\/mp4,video\/webm/);
    assert.ok(!ui.includes('accept="image/*,video/*"'), 'old broad accept list is removed');
    assert.ok(ui.includes('STORY_IMAGE_MAX_BYTES = 3 * 1024 * 1024'));
    assert.ok(ui.includes('STORY_VIDEO_MAX_BYTES = 8 * 1024 * 1024'));
    assert.ok(ui.includes('maxlength="${STORY_CAPTION_MAX}"'));
    assert.ok(ui.includes('role="dialog"'));
    assert.ok(ui.includes('aria-modal="true"'));
    assert.ok(ui.includes('data-story-progress'));
    assert.ok(ui.includes('xhr.upload.onprogress'));
    assert.ok(ui.includes("event.key === 'Escape'"));
    assert.ok(ui.includes("event.key === 'ArrowLeft'"));
    assert.ok(ui.includes("event.key === 'ArrowRight'"));
    assert.ok(ui.includes('trapFocus(dialog, event)'));
    assert.ok(ui.includes('data-story-viewers-toggle'));
    assert.ok(ui.includes('viewersToggle.hidden = !isOwner'));
    assert.ok(ui.includes('deleteBtn.hidden = !isOwner'));
    assert.ok(ui.includes('story-viewer-open'));
    assert.ok(ui.includes('groupStories'));
    assert.ok(ui.includes('data-story-open-user'));
    assert.ok(ui.includes('video.muted = true'));
    assert.ok(ui.includes('video.playsInline = true'));
    assert.ok(ui.includes('video.removeAttribute(\'src\')'));
    assert.ok(!ui.includes('story-viewer-card'), 'old small viewer card is removed');

    assert.ok(css.includes('.stories-bar'));
    assert.ok(css.includes('.story-bubble'));
    assert.ok(css.includes('.story-viewer'));
    assert.ok(css.includes('.story-viewer-shell'));
    assert.ok(css.includes('.story-progress-bars'));
    assert.ok(css.includes('body.story-viewer-open'));
    assert.ok(css.includes('@media (max-width: 600px)'));
    assert.ok(css.includes('focus-visible'));
  });
});
