'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const Receipts = require(path.join(ROOT, 'public', 'js', 'chat-receipts.js'));
const APP_CHAT = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app-chat.js'), 'utf8');

test('failed sends keep their original conversation id', () => {
  const store = Receipts.createFailedSendStore();
  const id = store.add(12, { body: 'Hello', attachment: { name: 'photo.png', dataUrl: 'data:image/png;base64,AAAA' } });
  const failed = store.get(id);

  assert.ok(id);
  assert.equal(failed.conversationId, 12);
  assert.equal(failed.body, 'Hello');
  assert.equal(failed.attachment.name, 'photo.png');
});

test('failed sends in one conversation do not block another conversation', () => {
  const store = Receipts.createFailedSendStore();
  store.add(1, { body: 'First conversation failure' });
  store.add(2, { body: 'Second conversation failure' });

  assert.equal(store.hasForConversation(1), true);
  assert.equal(store.hasForConversation(2), true);
  assert.equal(store.hasForConversation(3), false);
});

test('retry uses the failed message original conversation id', () => {
  const store = Receipts.createFailedSendStore();
  const id = store.add(7, { body: 'Retry me' });
  const failed = store.get(id);

  assert.equal(failed.conversationId, 7);
});

test('failed sends remain available after switching conversations', () => {
  const store = Receipts.createFailedSendStore();
  const id = store.add(9, { body: 'Still failed' });

  assert.equal(store.get(id).conversationId, 9);
  assert.equal(store.hasForConversation(9), true);
});

test('successful send path clears composer and pending attachment state', () => {
  assert.match(APP_CHAT, /formBody\.value = '';/);
  assert.match(APP_CHAT, /fileInput\.value = '';/);
  assert.match(APP_CHAT, /pendingAttachment = null;/);
  assert.match(APP_CHAT, /pending\.hidden = true;/);
});

test('failed messages are rendered for their original conversation', () => {
  assert.match(APP_CHAT, /renderFailedMessagesFor\(requestedId\);/);
  assert.match(APP_CHAT, /const conversation = \{ id: failed\.conversationId \};/);
});

test('chat-receipts.js loads before app-chat.js', () => {
  const html = fs.readFileSync(path.join(ROOT, 'views', 'app.html'), 'utf8');
  const receiptsIndex = html.indexOf('/js/chat-receipts.js');
  const chatIndex = html.indexOf('/js/app-chat.js');
  assert.ok(receiptsIndex >= 0);
  assert.ok(chatIndex >= 0);
  assert.ok(receiptsIndex < chatIndex);
});

test('pending sends recheck the active conversation after await', () => {
  assert.match(APP_CHAT, /function isCurrentConversation\(conversationId\)/);
  assert.match(APP_CHAT, /const isActiveNow = isCurrentConversation\(conversation\.id\);/);
  assert.doesNotMatch(APP_CHAT, /const isActiveConversation = isCurrentConversation\(conversation\.id\);/);
});