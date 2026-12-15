'use strict';

/*
 * P1 Stage 5: real-time chat events, group notifications and SSE safety.
 *
 * Part 1 checks the SSE hub directly with fake responses (isolation, per-user
 * cap, session cleanup).
 * Part 2 runs the real server on isolated SQLite or disposable PostgreSQL
 * (TEST_DATABASE_URL), temporary uploads and test-only accounts.
 */

const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { createRealtimeHub } = require('../realtime');
const { createChatTestApp } = require('./support/chat-test-app');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Part 1: hub isolation and cleanup
// ---------------------------------------------------------------------------

function fakeConnection() {
  const listeners = {};
  const response = {
    writableEnded: false,
    destroyed: false,
    chunks: [],
    writeHead() {},
    flushHeaders() {},
    write(chunk) {
      this.chunks.push(String(chunk));
      return true;
    },
    end() {
      this.writableEnded = true;
      if (listeners.close) listeners.close();
    },
    on(name, handler) {
      listeners[name] = handler;
    }
  };
  const request = {
    socket: { setTimeout() {} },
    on() {}
  };
  return { req: request, res: response };
}

test('hub sends events only to the addressed user and cleans up sessions', () => {
  const hub = createRealtimeHub({ maxPerUser: 2, maxTotal: 4, heartbeatMs: 60000 });
  const a1 = fakeConnection();
  const a2 = fakeConnection();
  const b1 = fakeConnection();
  const c1 = fakeConnection();

  const connA1 = hub.connect(a1.req, a1.res, { userId: 1, sessionId: 101 });
  const connA2 = hub.connect(a2.req, a2.res, { userId: 1, sessionId: 102 });
  hub.connect(b1.req, b1.res, { userId: 2, sessionId: 201 });
  hub.connect(c1.req, c1.res, { userId: 3, sessionId: 301 });
  assert.ok(connA1 && connA2);
  assert.equal(hub.stats().connections, 4);

  assert.equal(hub.send(1, 'chat:message', { text: 'for user one' }), 2);
  assert.equal(a1.res.chunks.filter((part) => part.includes('for user one')).length, 1);
  assert.equal(a2.res.chunks.filter((part) => part.includes('for user one')).length, 1);
  assert.equal(b1.res.chunks.some((part) => part.includes('for user one')), false);
  assert.equal(c1.res.chunks.some((part) => part.includes('for user one')), false);

  assert.equal(hub.closeSession(101), 1);
  assert.equal(a1.res.writableEnded, true);
  assert.equal(a2.res.writableEnded, false);
  assert.equal(hub.send(1, 'chat:message', { text: 'after close' }), 1);
  assert.equal(a2.res.chunks.some((part) => part.includes('after close')), true);

  assert.equal(hub.closeUser(2), 1);
  assert.equal(b1.res.writableEnded, true);
  assert.equal(hub.stats().connections, 2);

  // A third connection for user 1 closes the oldest one, so no user can
  // keep unlimited streams open.
  const a3 = fakeConnection();
  hub.connect(a3.req, a3.res, { userId: 1, sessionId: 103 });
  assert.equal(a2.res.writableEnded, false, 'two streams are still allowed');
  const a4 = fakeConnection();
  hub.connect(a4.req, a4.res, { userId: 1, sessionId: 104 });
  assert.equal(a2.res.writableEnded, true, 'oldest connection was closed');
  assert.equal(a3.res.writableEnded, false);
  assert.equal(a4.res.writableEnded, false);

  // Total cap refuses new connections instead of growing memory.
  const extra = fakeConnection();
  assert.ok(hub.connect(extra.req, extra.res, { userId: 9, sessionId: 901 }));
  const overCap = fakeConnection();
  assert.equal(hub.connect(overCap.req, overCap.res, { userId: 10, sessionId: 902 }), null);
  hub.closeAll();
  assert.equal(hub.stats().connections, 0);
  hub.stopHeartbeat();
});

// ---------------------------------------------------------------------------
// Part 2: real server integration
// ---------------------------------------------------------------------------

