'use strict';

/*
 * P1 Stage 4: video chat attachments.
 * Runs with isolated SQLite (or disposable PostgreSQL via TEST_DATABASE_URL),
 * temporary uploads and test-only accounts.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test, before, after } = require('node:test');
const {
  createChatTestApp,
  mediaFixture,
  attachmentFixture
} = require('./support/chat-test-app');

const app = createChatTestApp('video');
let directId = 0;
let groupId = 0;
const state = { files: {}, groupMessageId: 0 };

const VIDEO_SAMPLES = {
  mp4: {
    mime: 'video/mp4',
    contentType: 'video/mp4',
    name: 'clinic-walkthrough.mp4',
    buffer: attachmentFixture('sample.mp4')
  },
  webm: {
    mime: 'video/webm',
    contentType: 'video/webm',
    name: 'screening-clip.webm',
    buffer: attachmentFixture('sample.webm')
  },
  silentWebm: {
    mime: 'video/webm',
    contentType: 'video/webm',
    name: 'muted-demo.webm',
    buffer: mediaFixture('video-only.webm')
  }
};

before(async () => {
  await app.start();
  await app.register('sender', 'Video Sender', 'optometrist');
  await app.register('receiver', 'Video Receiver', 'student');
  await app.register('third', 'Video Third', 'student');
  await app.register('outsider', 'Video Outsider', 'student');

  const direct = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: app.cookies.sender,
    body: { type: 'direct', memberIds: [app.ids.receiver] }
  });
  assert.equal(direct.status, 201, direct.text);
  directId = direct.json.conversation.id;

  const group = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: app.cookies.sender,
    body: {
      type: 'group',
      title: 'Video Clinical Group',
      memberIds: [app.ids.receiver, app.ids.third]
    }
  });
  assert.equal(group.status, 201, group.text);
  groupId = group.json.conversation.id;

  // A third user is in another conversation with the sender, but not in the
  // personal chat. This checks conversation-level isolation.
  const other = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: app.cookies.sender,
    body: { type: 'group', title: 'Other Video Group', memberIds: [app.ids.third] }
  });
  assert.equal(other.status, 201, other.text);
});

after(async () => {
  await app.stop();
});

test('video: MP4 and WebM upload, range streaming and download work for members', async () => {
  for (const [key, sample] of Object.entries(VIDEO_SAMPLES)) {
    const sent = await app.sendAttachment(directId, app.cookies.sender, sample);
    assert.equal(sent.status, 201, `${key}: ${sent.text}`);
    const attachment = sent.json.message.attachment;
    assert.ok(attachment, `${key}: missing attachment`);
    assert.equal(attachment.type, 'video');
    assert.equal(attachment.name, sample.name);
    assert.match(
      attachment.path,
      new RegExp(`^/uploads/chat/[0-9]+-[a-f0-9]+\\.${sample.name.split('.').pop()}$`)
    );
    state.files[key] = {
      ...sample,
      path: attachment.path,
      messageId: sent.json.message.id
    };

    const full = await fetch(app.baseUrl + attachment.path, {
      headers: { Cookie: app.cookies.receiver }
    });
    assert.equal(full.status, 200, `${key}: member download failed`);
    assert.equal(full.headers.get('content-type'), sample.contentType);
    assert.match(full.headers.get('accept-ranges') || '', /bytes/);
    assert.equal(Number(full.headers.get('content-length')), sample.buffer.length);
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), sample.buffer, `${key}: bytes differ`);

    const range = await fetch(app.baseUrl + attachment.path, {
      headers: { Cookie: app.cookies.receiver, Range: 'bytes=0-31' }
    });
    assert.equal(range.status, 206, `${key}: range request failed`);
    assert.equal(range.headers.get('content-range'), `bytes 0-31/${sample.buffer.length}`);
    assert.equal(Number(range.headers.get('content-length')), 32);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), sample.buffer.subarray(0, 32));

    const suffix = await fetch(app.baseUrl + attachment.path, {
      headers: { Cookie: app.cookies.receiver, Range: 'bytes=-16' }
    });
    assert.equal(suffix.status, 206, `${key}: suffix range failed`);
    assert.deepEqual(
      Buffer.from(await suffix.arrayBuffer()),
      sample.buffer.subarray(sample.buffer.length - 16)
    );

    const badRange = await fetch(app.baseUrl + attachment.path, {
      headers: { Cookie: app.cookies.receiver, Range: 'bytes=99999999-' }
    });
    assert.equal(badRange.status, 416, `${key}: invalid range must be refused`);
    assert.equal(badRange.headers.get('content-range'), `bytes */${sample.buffer.length}`);

    const download = await fetch(`${app.baseUrl}${attachment.path}?download=1`, {
      headers: { Cookie: app.cookies.receiver }
    });
    assert.equal(download.status, 200, `${key}: download failed`);
    assert.equal(download.headers.get('content-type'), sample.contentType);
    const disposition = download.headers.get('content-disposition') || '';
    assert.match(disposition, /^attachment;/i);
    assert.match(disposition, new RegExp(`filename="${sample.name.replace(/[.]/g, '\\.')}"`));
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), sample.buffer);
  }
});

test('video: sender and recipient see the same persisted messages after reopening', async () => {
  const asSender = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.sender
  });
  const asReceiver = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.receiver
  });
  assert.equal(asSender.status, 200, asSender.text);
  assert.equal(asReceiver.status, 200, asReceiver.text);

  const senderVideos = asSender.json.messages.filter(
    (row) => row.attachment && row.attachment.type === 'video'
  );
  const receiverVideos = asReceiver.json.messages.filter(
    (row) => row.attachment && row.attachment.type === 'video'
  );
  assert.equal(senderVideos.length, Object.keys(VIDEO_SAMPLES).length);
  assert.deepEqual(
    receiverVideos.map((row) => [row.id, row.attachment.path, row.attachment.name]),
    senderVideos.map((row) => [row.id, row.attachment.path, row.attachment.name])
  );
  assert.ok(senderVideos.every((row) => row.mine === true));
  assert.ok(receiverVideos.every((row) => row.mine === false));
  for (const row of receiverVideos) {
    assert.ok(fs.existsSync(app.uploadPath(row.attachment.path)), `${row.attachment.path} is missing`);
  }

  // Reopening fetches the same persisted rows again.
  const reopened = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.receiver
  });
  assert.deepEqual(
    reopened.json.messages.map((row) => [row.id, row.attachment && row.attachment.path]),
    asReceiver.json.messages.map((row) => [row.id, row.attachment && row.attachment.path])
  );
});

test('video: group members exchange videos and receipts and unread counts stay correct', async () => {
  const sent = await app.sendAttachment(groupId, app.cookies.sender, {
    name: 'group-teaching-clip.webm',
    mime: 'video/webm',
    buffer: mediaFixture('video-only.webm')
  });
  assert.equal(sent.status, 201, sent.text);
  const message = sent.json.message;
  assert.equal(message.attachment.type, 'video');
  state.groupMessageId = message.id;
  state.files.group = { path: message.attachment.path };
  assert.ok(fs.existsSync(app.uploadPath(message.attachment.path)));

  for (const key of ['receiver', 'third']) {
    const thread = await app.api(`/api/chat/conversations/${groupId}/messages`, {
      cookie: app.cookies[key]
    });
    assert.equal(thread.status, 200, `${key}: ${thread.text}`);
    const row = thread.json.messages.find((item) => item.id === message.id);
    assert.ok(row, `${key}: group video missing`);
    assert.equal(row.attachment.path, message.attachment.path);
    assert.equal(row.attachment.name, 'group-teaching-clip.webm');
    assert.equal(row.mine, false);

    const listBefore = await app.api('/api/chat/conversations', { cookie: app.cookies[key] });
    const groupBefore = listBefore.json.conversations.find((item) => item.id === groupId);
    assert.ok(groupBefore.unreadCount >= 1, `${key}: group message must be unread`);

    const served = await fetch(app.baseUrl + row.attachment.path, {
      headers: { Cookie: app.cookies[key] }
    });
    assert.equal(served.status, 200, `${key}: group video download failed`);
    assert.equal(served.headers.get('content-type'), 'video/webm');
  }

  const beforeAck = await app.api(
    `/api/chat/conversations/${groupId}/messages/${message.id}/receipts`,
    { cookie: app.cookies.sender }
  );
  assert.equal(beforeAck.status, 200, beforeAck.text);
  assert.equal(beforeAck.json.totalRecipients, 2);
  assert.equal(beforeAck.json.deliveredCount, 0);
  assert.equal(beforeAck.json.readCount, 0);

  for (const key of ['receiver', 'third']) {
    const delivered = await app.api(`/api/chat/conversations/${groupId}/delivered`, {
      method: 'POST',
      cookie: app.cookies[key],
      body: { messageId: message.id }
    });
    assert.equal(delivered.status, 200, `${key}: ${delivered.text}`);
    const read = await app.api(`/api/chat/conversations/${groupId}/read`, {
      method: 'POST',
      cookie: app.cookies[key],
      body: { messageId: message.id }
    });
    assert.equal(read.status, 200, `${key}: ${read.text}`);
    const listAfter = await app.api('/api/chat/conversations', { cookie: app.cookies[key] });
    const groupAfter = listAfter.json.conversations.find((item) => item.id === groupId);
    assert.equal(groupAfter.unreadCount, 0, `${key}: group unread was not cleared`);
  }

  const afterAck = await app.api(
    `/api/chat/conversations/${groupId}/messages/${message.id}/receipts`,
    { cookie: app.cookies.sender }
  );
  assert.equal(afterAck.status, 200, afterAck.text);
  assert.equal(afterAck.json.deliveredCount, 2);
  assert.equal(afterAck.json.readCount, 2);
  assert.deepEqual(
    afterAck.json.readBy.map((row) => row.id).sort((a, b) => a - b),
    [app.ids.receiver, app.ids.third].sort((a, b) => a - b)
  );
});

test('video: non-members cannot upload or download private video files', async () => {
  const directPath = state.files.mp4.path;
  const groupPath = state.files.group.path;

  const anonymous = await fetch(app.baseUrl + directPath);
  assert.equal(anonymous.status, 401);

  const outsider = await fetch(app.baseUrl + directPath, {
    headers: { Cookie: app.cookies.outsider }
  });
  assert.equal(outsider.status, 404, 'a non-member must not learn that the file exists');

  // The third user is in the group and another conversation, but not this personal chat.
  const otherConversation = await fetch(app.baseUrl + directPath, {
    headers: { Cookie: app.cookies.third }
  });
  assert.equal(otherConversation.status, 404, 'another conversation must not grant access');

  const outsiderGroup = await fetch(app.baseUrl + groupPath, {
    headers: { Cookie: app.cookies.outsider }
  });
  assert.equal(outsiderGroup.status, 404);

  const anonymousUpload = await app.api(`/api/chat/conversations/${directId}/messages`, {
    method: 'POST',
    body: {
      body: '',
      attachment: {
        name: 'anon.mp4',
        dataUrl: `data:video/mp4;base64,${VIDEO_SAMPLES.mp4.buffer.toString('base64')}`
      }
    }
  });
  assert.equal(anonymousUpload.status, 401, anonymousUpload.text);

  const outsiderUpload = await app.sendAttachment(directId, app.cookies.outsider, {
    name: 'outsider.mp4',
    mime: 'video/mp4',
    buffer: VIDEO_SAMPLES.mp4.buffer
  });
  assert.equal(outsiderUpload.status, 403, outsiderUpload.text);

  const nonMemberUpload = await app.sendAttachment(directId, app.cookies.third, {
    name: 'third.mp4',
    mime: 'video/mp4',
    buffer: VIDEO_SAMPLES.mp4.buffer
  });
  assert.equal(nonMemberUpload.status, 403, nonMemberUpload.text);

  const anonymousDownload = await fetch(`${app.baseUrl}${directPath}?download=1`);
  assert.equal(anonymousDownload.status, 401);
  const outsiderDownload = await fetch(`${app.baseUrl}${directPath}?download=1`, {
    headers: { Cookie: app.cookies.outsider }
  });
  assert.equal(outsiderDownload.status, 404);
});

test('video: malformed, unsupported and mismatched video files are refused', async () => {
  const beforeThread = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.sender
  });
  const beforeCount = beforeThread.json.messages.length;
  const beforeFiles = app.storedChatFiles().length;

  const fakeMp4 = Buffer.alloc(32);
  Buffer.from('ftypmp42').copy(fakeMp4, 4);
  const fakeWebm = Buffer.from('1a45dfa39f4286810142f7810142f281', 'hex');

  const cases = [
    { label: 'fake MP4 with only an ftyp tag', name: 'fake.mp4', mime: 'video/mp4', buffer: fakeMp4 },
    {
      label: 'truncated MP4',
      name: 'broken.mp4',
      mime: 'video/mp4',
      buffer: VIDEO_SAMPLES.mp4.buffer.subarray(0, Math.floor(VIDEO_SAMPLES.mp4.buffer.length / 2))
    },
    { label: 'fake WebM header', name: 'fake.webm', mime: 'video/webm', buffer: fakeWebm },
    {
      label: 'truncated WebM',
      name: 'broken.webm',
      mime: 'video/webm',
      buffer: VIDEO_SAMPLES.webm.buffer.subarray(0, 80)
    },
    {
      label: 'audio-only MP4 declared as video',
      name: 'audio-only.mp4',
      mime: 'video/mp4',
      buffer: mediaFixture('valid.m4a')
    },
    {
      label: 'audio-only WebM declared as video',
      name: 'audio-only.webm',
      mime: 'video/webm',
      buffer: mediaFixture('valid.webm')
    },
    {
      label: 'MP4 with unsupported MPEG-4 Part 2 video codec',
      name: 'legacy-codec.mp4',
      mime: 'video/mp4',
      buffer: mediaFixture('video-audio.m4a')
    },
    {
      label: 'MP4 bytes declared as WebM',
      name: 'wrong.webm',
      mime: 'video/webm',
      buffer: VIDEO_SAMPLES.mp4.buffer
    },
    {
      label: 'PDF bytes declared as video',
      name: 'document.mp4',
      mime: 'video/mp4',
      buffer: attachmentFixture('sample.pdf')
    },
    {
      label: 'file name extension does not match the type',
      name: 'clip.webm',
      mime: 'video/mp4',
      buffer: VIDEO_SAMPLES.mp4.buffer
    },
    {
      label: 'unsupported video MIME type',
      name: 'clip.wmv',
      mime: 'video/x-ms-wmv',
      buffer: VIDEO_SAMPLES.mp4.buffer
    }
  ];

  for (const entry of cases) {
    const result = await app.sendAttachment(directId, app.cookies.sender, entry);
    assert.equal(result.status, 400, `${entry.label}: ${result.text}`);
  }

  const afterThread = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.sender
  });
  assert.equal(afterThread.json.messages.length, beforeCount, 'rejected videos created messages');
  assert.equal(app.storedChatFiles().length, beforeFiles, 'rejected videos left stored files');
});

test('video: files larger than 8 MB are rejected', async () => {
  const before = app.storedChatFiles().length;
  const oversized = Buffer.alloc(8 * 1024 * 1024 + 1024);
  const result = await app.sendAttachment(directId, app.cookies.sender, {
    name: 'too-large.mp4',
    mime: 'video/mp4',
    buffer: oversized
  });
  assert.equal(result.status, 413, result.text);
  assert.match(result.json.error, /8 MB/);
  assert.equal(app.storedChatFiles().length, before);
});
