'use strict';

/*
 * P1 Stage 4: document chat attachments.
 * Runs with isolated SQLite (or disposable PostgreSQL via TEST_DATABASE_URL),
 * temporary uploads and test-only accounts.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test, before, after } = require('node:test');
const { createChatTestApp, attachmentFixture } = require('./support/chat-test-app');

const app = createChatTestApp('documents');
let directId = 0;
const state = { files: {} };

const DOCUMENT_SAMPLES = {
  pdf: {
    mime: 'application/pdf',
    contentType: 'application/pdf',
    ext: 'pdf',
    name: 'Paediatric screening checklist.pdf',
    buffer: attachmentFixture('sample.pdf')
  },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: 'docx',
    name: 'Coating defect notes.docx',
    buffer: attachmentFixture('sample.docx')
  },
  doc: {
    mime: 'application/msword',
    contentType: 'application/msword',
    ext: 'doc',
    name: 'Referral letter.doc',
    buffer: attachmentFixture('sample.doc')
  },
  txt: {
    mime: 'text/plain',
    contentType: 'text/plain',
    ext: 'txt',
    name: 'Screening checklist.txt',
    buffer: attachmentFixture('sample.txt')
  },
  zip: {
    mime: 'application/zip',
    contentType: 'application/zip',
    ext: 'zip',
    name: 'Clinic forms.zip',
    buffer: attachmentFixture('sample.zip')
  }
};

before(async () => {
  await app.start();
  await app.register('sender', 'Document Sender', 'optometrist');
  await app.register('receiver', 'Document Receiver', 'student');
  await app.register('third', 'Document Third', 'student');
  await app.register('outsider', 'Document Outsider', 'student');
  await app.register('readerA', 'Document Reader A', 'student');
  await app.register('readerB', 'Document Reader B', 'student');

  const direct = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: app.cookies.sender,
    body: { type: 'direct', memberIds: [app.ids.receiver] }
  });
  assert.equal(direct.status, 201, direct.text);
  directId = direct.json.conversation.id;

  // These users belong to other conversations but not the personal chat above.
  const otherA = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: app.cookies.sender,
    body: { type: 'group', title: 'Other Documents Group', memberIds: [app.ids.third] }
  });
  assert.equal(otherA.status, 201, otherA.text);
});

after(async () => {
  await app.stop();
});

test('documents: PDF, DOC, DOCX, text and ZIP upload and download work for members', async () => {
  for (const [key, sample] of Object.entries(DOCUMENT_SAMPLES)) {
    const sent = await app.sendAttachment(directId, app.cookies.sender, sample);
    assert.equal(sent.status, 201, `${key}: ${sent.text}`);
    const attachment = sent.json.message.attachment;
    assert.ok(attachment, `${key}: missing attachment`);
    assert.equal(attachment.type, 'document');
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
    assert.equal(
      String(download.headers.get('content-type')).split(';')[0].trim(),
      sample.contentType
    );
    const disposition = download.headers.get('content-disposition') || '';
    assert.match(disposition, /^attachment;/i);
    assert.match(disposition, /filename\*=UTF-8''/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), sample.buffer);
  }
});

test('documents: stored names are cleaned and sender and recipient see the same records', async () => {
  const sent = await app.sendAttachment(directId, app.cookies.sender, {
    ...DOCUMENT_SAMPLES.pdf,
    name: '../../Private Folder/My screening notes.pdf'
  });
  assert.equal(sent.status, 201, sent.text);
  assert.equal(sent.json.message.attachment.name, 'My screening notes.pdf');
  assert.match(sent.json.message.attachment.path, /^\/uploads\/chat\/[0-9]+-[a-f0-9]+\.pdf$/);

  const asSender = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.sender
  });
  const asReceiver = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.receiver
  });
  assert.equal(asSender.status, 200, asSender.text);
  assert.equal(asReceiver.status, 200, asReceiver.text);

  const senderDocs = asSender.json.messages.filter(
    (row) => row.attachment && row.attachment.type === 'document'
  );
  const receiverDocs = asReceiver.json.messages.filter(
    (row) => row.attachment && row.attachment.type === 'document'
  );
  assert.equal(senderDocs.length, Object.keys(DOCUMENT_SAMPLES).length + 1);
  assert.deepEqual(
    receiverDocs.map((row) => [row.id, row.attachment.path, row.attachment.name]),
    senderDocs.map((row) => [row.id, row.attachment.path, row.attachment.name])
  );
  assert.ok(senderDocs.every((row) => row.mine === true));
  assert.ok(receiverDocs.every((row) => row.mine === false));
  for (const row of receiverDocs) {
    assert.ok(fs.existsSync(app.uploadPath(row.attachment.path)), `${row.attachment.path} is missing`);
  }

  const reopened = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.receiver
  });
  assert.deepEqual(
    reopened.json.messages.map((row) => [row.id, row.attachment && row.attachment.path]),
    asReceiver.json.messages.map((row) => [row.id, row.attachment && row.attachment.path])
  );
});

test('documents: group exchange keeps delivery, read receipts and unread counts', async () => {
  const created = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: app.cookies.sender,
    body: {
      type: 'group',
      title: 'Document Review Group',
      memberIds: [app.ids.readerA, app.ids.readerB]
    }
  });
  assert.equal(created.status, 201, created.text);
  const groupId = created.json.conversation.id;

  const sentPdf = await app.sendAttachment(groupId, app.cookies.sender, DOCUMENT_SAMPLES.pdf);
  assert.equal(sentPdf.status, 201, sentPdf.text);
  const pdfMessage = sentPdf.json.message;

  const sentDocx = await app.sendAttachment(groupId, app.cookies.sender, DOCUMENT_SAMPLES.docx);
  assert.equal(sentDocx.status, 201, sentDocx.text);
  const docxMessage = sentDocx.json.message;

  for (const key of ['readerA', 'readerB']) {
    const thread = await app.api(`/api/chat/conversations/${groupId}/messages`, {
      cookie: app.cookies[key]
    });
    assert.equal(thread.status, 200, `${key}: ${thread.text}`);
    const pdfRow = thread.json.messages.find((row) => row.id === pdfMessage.id);
    const docxRow = thread.json.messages.find((row) => row.id === docxMessage.id);
    assert.ok(pdfRow && docxRow, `${key}: group documents missing`);
    assert.equal(pdfRow.attachment.name, DOCUMENT_SAMPLES.pdf.name);
    assert.equal(docxRow.attachment.name, DOCUMENT_SAMPLES.docx.name);
    assert.equal(pdfRow.mine, false);

    const unreadBefore = await app.api('/api/chat/unread-count', { cookie: app.cookies[key] });
    assert.equal(unreadBefore.json.count, 2, `${key}: two documents must be unread`);

    for (const attachment of [pdfRow.attachment, docxRow.attachment]) {
      const served = await fetch(app.baseUrl + attachment.path, {
        headers: { Cookie: app.cookies[key] }
      });
      assert.equal(served.status, 200, `${key}: group document download failed`);
    }
  }

  const beforeAck = await app.api(
    `/api/chat/conversations/${groupId}/messages/${docxMessage.id}/receipts`,
    { cookie: app.cookies.sender }
  );
  assert.equal(beforeAck.status, 200, beforeAck.text);
  assert.equal(beforeAck.json.totalRecipients, 2);
  assert.equal(beforeAck.json.deliveredCount, 0);
  assert.equal(beforeAck.json.readCount, 0);

  for (const key of ['readerA', 'readerB']) {
    for (const messageId of [pdfMessage.id, docxMessage.id]) {
      const delivered = await app.api(`/api/chat/conversations/${groupId}/delivered`, {
        method: 'POST',
        cookie: app.cookies[key],
        body: { messageId }
      });
      assert.equal(delivered.status, 200, `${key}: ${delivered.text}`);
    }
    const read = await app.api(`/api/chat/conversations/${groupId}/read`, {
      method: 'POST',
      cookie: app.cookies[key],
      body: { messageId: docxMessage.id }
    });
    assert.equal(read.status, 200, `${key}: ${read.text}`);
    const unreadAfter = await app.api('/api/chat/unread-count', { cookie: app.cookies[key] });
    assert.equal(unreadAfter.json.count, 0, `${key}: unread was not cleared`);
  }

  const afterAck = await app.api(
    `/api/chat/conversations/${groupId}/messages/${docxMessage.id}/receipts`,
    { cookie: app.cookies.sender }
  );
  assert.equal(afterAck.status, 200, afterAck.text);
  assert.equal(afterAck.json.deliveredCount, 2);
  assert.equal(afterAck.json.readCount, 2);
  assert.deepEqual(
    afterAck.json.readBy.map((row) => row.id).sort((a, b) => a - b),
    [app.ids.readerA, app.ids.readerB].sort((a, b) => a - b)
  );
});

test('documents: non-members cannot upload or download private files', async () => {
  const target = state.files.pdf.path;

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
        name: 'anon.pdf',
        dataUrl: `data:application/pdf;base64,${DOCUMENT_SAMPLES.pdf.buffer.toString('base64')}`
      }
    }
  });
  assert.equal(anonymousUpload.status, 401, anonymousUpload.text);

  const outsiderUpload = await app.sendAttachment(directId, app.cookies.outsider, DOCUMENT_SAMPLES.pdf);
  assert.equal(outsiderUpload.status, 403, outsiderUpload.text);

  const nonMemberUpload = await app.sendAttachment(directId, app.cookies.third, DOCUMENT_SAMPLES.pdf);
  assert.equal(nonMemberUpload.status, 403, nonMemberUpload.text);

  const outsiderDownload = await fetch(`${app.baseUrl}${target}?download=1`, {
    headers: { Cookie: app.cookies.outsider }
  });
  assert.equal(outsiderDownload.status, 404);
});

test('documents: invalid, malformed, mismatched and unsupported files are refused', async () => {
  const beforeThread = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.sender
  });
  const beforeCount = beforeThread.json.messages.length;
  const beforeFiles = app.storedChatFiles().length;

  const fakePdf = Buffer.from('%PDF-1.4 test');
  const fakeDocx = Buffer.from(
    'PK\x03\x04 not a real archive [Content_Types].xml word/document.xml'
  );
  const fakeDoc = Buffer.alloc(512);
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(fakeDoc, 0);

  const cases = [
    { label: 'PDF header without body', name: 'fake.pdf', mime: 'application/pdf', buffer: fakePdf },
    {
      label: 'truncated PDF',
      name: 'broken.pdf',
      mime: 'application/pdf',
      buffer: DOCUMENT_SAMPLES.pdf.buffer.subarray(0, Math.floor(DOCUMENT_SAMPLES.pdf.buffer.length / 2))
    },
    {
      label: 'DOCX that is a plain ZIP without Word parts',
      name: 'notes.docx',
      mime: DOCUMENT_SAMPLES.docx.mime,
      buffer: attachmentFixture('sample.zip')
    },
    {
      label: 'DOCX with only embedded part names',
      name: 'fake.docx',
      mime: DOCUMENT_SAMPLES.docx.mime,
      buffer: fakeDocx
    },
    {
      label: 'DOC with only an OLE signature',
      name: 'fake.doc',
      mime: 'application/msword',
      buffer: fakeDoc
    },
    {
      label: 'DOC whose bytes are a ZIP archive',
      name: 'fake.doc',
      mime: 'application/msword',
      buffer: attachmentFixture('sample.zip')
    },
    {
      label: 'ZIP with no end-of-directory record',
      name: 'fake.zip',
      mime: 'application/zip',
      buffer: Buffer.from('PK\x03\x04 broken zip')
    },
    {
      label: 'PDF bytes declared as plain text',
      name: 'notes.txt',
      mime: 'text/plain',
      buffer: DOCUMENT_SAMPLES.pdf.buffer
    },
    {
      label: 'text with NUL bytes',
      name: 'binary.txt',
      mime: 'text/plain',
      buffer: Buffer.from([0x41, 0x00, 0x42, 0x00])
    },
    {
      label: 'text with invalid UTF-8 bytes',
      name: 'bad-text.txt',
      mime: 'text/plain',
      buffer: Buffer.from([0xc3, 0x28, 0xa0, 0xa1])
    },
    {
      label: 'PDF bytes declared as plain text with a mismatched name',
      name: 'notes.zip',
      mime: 'text/plain',
      buffer: DOCUMENT_SAMPLES.pdf.buffer
    },
    {
      label: 'file name extension does not match the type',
      name: 'notes.txt',
      mime: 'application/pdf',
      buffer: DOCUMENT_SAMPLES.pdf.buffer
    },
    {
      label: 'DOCX bytes declared as PDF',
      name: 'notes.pdf',
      mime: 'application/pdf',
      buffer: DOCUMENT_SAMPLES.docx.buffer
    },
    {
      label: 'unsupported document MIME type',
      name: 'program.exe',
      mime: 'application/x-msdownload',
      buffer: Buffer.from('MZ fake executable')
    }
  ];

  for (const entry of cases) {
    const result = await app.sendAttachment(directId, app.cookies.sender, entry);
    assert.equal(result.status, 400, `${entry.label}: ${result.text}`);
  }

  const afterThread = await app.api(`/api/chat/conversations/${directId}/messages`, {
    cookie: app.cookies.sender
  });
  assert.equal(afterThread.json.messages.length, beforeCount, 'rejected documents created messages');
  assert.equal(app.storedChatFiles().length, beforeFiles, 'rejected documents left stored files');
});

test('documents: files larger than 5 MB are rejected', async () => {
  const before = app.storedChatFiles().length;
  const result = await app.sendAttachment(directId, app.cookies.sender, {
    name: 'too-large.zip',
    mime: 'application/zip',
    buffer: Buffer.alloc(5 * 1024 * 1024 + 1)
  });
  assert.equal(result.status, 413, result.text);
  assert.match(result.json.error, /5 MB/);
  assert.equal(app.storedChatFiles().length, before);
});