function openSse(baseUrl, cookie) {
  const controller = new AbortController();
  const events = [];
  const waiters = [];
  const closedWaiters = [];
  const pings = [];
  let buffer = '';
  let closed = false;
  let markIndex = 0;
  let responseStatus = 0;
  let responseHeaders = null;

  function notifyWaiters() {
    for (const waiter of Array.from(waiters)) {
      const found = events.slice(waiter.from).find(waiter.predicate);
      if (found) {
        waiters.splice(waiters.indexOf(waiter), 1);
        clearTimeout(waiter.timer);
        waiter.resolve(found);
      }
    }
  }

  function finishClosed() {
    if (closed) return;
    closed = true;
    for (const waiter of Array.from(closedWaiters)) {
      clearTimeout(waiter.timer);
      waiter.resolve(true);
    }
    closedWaiters.length = 0;
  }

  function parseBlock(block) {
    let event = 'message';
    const dataLines = [];
    let isPing = false;
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) {
        if (line.startsWith(': ping')) isPing = true;
        continue;
      }
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (isPing) {
      pings.push(Date.now());
      return;
    }
    if (!event || (!dataLines.length && event === 'message')) return;
    let data = null;
    const raw = dataLines.join('\n');
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = raw;
      }
    }
    events.push({ event, data, raw });
    notifyWaiters();
  }

  let resolveOpened;
  let rejectOpened;
  const opened = new Promise((resolve, reject) => {
    resolveOpened = resolve;
    rejectOpened = reject;
  });

  fetch(`${baseUrl}/api/events`, {
    headers: { Cookie: cookie, Accept: 'text/event-stream' },
    signal: controller.signal
  })
    .then(async (response) => {
      responseStatus = response.status;
      responseHeaders = response.headers;
      resolveOpened(response);
      if (!response.ok || !response.body) {
        finishClosed();
        return;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let cut = buffer.indexOf('\n\n');
          while (cut >= 0) {
            const block = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            parseBlock(block);
            cut = buffer.indexOf('\n\n');
          }
        }
      } catch {
        /* aborted or server closed the stream */
      } finally {
        finishClosed();
      }
    })
    .catch((error) => {
      finishClosed();
      rejectOpened(error);
    });

  return {
    opened,
    events,
    pings,
    get status() {
      return responseStatus;
    },
    get headers() {
      return responseHeaders;
    },
    get closed() {
      return closed;
    },
    mark() {
      markIndex = events.length;
      return markIndex;
    },
    waitFor(predicate, { from = markIndex, timeout = 4000 } = {}) {
      const existing = events.slice(from).find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const waiter = { predicate, from, resolve };
        waiter.timer = setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          reject(new Error('Timed out waiting for SSE event'));
        }, timeout);
        waiters.push(waiter);
      });
    },
    async expectNone(predicate, { from = markIndex, wait = 600 } = {}) {
      await sleep(wait);
      return !events.slice(from).some(predicate);
    },
    waitClosed(timeout = 4000) {
      if (closed) return Promise.resolve(true);
      return new Promise((resolve, reject) => {
        const waiter = { resolve };
        waiter.timer = setTimeout(() => {
          const index = closedWaiters.indexOf(waiter);
          if (index >= 0) closedWaiters.splice(index, 1);
          reject(new Error('Timed out waiting for SSE stream to close'));
        }, timeout);
        closedWaiters.push(waiter);
      });
    },
    async waitPing({ from = pings.length, timeout = 5000 } = {}) {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        if (pings.length > from) return true;
        await sleep(100);
      }
      throw new Error('Timed out waiting for SSE heartbeat');
    },
    async close() {
      controller.abort();
      await sleep(10);
    }
  };
}

const app = createChatTestApp('realtime');
const cookies = app.cookies;
const ids = app.ids;
const state = {};

before(async () => {
  await app.start();
  await app.register('alice', 'Realtime Alice', 'optometrist');
  await app.register('bob', 'Realtime Bob', 'student');
  await app.register('g1', 'Realtime Group One', 'optometrist');
  await app.register('g2', 'Realtime Group Two', 'student');
  await app.register('g3', 'Realtime Group Three', 'student');
  await app.register('g4', 'Realtime Group Four', 'student');
  await app.register('cap', 'Realtime Cap User', 'student');
});

after(async () => {
  await app.stop();
});

function sendMessage(conversationId, cookie, body) {
  return app.api(`/api/chat/conversations/${conversationId}/messages`, {
    method: 'POST',
    cookie,
    body: { body }
  });
}

