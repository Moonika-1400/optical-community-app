'use strict';

/*
 * P1 Stage 4: image chat attachments.
 * Runs with isolated SQLite (or disposable PostgreSQL via TEST_DATABASE_URL),
 * temporary uploads and test-only accounts.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test, before, after } = require('node:test');
const { createChatTestApp } = require('./support/chat-test-app');

const app = createChatTestApp('images');
let directId = 0;
const state = { files: {} };

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z6xkAAAAASUVORK5CYII=';

const IMAGE_SAMPLES = {
  jpeg: {
    mime: 'image/jpeg',
    contentType: 'image/jpeg',
    ext: 'jpg',
    name: 'retina-photo.jpg',
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
  },
  png: {
    mime: 'image/png',
    contentType: 'image/png',
    ext: 'png',
    name: 'screening-chart.png',
    buffer: Buffer.from(PNG_BASE64, 'base64')
  },
  webp: {
    mime: 'image/webp',
    contentType: 'image/webp',
    ext: 'webp',
    name: 'fundus-image.webp',
    buffer: (() => {
      const buffer = Buffer.alloc(12);
      buffer.write('RIFF', 0, 'ascii');
      buffer.writeUInt32LE(4, 4);
      buffer.write('WEBP', 8, 'ascii');
      return buffer;
    })()
  }
};

before(async () => {
  await app.start();
  await app.register('sender', 'Image Sender', 'optometrist');
  await app.register('receiver', 'Image Receiver', 'student');
  await app.register('third', 'Image Third', 'student');
  await app.register('outsider', 'Image Outsider', 'student');

  const direct = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: app.cookies.sender,
    body: { type: 'direct', memberIds: [app.ids.receiver] }
  });
  assert.equal(direct.status, 201, direct.text);
  directId = direct.json.conversation.id;

  // A third user is in another conversation with the sender, but not in the
  // personal chat. This checks conversation-level isolation.
  const other = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: app.cookies.sender,
    body: { type: 'group', title: 'Other Image Group', memberIds: [app.ids.third] }
  });
  assert.equal(other.status, 201, other.text);
});

after(async () => {
  await app.stop();
});

test('images: JPEG, PNG and WebP upload and download work for members', async () => {
  for (const [key, sample] of Object.entries(IMAGE_SAMPLES)) {
    const sent = await app.sendAttachment(directId, app.cookies.sender, sample);
    assert.equal(sent.status, 201, `${key}: ${sent.text}`);
    const attachment = sent.json.message.attachment;
    assert.ok(attachment, `${key}: missing attachment`);
    assert.equal(attachment.type, 'image');
    assert.equal(attachment.name, sample.name);
    assert.match(
      attachment.path,
      new RegExp(`^/uploads/chat/[0-9]+-[a-f0-9]+\\.${sample.ext}$`)
    );
    state.files[key] = {
      ...sample,
      path: attachment.path,
      messageId: sent.json.message.id
    };

    const served = await fetch(app.baseUrl + attachment.path, {
      headers: { Cookie: app.cookies.receiver }
    });
    assert.equal(served.status, 200, `${key}: member download failed`);
    assert.equal(
      String(served.headers.get('content-type')).split(';')[0].trim(),
      sample.contentType
    );
    assert.deepEqual(Buffer.from(await served.arrayBuffer()), sample.buffer, `${key}: bytes differ`);

    const download = await fetch(`${app.baseUrl}${attachment.path}?download=1`, {
      headers: { Cookie: app.cookies.receiver }
    });
    assert.equal(download.status, 200, `${key}: attachment download failed`);
    const disposition = download.headers.get('content-disposition') || '';
    assert.match(disposition, /^attachment;/i);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), sample.buffer);
  }
});

test('images: authorized members can access uploaded images', async () => {
  for (const key of Object.keys(IMAGE_SAMPLES)) {
    const file = state.files[key];
    const asSender = await fetch(app.baseUrl + file.path, {
      headers: { Cookie: app.cookies.sender }
    });
    assert.equal(asSender.status, 200, `${key}: sender could not access image`);
    const asReceiver = await fetch(app.baseUrl + file.path, {
      headers: { Cookie: app.cookies.receiver }
    });
    assert.equal(asReceiver.status, 200, `${key}: receiver could not access image`);
  }
});

test('images: invalid signatures, truncated data, mismatches and unsupported types are refused', async () => {
  const beforeThread = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.sender
  });
  const beforeCount = beforeThread.json.messages.length;
  const beforeFiles = app.storedChatFiles().length;

  const fakePng = Buffer.from([0x89, 0x50]); // truncated magic bytes
  const fakeJpeg = Buffer.from([0xff, 0xd8]); // truncated magic bytes
  const fakeWebp = Buffer.from('RIFF'); // truncated magic bytes
  const pdfBytes = Buffer.from('%PDF-1.4 fake image');
  const textBytes = Buffer.from('plain text declared as image');

  const cases = [
    { label: 'truncated PNG magic', name: 'bad.png', mime: 'image/png', buffer: fakePng },
    { label: 'truncated JPEG magic', name: 'bad.jpg', mime: 'image/jpeg', buffer: fakeJpeg },
    { label: 'truncated WebP magic', name: 'bad.webp', mime: 'image/webp', buffer: fakeWebp },
    { label: 'PDF bytes declared as PNG', name: 'fake.png', mime: 'image/png', buffer: pdfBytes },
    { label: 'text bytes declared as JPEG', name: 'fake.jpg', mime: 'image/jpeg', buffer: textBytes },
    { label: 'empty-ish buffer declared as WebP', name: 'empty.webp', mime: 'image/webp', buffer: Buffer.alloc(0) },
    { label: 'unsupported image MIME type', name: 'clip.gif', mime: 'image/gif', buffer: IMAGE_SAMPLES.png.buffer },
    { label: 'file name extension does not match the type', name: 'photo.png', mime: 'image/jpeg', buffer: IMAGE_SAMPLES.jpeg.buffer }
  ];

  for (const entry of cases) {
    const result = await app.sendAttachment(directId, app.cookies.sender, entry);
    assert.equal(result.status, 400, `${entry.label}: ${result.text}`);
  }

  const afterThread = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.sender
  });
  assert.equal(afterThread.json.messages.length, beforeCount, 'rejected images created messages');
  assert.equal(app.storedChatFiles().length, beforeFiles, 'rejected images left stored files');
});

test('images: cross-format MIME and signature mismatches are rejected', async () => {
  const beforeThread = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.sender
  });
  const beforeCount = beforeThread.json.messages.length;
  const beforeFiles = app.storedChatFiles().length;

  const crossCases = [
    { label: 'PNG bytes declared as JPEG', name: 'mismatch.jpg', mime: 'image/jpeg', buffer: IMAGE_SAMPLES.png.buffer },
    { label: 'PNG bytes declared as WebP', name: 'mismatch.webp', mime: 'image/webp', buffer: IMAGE_SAMPLES.png.buffer },
    { label: 'JPEG bytes declared as PNG', name: 'mismatch.png', mime: 'image/png', buffer: IMAGE_SAMPLES.jpeg.buffer },
    { label: 'JPEG bytes declared as WebP', name: 'mismatch.webp', mime: 'image/webp', buffer: IMAGE_SAMPLES.jpeg.buffer },
    { label: 'WebP bytes declared as JPEG', name: 'mismatch.jpg', mime: 'image/jpeg', buffer: IMAGE_SAMPLES.webp.buffer },
    { label: 'WebP bytes declared as PNG', name: 'mismatch.png', mime: 'image/png', buffer: IMAGE_SAMPLES.webp.buffer }
  ];

  for (const entry of crossCases) {
    const result = await app.sendAttachment(directId, app.cookies.sender, entry);
    assert.equal(result.status, 400, `${entry.label}: ${result.text}`);
  }

  const afterThread = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.sender
  });
  assert.equal(afterThread.json.messages.length, beforeCount, 'cross-format mismatches created messages');
  assert.equal(app.storedChatFiles().length, beforeFiles, 'cross-format mismatches left stored files');
});

test('images: files larger than 3 MB are rejected', async () => {
  const before = app.storedChatFiles().length;
  const oversized = Buffer.alloc(3 * 1024 * 1024 + 1024);
  const result = await app.sendAttachment(directId, app.cookies.sender, {
    name: 'too-large.png',
    mime: 'image/png',
    buffer: oversized
  });
  assert.equal(result.status, 413, result.text);
  assert.match(result.json.error, /3 MB/);
  assert.equal(app.storedChatFiles().length, before);
});

test('images: non-members cannot upload or download private image files', async () => {
  const target = state.files.png.path;

  const anonymous = await fetch(app.baseUrl + target);
  assert.equal(anonymous.status, 401);

  const outsider = await fetch(app.baseUrl + target, {
    headers: { Cookie: app.cookies.outsider }
  });
  assert.equal(outsider.status, 404, 'a non-member must not learn that the file exists');

  const otherConversation = await fetch(app.baseUrl + target, {
    headers: { Cookie: app.cookies.third }
  });
  assert.equal(otherConversation.status, 404, 'another conversation must not grant access');

  const anonymousUpload = await app.api(`/api/chat/conversations/${directId}/messages`, {
    method: 'POST',
    body: {
      body: '',
      attachment: {
        name: 'anon.png',
        dataUrl: `data:image/png;base64,${IMAGE_SAMPLES.png.buffer.toString('base64')}`
      }
    }
  });
  assert.equal(anonymousUpload.status, 401, anonymousUpload.text);

  const outsiderUpload = await app.sendAttachment(directId, app.cookies.outsider, IMAGE_SAMPLES.png);
  assert.equal(outsiderUpload.status, 403, outsiderUpload.text);

  const nonMemberUpload = await app.sendAttachment(directId, app.cookies.third, IMAGE_SAMPLES.png);
  assert.equal(nonMemberUpload.status, 403, nonMemberUpload.text);

  const outsiderDownload = await fetch(`${app.baseUrl}${target}?download=1`, {
    headers: { Cookie: app.cookies.outsider }
  });
  assert.equal(outsiderDownload.status, 404);

  const anonymousDownload = await fetch(`${app.baseUrl}${target}?download=1`);
  assert.equal(anonymousDownload.status, 401);
});