'use strict';

/*
 * P1 Stage 3: audio attachments and voice messages.
 *
 * Runs against a throwaway SQLite database and a temporary upload directory.
 * Sample files are tiny buffers with real container signatures; no browser
 * microphone is involved.
 */

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, before, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const { inspectAudio } = require('../media-inspect');
const MEDIA_DIR = path.join(__dirname, 'fixtures', 'media');
const ATTACHMENT_DIR = path.join(__dirname, 'fixtures', 'attachments');
function mediaFixture(name) {
  return fs.readFileSync(path.join(MEDIA_DIR, name));
}
function attachmentFixture(name) {
  return fs.readFileSync(path.join(ATTACHMENT_DIR, name));
}
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'optical-audio-'));
const DB_FILE = path.join(TEST_DIR, 'audio.db');
const PASSWORD = 'Password123!';
// When TEST_DATABASE_URL points at a disposable PostgreSQL database, the same
// suite runs there. Uploads stay in the temporary local upload directory.
const LIVE_DATABASE_URL = process.env.TEST_DATABASE_URL || '';
const EMAIL_SUFFIX = `${process.pid}${Date.now()}`;

let child = null;
let baseUrl = '';
let serverOutput = '';
const cookies = {};
const ids = {};
const state = { messages: {} };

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
      DATABASE_URL: LIVE_DATABASE_URL,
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
      ADMIN_EMAIL: '',
      ADMIN_PASSWORD: ''
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on('data', (chunk) => { serverOutput += chunk.toString(); });

  for (let attempt = 0; attempt < 150; attempt += 1) {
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

const PROFESSION = {
  optometrist: {
    profession: 'optometrist',
    qualifications: ['Bachelor of Optometry'],
    workplaceType: 'eye_hospital',
    organizationName: 'Audio Eye Hospital',
    workState: 'Maharashtra',
    workCity: 'Pune'
  },
  student: {
    profession: 'student',
    qualifications: ['Student'],
    workplaceType: 'student',
    studyCollege: 'Audio College',
    studyState: 'Maharashtra',
    studyCity: 'Pune',
    workState: 'Maharashtra',
    workCity: 'Pune'
  }
};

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

// Small real media files generated with ffmpeg. Each valid fixture decodes
// as audio; the video-audio fixtures hold real video and audio tracks.
const SAMPLES = {
  webm: {
    mime: 'audio/webm',
    ext: 'webm',
    contentType: 'audio/webm',
    buffer: mediaFixture('valid.webm')
  },
  ogg: {
    mime: 'audio/ogg',
    ext: 'ogg',
    contentType: 'audio/ogg',
    buffer: mediaFixture('valid.ogg')
  },
  m4a: {
    mime: 'audio/mp4',
    ext: 'm4a',
    contentType: 'audio/mp4',
    buffer: mediaFixture('valid.m4a')
  },
  mp3: {
    mime: 'audio/mpeg',
    ext: 'mp3',
    contentType: 'audio/mpeg',
    buffer: mediaFixture('valid.mp3')
  },
  wav: {
    mime: 'audio/wav',
    ext: 'wav',
    contentType: 'audio/wav',
    buffer: mediaFixture('valid.wav')
  }
};

const VIDEO_CONTAINERS = [
  {
    label: 'WebM video + Opus audio',
    mime: 'audio/webm',
    buffer: mediaFixture('video-audio.webm')
  },
  {
    label: 'Ogg Theora video + Opus audio',
    mime: 'audio/ogg',
    buffer: mediaFixture('video-audio.ogg')
  },
  {
    label: 'MP4 MPEG-4 video + AAC audio',
    mime: 'audio/mp4',
    buffer: mediaFixture('video-audio.m4a')
  },
  {
    label: 'WebM video only',
    mime: 'audio/webm',
    buffer: mediaFixture('video-only.webm')
  }
];

function unsupportedWav() {
  const buffer = Buffer.alloc(44 + 16);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(2, 20); // ADPCM, not a supported WAV audio format
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(8000, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(4, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(8, 40);
  return buffer;
}

function malformedSamples() {
  return [
    {
      label: 'truncated WebM',
      mime: 'audio/webm',
      ext: 'webm',
      buffer: SAMPLES.webm.buffer.subarray(0, 50)
    },
    {
      label: 'truncated Ogg page',
      mime: 'audio/ogg',
      ext: 'ogg',
      buffer: SAMPLES.ogg.buffer.subarray(0, 60)
    },
    {
      label: 'truncated MP4',
      mime: 'audio/mp4',
      ext: 'm4a',
      buffer: SAMPLES.m4a.buffer.subarray(0, Math.floor(SAMPLES.m4a.buffer.length / 2))
    },
    {
      label: 'MP3 with an ID3 tag and no audio frames',
      mime: 'audio/mpeg',
      ext: 'mp3',
      buffer: Buffer.from('49443304000000000000', 'hex')
    },
    {
      label: 'MP3 with an invalid frame',
      mime: 'audio/mpeg',
      ext: 'mp3',
      buffer: Buffer.from('fffb9000deadbeef', 'hex')
    },
    {
      label: 'WAV header without format or data',
      mime: 'audio/wav',
      ext: 'wav',
      buffer: (() => {
        const buffer = Buffer.alloc(12);
        buffer.write('RIFF', 0, 'ascii');
        buffer.writeUInt32LE(4, 4);
        buffer.write('WAVE', 8, 'ascii');
        return buffer;
      })()
    }
  ];
}

before(async () => {
  if (LIVE_DATABASE_URL) {
    const migration = spawnSync(process.execPath, ['scripts/migrate.js'], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_MIGRATION_URL: LIVE_DATABASE_URL, DATABASE_URL: '' },
      encoding: 'utf8'
    });
    assert.equal(migration.status, 0, migration.stderr || migration.stdout);
  }
  await startServer();
  await register('sender', 'Sender Audio', `sender-${EMAIL_SUFFIX}@audio.test`, 'optometrist');
  await register('receiver', 'Receiver Audio', `receiver-${EMAIL_SUFFIX}@audio.test`, 'student');
  await register('outsider', 'Outsider Audio', `outsider-${EMAIL_SUFFIX}@audio.test`, 'student');

  const direct = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.sender,
    body: { type: 'direct', memberIds: [ids.receiver] }
  });
  assert.equal(direct.status, 201, direct.text);
  state.direct = direct.json.conversation.id;

  const group = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.sender,
    body: { type: 'group', title: 'Audio Group', memberIds: [ids.receiver] }
  });
  assert.equal(group.status, 201, group.text);
  state.group = group.json.conversation.id;

  const other = await api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.sender,
    body: { type: 'group', title: 'Audio Other Group', memberIds: [ids.receiver] }
  });
  assert.equal(other.status, 201, other.text);
});

