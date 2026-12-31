'use strict';

/*
 * P1 Stage 2: message delivery and read receipt helpers.
 *
 * Pure, browser-safe helpers shared by public/js/app-chat.js and by the tests
 * that run in Node. Nothing here talks to the DOM or the network directly, so
 * the status rules and the sequential acknowledgement queue can be tested with
 * a fake transport.
 */

(function (root, factory) {
  const helpers = factory();
  if (typeof module === 'object' && module.exports) module.exports = helpers;
  if (root) root.OCChatReceipts = helpers;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const TICKS = { sent: '✓', delivered: '✓✓', read: '✓✓' };

  function positive(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  function counts(summary) {
    const source = summary || {};
    const total = positive(source.totalRecipients);
    const delivered = positive(source.deliveredCount);
    const read = positive(source.readCount);
    const cap = total || Number.MAX_SAFE_INTEGER;
    return {
      total,
      delivered: Math.min(delivered, cap),
      read: Math.min(read, cap)
    };
  }

  // "read" needs every recipient, "delivered" needs every recipient, and
  // anything less stays "sent". A group message that one member read but
  // another has not opened is still only delivered.
  function statusFor(summary) {
    const { total, delivered, read } = counts(summary);
    if (total > 0 && read >= total) return 'read';
    if (total > 0 && delivered >= total) return 'delivered';
    return 'sent';
  }

  function ticksFor(status) {
    return TICKS[status] || TICKS.sent;
  }

  function labelFor(summary, isGroup) {
    const { total, delivered, read } = counts(summary);
    if (isGroup) return `${delivered}/${total} delivered · ${read}/${total} read`;
    if (read > 0) return 'Read';
    if (delivered > 0) return 'Delivered';
    return 'Sent';
  }

  // Read acknowledgements only cover messages the client has displayed. This
  // returns the newest displayed id when it is newer than the last one already
  // acknowledged, and null when there is nothing new to report.
  function nextReadTarget(lastRequestedId, displayedIds) {
    const last = positive(lastRequestedId);
    let newest = 0;
    for (const value of displayedIds || []) {
      const id = positive(value);
      if (id > newest) newest = id;
    }
    return newest > last ? newest : null;
  }

  /*
   * Sequential delivery acknowledgements.
   *
   * The server accepts one message at a time: the first message in the
   * conversation after this member's watermark. Sending a later id is not proof
   * that earlier messages arrived, so the server refuses it with 409 and
   * `expectedMessageId`.
   *
   * The queue keeps the ids that the client actually received, acknowledges
   * them in ascending order, drops repeats, and stops when it is missing a
   * message the server still expects. A refused later id never moves the
   * watermark.
   */
  function createDeliveryQueue({ post, maxSteps = 240 } = {}) {
    if (typeof post !== 'function') throw new TypeError('post must be a function');
    let queue = [];
    let ackedThrough = null;
    let running = false;
    let blocked = false;

    function prune() {
      if (ackedThrough === null) return;
      queue = queue.filter((id) => id > ackedThrough);
    }

    function pending() {
      return queue.slice();
    }

    function includes(id) {
      return queue.includes(Number(id));
    }

    async function run() {
      if (running) return;
      running = true;
      let steps = 0;
      try {
        while (queue.length && !blocked && steps < maxSteps) {
          const target = queue[0];
          steps += 1;
          let result;
          try {
            result = await post(target);
          } catch (error) {
            const expected =
              error && error.data ? positive(error.data.expectedMessageId) : 0;
            if (error && error.status === 409 && expected) {
              // Only acknowledge the message the server asks for when this
              // client really received it. Otherwise stop: an earlier message
              // is missing, so nothing after it can be acknowledged.
              if (ackedThrough !== null && expected <= ackedThrough) {
                ackedThrough = expected - 1;
                prune();
                continue;
              }
              if (!includes(expected)) {
                blocked = true;
                break;
              }
              ackedThrough = ackedThrough === null ? expected - 1 : Math.max(ackedThrough, expected - 1);
              prune();
              continue;
            }
            if (error && error.status === 400) {
              queue = queue.filter((id) => id !== target);
              continue;
            }
            // Network problem or a temporary server error. Keep the queue and
            // retry on the next poll.
            blocked = true;
            break;
          }
          const acknowledged = positive(result && result.messageId) || target;
          ackedThrough = ackedThrough === null ? acknowledged : Math.max(ackedThrough, acknowledged);
          prune();
        }
      } finally {
        running = false;
      }
    }

    function push(ids) {
      blocked = false;
      for (const value of ids || []) {
        const id = positive(value);
        if (!id) continue;
        if (ackedThrough !== null && id <= ackedThrough) continue;
        if (queue.includes(id)) continue;
        queue.push(id);
      }
      queue = queue.filter((id, index) => queue.indexOf(id) === index);
      queue.sort((a, b) => a - b);
      return run();
    }

    return {
      push,
      pending,
      ackedThrough: () => ackedThrough,
      isBlocked: () => blocked
    };
  }

  // Client-side failed send state. A failed message keeps its original
  // conversation id so retries go to the right conversation and other
  // conversations are not blocked.
  function createFailedSendStore() {
    const failedSends = new Map();
    function makeId() {
      return `failed-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    function add(conversationId, payload) {
      const id = makeId();
      failedSends.set(id, {
        id,
        conversationId: Number(conversationId),
        body: payload && payload.body ? payload.body : '',
        attachment: payload && payload.attachment ? { ...payload.attachment } : null
      });
      return id;
    }
    function get(id) {
      return failedSends.get(id) || null;
    }
    function remove(id) {
      failedSends.delete(id);
    }
    function hasForConversation(conversationId) {
      for (const failed of failedSends.values()) {
        if (Number(failed.conversationId) === Number(conversationId)) return true;
      }
      return false;
    }
    function forConversation(conversationId) {
      const result = [];
      for (const failed of failedSends.values()) {
        if (Number(failed.conversationId) === Number(conversationId)) result.push(failed);
      }
      return result;
    }
    return { add, get, remove, hasForConversation, forConversation, size: () => failedSends.size };
  }

  return {
    TICKS,
    counts,
    statusFor,
    ticksFor,
    labelFor,
    nextReadTarget,
    createDeliveryQueue,
    createFailedSendStore
  };
});