function notifications(cookie) {
  return app.api('/api/notifications', { cookie });
}

test('events endpoint rejects anonymous users and supports authenticated streams', async () => {
  const anonymous = await fetch(`${app.baseUrl}/api/events`, {
    headers: { Accept: 'text/event-stream' }
  });
  assert.equal(anonymous.status, 401);
  await anonymous.text();

  const sse = openSse(app.baseUrl, cookies.alice);
  await sse.opened;
  assert.equal(sse.status, 200);
  assert.match(sse.headers.get('content-type') || '', /^text\/event-stream/);
  assert.match(sse.headers.get('cache-control') || '', /no-cache/);
  const ready = await sse.waitFor((entry) => entry.event === 'ready');
  assert.equal(ready.data.userId, ids.alice);
  await sse.close();
  await sse.waitClosed();
});

test('personal chat delivers messages, replies, receipts and no duplicates in real time', async () => {
  const aliceSse = openSse(app.baseUrl, cookies.alice);
  const bobSse = openSse(app.baseUrl, cookies.bob);
  const outsiderSse = openSse(app.baseUrl, cookies.g4);
  await Promise.all([
    aliceSse.waitFor((entry) => entry.event === 'ready'),
    bobSse.waitFor((entry) => entry.event === 'ready'),
    outsiderSse.waitFor((entry) => entry.event === 'ready')
  ]);

  const created = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.alice,
    body: { type: 'direct', memberIds: [ids.bob] }
  });
  assert.equal(created.status, 201, created.text);
  const conversationId = created.json.conversation.id;
  state.personalId = conversationId;

  const bobConversation = await bobSse.waitFor(
    (entry) =>
      entry.event === 'chat:conversation' && entry.data.conversation.id === conversationId
  );
  assert.equal(bobConversation.data.conversation.title, 'Realtime Alice');
  assert.equal(
    outsiderSse.events.some((entry) => entry.event === 'chat:conversation'),
    false
  );

  const bobMark = bobSse.mark();
  const aliceMark = aliceSse.mark();
  const outsiderMark = outsiderSse.mark();
  const sent = await sendMessage(conversationId, cookies.alice, 'Hello realtime Bob');
  assert.equal(sent.status, 201, sent.text);
  const messageId = sent.json.message.id;
  state.personalMessageId = messageId;

  const bobMessage = await bobSse.waitFor(
    (entry) => entry.event === 'chat:message' && entry.data.message.id === messageId,
    { from: bobMark }
  );
  assert.equal(bobMessage.data.message.body, 'Hello realtime Bob');
  assert.equal(bobMessage.data.message.mine, false);
  assert.equal(bobMessage.data.conversationId, conversationId);
  assert.equal(bobMessage.data.conversation.unreadCount, 1);
  assert.equal(bobMessage.data.chatUnread, 1);
  assert.equal(bobMessage.data.notificationUnread, 1);

  const bobNotification = await bobSse.waitFor(
    (entry) => entry.event === 'notification:new' && entry.data.notification.type === 'message',
    { from: bobMark }
  );
  assert.equal(bobNotification.data.notification.body, 'Hello realtime Bob');
  assert.equal(bobNotification.data.notification.unreadable, false);
  assert.equal(bobNotification.data.notification.link, `/messages?c=${conversationId}`);
  assert.equal(bobNotification.data.notificationUnread, 1);

  // The sender's other tab sees the message, but never a notification for
  // their own message. The unrelated user receives neither event.
  const aliceOwn = await aliceSse.waitFor(
    (entry) => entry.event === 'chat:message' && entry.data.message.id === messageId,
    { from: aliceMark }
  );
  assert.equal(aliceOwn.data.message.mine, true);
  assert.equal(
    await aliceSse.expectNone(
      (entry) => entry.event === 'notification:new' && entry.data.notification.type === 'message',
      { from: aliceMark }
    ),
    true
  );
  assert.equal(
    await outsiderSse.expectNone(
      (entry) =>
        entry.event === 'chat:message' ||
        entry.event === 'notification:new' ||
        entry.event === 'chat:conversation',
      { from: outsiderMark }
    ),
    true
  );

  // Exactly one notification row exists for the single message.
  const bobList = await notifications(cookies.bob);
  assert.equal(bobList.status, 200, bobList.text);
  const messageNotices = bobList.json.notifications.filter(
    (item) => item.type === 'message' && item.link === `/messages?c=${conversationId}`
  );
  assert.equal(messageNotices.length, 1, 'one message creates one notification');

  // Reply from Bob arrives at Alice without waiting for a poll.
  const replyMark = aliceSse.mark();
  const reply = await sendMessage(conversationId, cookies.bob, 'Realtime reply from Bob');
  assert.equal(reply.status, 201, reply.text);
  const aliceReply = await aliceSse.waitFor(
    (entry) => entry.event === 'chat:message' && entry.data.message.id === reply.json.message.id,
    { from: replyMark }
  );
  assert.equal(aliceReply.data.message.body, 'Realtime reply from Bob');
  assert.equal(aliceReply.data.message.mine, false);

  // Delivery and read updates reach the sender's stream promptly.
  const receiptsMark = aliceSse.mark();
  const delivered = await app.api(`/api/chat/conversations/${conversationId}/delivered`, {
    method: 'POST',
    cookie: cookies.bob,
    body: { messageId }
  });
  assert.equal(delivered.status, 200, delivered.text);
  const deliveredEvent = await aliceSse.waitFor(
    (entry) =>
      entry.event === 'chat:receipt' &&
      entry.data.messageId === messageId &&
      entry.data.summary.deliveredCount === 1,
    { from: receiptsMark }
  );
  assert.equal(deliveredEvent.data.summary.readCount, 0);
  assert.deepEqual(
    deliveredEvent.data.summary.deliveredBy.map((person) => person.id),
    [ids.bob]
  );

  const readMark = aliceSse.mark();
  const read = await app.api(`/api/chat/conversations/${conversationId}/read`, {
    method: 'POST',
    cookie: cookies.bob,
    body: { messageId }
  });
  assert.equal(read.status, 200, read.text);
  const readEvent = await aliceSse.waitFor(
    (entry) =>
      entry.event === 'chat:receipt' &&
      entry.data.messageId === messageId &&
      entry.data.summary.readCount === 1,
    { from: readMark }
  );
  assert.deepEqual(readEvent.data.summary.readBy.map((person) => person.id), [ids.bob]);

  // Bob's own stream receives the unread count dropping to zero.
  const bobUnread = await bobSse.waitFor(
    (entry) =>
      entry.event === 'chat:unread' &&
      entry.data.conversationId === conversationId &&
      entry.data.chatUnread === 0
  );
  assert.equal(bobUnread.data.conversation.unreadCount, 0);

  await Promise.all([aliceSse.close(), bobSse.close(), outsiderSse.close()]);
});