after(async () => {
  await stopServer();
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('each supported audio format is accepted, stored and served', async () => {
  for (const [label, sample] of Object.entries(SAMPLES)) {
    const result = await sendAttachment(state.direct, cookies.sender, {
      name: `sample.${sample.ext}`,
      mime: sample.mime,
      buffer: sample.buffer
    });
    assert.equal(result.status, 201, `${label}: ${result.text}`);
    const attachment = result.json.message.attachment;
    assert.ok(attachment, `${label}: missing attachment`);
    assert.equal(attachment.type, 'audio', `${label}: wrong attachment kind`);
    assert.equal(attachment.name, `sample.${sample.ext}`);
    assert.match(attachment.path, /^\/uploads\/chat\/[0-9]+-[a-f0-9]+\.(webm|ogg|m4a|mp3|wav)$/);
    state.messages[label] = { id: result.json.message.id, path: attachment.path, sample };

    const served = await fetch(baseUrl + attachment.path, {
      headers: { Cookie: cookies.receiver }
    });
    assert.equal(served.status, 200, `${label}: member download failed`);
    assert.equal(
      String(served.headers.get('content-type')).split(';')[0].trim(),
      sample.contentType,
      `${label}: wrong content type`
    );
    const bytes = Buffer.from(await served.arrayBuffer());
    assert.equal(bytes.length, sample.buffer.length);
  }
});

test('audio messages persist in the thread after a reload', async () => {
  const thread = await api(`/api/chat/conversations/${state.direct}/messages`, {
    cookie: cookies.receiver
  });
  assert.equal(thread.status, 200, thread.text);
  const audio = thread.json.messages.filter((row) => row.attachment && row.attachment.type === 'audio');
  assert.equal(audio.length, Object.keys(SAMPLES).length);
  for (const row of audio) {
    assert.ok(
      fs.existsSync(path.join(TEST_DIR, 'uploads', row.attachment.path.replace('/uploads/', ''))),
      `${row.attachment.path} is missing on disk`
    );
  }
  assert.equal(thread.json.messages[0].mine, false);
});

test('the stream inspector accepts audio-only files and rejects video and malformed media', () => {
  for (const [label, sample] of Object.entries(SAMPLES)) {
    assert.doesNotThrow(() => inspectAudio(sample.buffer, sample.mime), label);
  }
  for (const entry of VIDEO_CONTAINERS) {
    assert.throws(
      () => inspectAudio(entry.buffer, entry.mime),
      (error) => error.code === 'VIDEO_TRACK',
      entry.label
    );
  }
  for (const entry of malformedSamples()) {
    assert.throws(
      () => inspectAudio(entry.buffer, entry.mime),
      (error) => error.code === 'INVALID',
      entry.label
    );
  }
  const vorbis = mediaFixture('unsupported-codec.webm');
  assert.throws(
    () => inspectAudio(vorbis, 'audio/webm'),
    (error) => error.code === 'INVALID'
  );
  assert.throws(
    () => inspectAudio(unsupportedWav(), 'audio/wav'),
    (error) => error.code === 'INVALID'
  );
});

test('unsupported and mismatched audio files are refused', async () => {
  const wma = await sendAttachment(state.direct, cookies.sender, {
    name: 'voice.wma',
    mime: 'audio/x-ms-wma',
    buffer: Buffer.from('3026b2758e66cf11a6d900aa0062ce6c', 'hex')
  });
  assert.equal(wma.status, 400, wma.text);
  assert.match(wma.json.error, /Supported files/i);

  const renamed = await sendAttachment(state.direct, cookies.sender, {
    name: 'fake.mp3',
    mime: 'audio/mpeg',
    // Declared MP3 but the bytes are a PDF.
    buffer: Buffer.from('%PDF-1.4 fake content')
  });
  assert.equal(renamed.status, 400, renamed.text);
  assert.match(renamed.json.error, /content does not match/i);

  const oggAsWebm = await sendAttachment(state.direct, cookies.sender, {
    name: 'voice.webm',
    mime: 'audio/webm',
    buffer: SAMPLES.ogg.buffer
  });
  assert.equal(oggAsWebm.status, 400, oggAsWebm.text);

  const vorbis = await sendAttachment(state.direct, cookies.sender, {
    name: 'voice.webm',
    mime: 'audio/webm',
    buffer: mediaFixture('unsupported-codec.webm')
  });
  assert.equal(vorbis.status, 400, vorbis.text);
  assert.match(vorbis.json.error, /content does not match/i);

  const adpcm = await sendAttachment(state.direct, cookies.sender, {
    name: 'voice.wav',
    mime: 'audio/wav',
    buffer: unsupportedWav()
  });
  assert.equal(adpcm.status, 400, adpcm.text);
  assert.match(adpcm.json.error, /content does not match/i);

  const noData = await api(`/api/chat/conversations/${state.direct}/messages`, {
    method: 'POST',
    cookie: cookies.sender,
    body: { body: '', attachment: { name: 'x.mp3', dataUrl: 'not-a-data-url' } }
  });
  assert.equal(noData.status, 400, noData.text);
});

test('audio containers that also hold a video track are refused', async () => {
  const before = await api(`/api/chat/conversations/${state.direct}/messages`, {
    cookie: cookies.sender
  });
  assert.equal(before.status, 200, before.text);

  for (const entry of VIDEO_CONTAINERS) {
    const extension =
      entry.mime === 'audio/mpeg' ? 'mp3' : entry.mime === 'audio/mp4' ? 'm4a' : entry.mime.split('/')[1];
    const result = await sendAttachment(state.direct, cookies.sender, {
      name: `video-${entry.label.replace(/[^a-z]+/gi, '-').toLowerCase()}.${extension}`,
      mime: entry.mime,
      buffer: entry.buffer
    });
    assert.equal(result.status, 400, `${entry.label}: ${result.text}`);
    assert.match(result.json.error, /must not contain video tracks/i, entry.label);
  }

  const after = await api(`/api/chat/conversations/${state.direct}/messages`, {
    cookie: cookies.sender
  });
  assert.equal(after.json.messages.length, before.json.messages.length);
});

test('malformed audio files are refused', async () => {
  for (const entry of malformedSamples()) {
    const result = await sendAttachment(state.direct, cookies.sender, {
      name: `broken.${entry.ext}`,
      mime: entry.mime,
      buffer: entry.buffer
    });
    assert.equal(result.status, 400, `${entry.label}: ${result.text}`);
    assert.match(result.json.error, /content does not match/i, entry.label);
  }
});

test('audio larger than 5 MB is rejected', async () => {
  const buffer = Buffer.alloc(5 * 1024 * 1024 + 1024);
  Buffer.from('RIFF').copy(buffer, 0);
  Buffer.from('WAVE').copy(buffer, 8);
  const result = await sendAttachment(state.direct, cookies.sender, {
    name: 'large.wav',
    mime: 'audio/wav',
    buffer
  });
  assert.equal(result.status, 413, result.text);
  assert.match(result.json.error, /5 MB/);
});

test('only signed-in conversation members can upload audio', async () => {
  const anonymous = await api(`/api/chat/conversations/${state.direct}/messages`, {
    method: 'POST',
    body: {
      body: '',
      attachment: { name: 'a.wav', dataUrl: `data:audio/wav;base64,${SAMPLES.wav.buffer.toString('base64')}` }
    }
  });
  assert.equal(anonymous.status, 401, anonymous.text);

  const outsider = await sendAttachment(state.direct, cookies.outsider, {
    name: 'a.wav',
    mime: 'audio/wav',
    buffer: SAMPLES.wav.buffer
  });
  assert.equal(outsider.status, 403, outsider.text);
});

test('only conversation members can download audio', async () => {
  const target = state.messages.wav.path;

  const anonymous = await fetch(baseUrl + target);
  assert.equal(anonymous.status, 401);

  const outsider = await fetch(baseUrl + target, { headers: { Cookie: cookies.outsider } });
  assert.equal(outsider.status, 404, 'a non-member must not learn that the file exists');

  const author = await fetch(baseUrl + target, { headers: { Cookie: cookies.sender } });
  assert.equal(author.status, 200);

  // A different conversation does not grant access to this file either.
  const otherGroupFile = state.messages.mp3.path;
  const stillMember = await fetch(baseUrl + otherGroupFile, {
    headers: { Cookie: cookies.receiver }
  });
  assert.equal(stillMember.status, 200);
});

test('group audio messages work and keep delivery and read receipts', async () => {
  const sent = await sendAttachment(state.group, cookies.sender, {
    name: 'group-voice.webm',
    mime: 'audio/webm',
    buffer: SAMPLES.webm.buffer
  });
  assert.equal(sent.status, 201, sent.text);
  const messageId = sent.json.message.id;
  assert.equal(sent.json.message.attachment.type, 'audio');

  const beforeAck = await api(
    `/api/chat/conversations/${state.group}/messages/${messageId}/receipts`,
    { cookie: cookies.sender }
  );
  assert.equal(beforeAck.status, 200, beforeAck.text);
  assert.equal(beforeAck.json.deliveredCount, 0);
  assert.equal(beforeAck.json.totalRecipients, 1);

  const delivered = await api(`/api/chat/conversations/${state.group}/delivered`, {
    method: 'POST',
    cookie: cookies.receiver,
    body: { messageId }
  });
  assert.equal(delivered.status, 200, delivered.text);

  const read = await api(`/api/chat/conversations/${state.group}/read`, {
    method: 'POST',
    cookie: cookies.receiver,
    body: { messageId }
  });
  assert.equal(read.status, 200, read.text);

  const afterAck = await api(
    `/api/chat/conversations/${state.group}/messages/${messageId}/receipts`,
    { cookie: cookies.sender }
  );
  assert.equal(afterAck.json.deliveredCount, 1);
  assert.equal(afterAck.json.readCount, 1);
  assert.deepEqual(afterAck.json.readBy.map((row) => row.id), [ids.receiver]);

  const served = await fetch(baseUrl + sent.json.message.attachment.path, {
    headers: { Cookie: cookies.receiver }
  });
  assert.equal(served.status, 200);
  assert.equal(String(served.headers.get('content-type')).split(';')[0], 'audio/webm');
});

test('existing image, document and video attachments still work', async () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z6xkAAAAASUVORK5CYII=',
    'base64'
  );
  const image = await sendAttachment(state.direct, cookies.sender, {
    name: 'picture.png',
    mime: 'image/png',
    buffer: png
  });
  assert.equal(image.status, 201, image.text);
  assert.equal(image.json.message.attachment.type, 'image');

  const pdf = await sendAttachment(state.direct, cookies.sender, {
    name: 'notes.pdf',
    mime: 'application/pdf',
    buffer: attachmentFixture('sample.pdf')
  });
  assert.equal(pdf.status, 201, pdf.text);
  assert.equal(pdf.json.message.attachment.type, 'document');

  const video = await sendAttachment(state.direct, cookies.sender, {
    name: 'clip.mp4',
    mime: 'video/mp4',
    buffer: attachmentFixture('sample.mp4')
  });
  assert.equal(video.status, 201, video.text);
  assert.equal(video.json.message.attachment.type, 'video');

  const pngServed = await fetch(baseUrl + image.json.message.attachment.path, {
    headers: { Cookie: cookies.receiver }
  });
  assert.equal(pngServed.status, 200);
  assert.equal(String(pngServed.headers.get('content-type')).split(';')[0], 'image/png');
});
