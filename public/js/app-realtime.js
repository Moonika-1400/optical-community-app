'use strict';

/*
 * P1 Stage 5: authenticated Server-Sent Events client.
 *
 * One EventSource per browser tab. It sends only the same-origin session
 * cookie, receives server events, and dispatches them on the document as
 * `oc:realtime-event`. Feature modules (chat, notifications) decide what to
 * draw. If SSE is unavailable, closed, or disconnected, the existing polling
 * code keeps working as the fallback.
 */

(function () {
  const App = window.OCApp;
  if (!App) return;

  const RETRY_BASE_MS = 3000;
  const RETRY_MAX_MS = 60000;
  let source = null;
  let retryTimer = null;
  let retryDelay = RETRY_BASE_MS;
  let stopped = false;

  function isConnected() {
    return Boolean(source && source.readyState === 1);
  }

  function dispatch(event, data) {
    document.dispatchEvent(
      new CustomEvent('oc:realtime-event', { detail: { event, data } })
    );
  }

  function clearRetry() {
    if (retryTimer) window.clearTimeout(retryTimer);
    retryTimer = null;
  }

  function closeSource() {
    if (!source) return;
    try {
      source.close();
    } catch {
      /* already closed */
    }
    source = null;
  }

  function scheduleReconnect() {
    if (stopped || retryTimer) return;
    const delay = retryDelay;
    retryDelay = Math.min(RETRY_MAX_MS, retryDelay * 2);
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      open();
    }, delay);
  }

  function open() {
    if (stopped || !App.state || !App.state.user) return;
    if (!('EventSource' in window)) {
      dispatch('connection', { state: 'unsupported' });
      return;
    }
    closeSource();
    try {
      source = new window.EventSource('/api/events', { withCredentials: true });
    } catch {
      dispatch('connection', { state: 'unavailable' });
      scheduleReconnect();
      return;
    }

    source.addEventListener('open', () => {
      retryDelay = RETRY_BASE_MS;
      dispatch('connection', { state: 'connected' });
    });

    source.addEventListener('ready', (event) => {
      let data = {};
      try {
        data = JSON.parse(event.data || '{}');
      } catch {
        /* ignore malformed payload */
      }
      dispatch('ready', data);
      dispatch('connection', { state: 'connected' });
    });

    const named = [
      'chat:message',
      'chat:receipt',
      'chat:conversation',
      'chat:conversation_removed',
      'chat:members',
      'chat:unread',
      'notification:new',
      'notification:unread',
      'notification:read'
    ];
    for (const name of named) {
      source.addEventListener(name, (event) => {
        let data = {};
        try {
          data = JSON.parse(event.data || '{}');
        } catch {
          return;
        }
        dispatch(name, data);
      });
    }

    source.addEventListener('error', () => {
      const state = source ? source.readyState : 2;
      dispatch('connection', { state: state === 0 ? 'reconnecting' : 'disconnected' });
      // A browser retries CONNECTING on its own. A CLOSED stream (for example
      // after logout or a server restart) needs our own bounded retry.
      if (state === 2) {
        closeSource();
        scheduleReconnect();
      }
    });
  }

  function start() {
    stopped = false;
    retryDelay = RETRY_BASE_MS;
    clearRetry();
    open();
  }

  function stop() {
    stopped = true;
    clearRetry();
    closeSource();
  }

  function reconnectNow() {
    stopped = false;
    clearRetry();
    retryDelay = RETRY_BASE_MS;
    open();
  }

  window.OCRealtime = {
    start,
    stop,
    reconnectNow,
    isConnected,
    supported: 'EventSource' in window
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (App.state && App.state.user && !isConnected()) reconnectNow();
  });

  window.addEventListener('online', () => {
    if (!App.state || !App.state.user) return;
    reconnectNow();
  });

  window.addEventListener('beforeunload', stop);

  // Logout ends the server stream as well. The server closes the stream for
  // the session; closing locally avoids a reconnect attempt with no session.
  document.addEventListener('click', (event) => {
    if (event.target.closest && event.target.closest('[data-logout]')) stop();
  });
})();