test('group messages notify members, skip the sender and never leak to outsiders', async () => {
  const g1Sse = openSse(app.baseUrl, cookies.g1);
  const g2Sse = openSse(app.baseUrl, cookies.g2);
  const g3Sse = openSse(app.baseUrl, cookies.g3);
  const outsiderSse = openSse(app.baseUrl, cookies.g4);
  await Promise.all([
    g1Sse.waitFor((entry) => entry.event === 'ready'),
    g2Sse.waitFor((entry) => entry.event === 'ready'),
    g3Sse.waitFor((entry) => entry.event === 'ready'),
    outsiderSse.waitFor((entry) => entry.event === 'ready')
  ]);

  const created = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.g1,
    body: { type: 'group', title: 'Realtime Study Group', memberIds: [ids.g2, ids.g3] }
  });
  assert.equal(created.status, 201, created.text);
  const groupId = created.json.conversation.id;
  state.groupId = groupId;

  // Group creation sends conversation events and group_added notifications.
  const g2Added = await g2Sse.waitFor(
    (entry) => entry.event === 'notification:new' && entry.data.notification.type === 'group_added'
  );
  assert.equal(g2Added.data.notification.link, `/messages?c=${groupId}`);
  for (const sse of [g2Sse, g3Sse]) {
    await sse.waitFor(
      (entry) => entry.event === 'chat:conversation' && entry.data.conversation.id === groupId
    );
  }

  // Clear the stream cursors before the message under test.
  const marks = {
    g1: g1Sse.mark(),
    g2: g2Sse.mark(),
    g3: g3Sse.mark(),
    outsider: outsiderSse.mark()
  };
  const sent = await sendMessage(groupId, cookies.g1, 'Group lesson starts at five');
  assert.equal(sent.status, 201, sent.text);
  const messageId = sent.json.message.id;

  for (const [key, sse] of [
    ['g2', g2Sse],
    ['g3', g3Sse]
  ]) {
    const messageEvent = await sse.waitFor(
      (entry) => entry.event === 'chat:message' && entry.data.message.id === messageId,
      { from: marks[key] }
    );
    assert.equal(messageEvent.data.message.body, 'Group lesson starts at five');
    assert.equal(messageEvent.data.message.mine, false);
    assert.equal(messageEvent.data.conversation.unreadCount, 1, `${key}: unread count`);
    assert.equal(messageEvent.data.chatUnread, 1, `${key}: chat badge count`);

    const notice = await sse.waitFor(
      (entry) => entry.event === 'notification:new' && entry.data.notification.type === 'message',
      { from: marks[key] }
    );
    assert.match(notice.data.notification.title, /Realtime Study Group/);
    assert.equal(notice.data.notification.body, 'Group lesson starts at five');
    assert.equal(notice.data.notification.unreadable, false);
    assert.equal(notice.data.notificationUnread, 2, 'group_added plus new message');
  }

  // Sender gets the message on their own stream but never a notification.
  const own = await g1Sse.waitFor(
    (entry) => entry.event === 'chat:message' && entry.data.message.id === messageId,
    { from: marks.g1 }
  );
  assert.equal(own.data.message.mine, true);
  assert.equal(
    await g1Sse.expectNone(
      (entry) => entry.event === 'notification:new' && entry.data.notification.type === 'message',
      { from: marks.g1 }
    ),
    true
  );

  // Outsider gets nothing and cannot see the conversation notifications.
  assert.equal(
    await outsiderSse.expectNone(
      (entry) =>
        entry.event === 'chat:message' ||
        entry.event === 'notification:new' ||
        entry.event === 'chat:conversation',
      { from: marks.outsider }
    ),
    true
  );
  const outsiderNotices = await notifications(cookies.g4);
  assert.equal(outsiderNotices.json.notifications.length, 0);

  // The database has exactly one message notification per recipient, none for
  // the sender.
  for (const key of ['g2', 'g3']) {
    const list = await notifications(cookies[key]);
    const matching = list.json.notifications.filter(
      (item) =>
        item.type === 'message' &&
        item.link === `/messages?c=${groupId}` &&
        item.body === 'Group lesson starts at five'
    );
    assert.equal(matching.length, 1, `${key}: duplicate or missing group notification`);
  }
  const senderList = await notifications(cookies.g1);
  assert.equal(
    senderList.json.notifications.filter(
      (item) => item.type === 'message' && item.link === `/messages?c=${groupId}`
    ).length,
    0,
    'sender was notified about their own message'
  );

  // Read receipts update for the sender in real time and other members get
  // counts only through the API.
  const receiptMark = g1Sse.mark();
  for (const messageIdToAck of [messageId]) {
    const delivered = await app.api(`/api/chat/conversations/${groupId}/delivered`, {
      method: 'POST',
      cookie: cookies.g2,
      body: { messageId: messageIdToAck }
    });
    assert.equal(delivered.status, 200, delivered.text);
  }
  await g1Sse.waitFor(
    (entry) =>
      entry.event === 'chat:receipt' &&
      entry.data.messageId === messageId &&
      entry.data.summary.deliveredCount === 1,
    { from: receiptMark }
  );
  const read = await app.api(`/api/chat/conversations/${groupId}/read`, {
    method: 'POST',
    cookie: cookies.g2,
    body: { messageId }
  });
  assert.equal(read.status, 200, read.text);
  const partial = await g1Sse.waitFor(
    (entry) =>
      entry.event === 'chat:receipt' &&
      entry.data.messageId === messageId &&
      entry.data.summary.readCount === 1,
    { from: receiptMark }
  );
  assert.equal(partial.data.summary.totalRecipients, 2);
  assert.equal(partial.data.summary.deliveredCount, 1);
  assert.equal(partial.data.summary.readCount, 1);

  const memberSummary = await app.api(
    `/api/chat/conversations/${groupId}/messages/${messageId}/receipts`,
    { cookie: cookies.g3 }
  );
  assert.equal(memberSummary.status, 200, memberSummary.text);
  assert.equal(memberSummary.json.readCount, 1);
  assert.equal(memberSummary.json.readBy, undefined);

  // Marking a notification read updates only that member's badge and page.
  const g3Mark = g3Sse.mark();
  const g2NoticeList = await notifications(cookies.g2);
  const g2MessageNotice = g2NoticeList.json.notifications.find(
    (item) => item.type === 'message' && item.link === `/messages?c=${groupId}`
  );
  assert.ok(g2MessageNotice);
  const markRead = await app.api(`/api/notifications/${g2MessageNotice.id}/read`, {
    method: 'POST',
    cookie: cookies.g2,
    body: {}
  });
  assert.equal(markRead.status, 200, markRead.text);
  const g2ReadEvent = await g2Sse.waitFor(
    (entry) =>
      entry.event === 'notification:read' && entry.data.id === g2MessageNotice.id,
    { timeout: 2000 }
  );
  assert.equal(g2ReadEvent.data.count, 1);
  assert.equal(
    await g3Sse.expectNone((entry) => entry.event === 'notification:read', { from: g3Mark }),
    true
  );

  // A removed member gets a removal event and no more message events.
  const g3Mark2 = g3Sse.mark();
  const removed = await app.api(`/api/chat/conversations/${groupId}/members/${ids.g3}`, {
    method: 'DELETE',
    cookie: cookies.g1
  });
  assert.equal(removed.status, 200, removed.text);
  await g3Sse.waitFor(
    (entry) =>
      entry.event === 'chat:conversation_removed' && entry.data.conversationId === groupId,
    { from: g3Mark2 }
  );
  const g2Members = await g2Sse.waitFor(
    (entry) =>
      entry.event === 'chat:members' &&
      entry.data.conversationId === groupId &&
      entry.data.members.length === 2,
    { from: marks.g2 }
  );
  assert.equal(g2Members.data.conversation.members.length, 2);

  const g3Messages = await app.api(`/api/chat/conversations/${groupId}/messages`, {
    cookie: cookies.g3
  });
  assert.equal(g3Messages.status, 403, g3Messages.text);
  const afterRemovalMark = g3Sse.mark();
  const nextMessage = await sendMessage(groupId, cookies.g1, 'After member removal');
  assert.equal(nextMessage.status, 201, nextMessage.text);
  await g2Sse.waitFor(
    (entry) =>
      entry.event === 'chat:message' && entry.data.message.id === nextMessage.json.message.id,
    { from: marks.g2 }
  );
  assert.equal(
    await g3Sse.expectNone(
      (entry) =>
        entry.event === 'chat:message' && entry.data.message.id === nextMessage.json.message.id,
      { from: afterRemovalMark }
    ),
    true
  );

  await Promise.all([g1Sse.close(), g2Sse.close(), g3Sse.close(), outsiderSse.close()]);
});

test('group membership changes send events to the right members only', async () => {
  const g1Sse = openSse(app.baseUrl, cookies.g1);
  const g2Sse = openSse(app.baseUrl, cookies.g2);
  const g3Sse = openSse(app.baseUrl, cookies.g3);
  const outsiderSse = openSse(app.baseUrl, cookies.g4);
  await Promise.all([
    g1Sse.waitFor((entry) => entry.event === 'ready'),
    g2Sse.waitFor((entry) => entry.event === 'ready'),
    g3Sse.waitFor((entry) => entry.event === 'ready'),
    outsiderSse.waitFor((entry) => entry.event === 'ready')
  ]);

  const created = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.g1,
    body: { type: 'group', title: 'Membership Events Group', memberIds: [ids.g2] }
  });
  assert.equal(created.status, 201, created.text);
  const groupId = created.json.conversation.id;
  await g2Sse.waitFor(
    (entry) => entry.event === 'chat:conversation' && entry.data.conversation.id === groupId
  );

  const g3Mark = g3Sse.mark();
  const added = await app.api(`/api/chat/conversations/${groupId}/members`, {
    method: 'POST',
    cookie: cookies.g1,
    body: { userId: ids.g3 }
  });
  assert.equal(added.status, 201, added.text);
  const addedNotice = await g3Sse.waitFor(
    (entry) =>
      entry.event === 'notification:new' &&
      entry.data.notification.type === 'group_added' &&
      entry.data.notification.link === `/messages?c=${groupId}`,
    { from: g3Mark }
  );
  assert.equal(addedNotice.data.notification.body, 'Membership Events Group');
  const g3Members = await g3Sse.waitFor(
    (entry) =>
      entry.event === 'chat:members' &&
      entry.data.conversationId === groupId &&
      entry.data.members.length === 3,
    { from: g3Mark }
  );
  assert.equal(g3Members.data.conversation.title, 'Membership Events Group');
  const g2Update = await g2Sse.waitFor(
    (entry) =>
      entry.event === 'chat:members' &&
      entry.data.conversationId === groupId &&
      entry.data.members.length === 3
  );
  assert.equal(g2Update.data.members.length, 3);
  assert.equal(
    await outsiderSse.expectNone(
      (entry) =>
        entry.event === 'chat:members' || entry.event === 'notification:new',
      { from: 0 }
    ),
    true
  );

  // Non-member cannot connect to or receive updates for the group.
  const outsiderSend = await sendMessage(groupId, cookies.g4, 'Outsider attempt');
  assert.equal(outsiderSend.status, 403, outsiderSend.text);

  await Promise.all([g1Sse.close(), g2Sse.close(), g3Sse.close(), outsiderSse.close()]);
});

test('multiple tabs receive the same event and logout closes every stream for the session', async () => {
  const tab1 = openSse(app.baseUrl, cookies.cap);
  const tab2 = openSse(app.baseUrl, cookies.cap);
  const aliceSse = openSse(app.baseUrl, cookies.alice);
  await Promise.all([
    tab1.waitFor((entry) => entry.event === 'ready'),
    tab2.waitFor((entry) => entry.event === 'ready'),
    aliceSse.waitFor((entry) => entry.event === 'ready')
  ]);

  const created = await app.api('/api/chat/conversations', {
    method: 'POST',
    cookie: cookies.alice,
    body: { type: 'direct', memberIds: [ids.cap] }
  });
  assert.equal(created.status, 201, created.text);
  const sent = await sendMessage(created.json.conversation.id, cookies.alice, 'Two tabs event');
  assert.equal(sent.status, 201, sent.text);
  const messageId = sent.json.message.id;

  for (const tab of [tab1, tab2]) {
    const event = await tab.waitFor(
      (entry) => entry.event === 'chat:message' && entry.data.message.id === messageId
    );
    assert.equal(event.data.message.body, 'Two tabs event');
  }

  // Logout deletes the session and closes both SSE streams immediately.
  const logout = await app.api('/api/logout', { method: 'POST', cookie: cookies.cap, body: {} });
  assert.equal(logout.status, 200, logout.text);
  await Promise.all([tab1.waitClosed(), tab2.waitClosed()]);
  assert.equal(tab1.closed, true);
  assert.equal(tab2.closed, true);

  const me = await app.api('/api/me', { cookie: cookies.cap });
  assert.equal(me.status, 401, me.text);
  assert.equal(aliceSse.closed, false, 'other users keep their streams');
  await Promise.all([tab1.close(), tab2.close(), aliceSse.close()]);
});

test('heartbeat pings keep events streaming and dead clients are cleaned up', async () => {
  const capped = createChatTestApp('realtime-heartbeat', {
    env: { SSE_HEARTBEAT_MS: '1000', SSE_MAX_CONNECTIONS_PER_USER: '1' }
  });
  try {
    await capped.start();
    await capped.register('a', 'Heartbeat A', 'student');
    await capped.register('b', 'Heartbeat B', 'student');
    const sse = openSse(capped.baseUrl, capped.cookies.a);
    await sse.opened;
    await sse.waitFor((entry) => entry.event === 'ready');
    await sse.waitPing({ timeout: 4000 });

    // A second tab for the same user closes the first stream (oldest first).
    const second = openSse(capped.baseUrl, capped.cookies.a);
    await second.opened;
    await second.waitFor((entry) => entry.event === 'ready');
    await sse.waitClosed();
    await second.close();
  } finally {
    await capped.stop();
  }
});
