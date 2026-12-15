'use strict';

/*
 * P1 Stage 5: in-process Server-Sent Events hub.
 *
 * One Node.js server process owns all open SSE connections. Connections are
 * indexed by authenticated user id and by session id, so events go only to the
 * owner and logout can close the right streams. The hub has hard connection
 * caps and a heartbeat that removes dead streams, so memory stays bounded.
 *
 * Limitation: this is an in-memory, single-instance hub. If several server
 * instances run behind a load balancer, an event created on instance A is not
 * seen by a client connected to instance B. Multi-instance deployments need a
 * shared broadcast layer (for example PostgreSQL LISTEN/NOTIFY or Redis
 * pub/sub) and sticky or shared subscription support. Until then, clients keep
 * polling as a fallback and see the data on the next poll or refresh.
 */

const DEFAULT_HEARTBEAT_MS = 25000;
const MIN_HEARTBEAT_MS = 1000;
const MAX_HEARTBEAT_MS = 60000;

function numberSetting(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function createRealtimeHub(options = {}) {
  const heartbeatMs = numberSetting(
    options.heartbeatMs,
    DEFAULT_HEARTBEAT_MS,
    MIN_HEARTBEAT_MS,
    MAX_HEARTBEAT_MS
  );
  const maxPerUser = numberSetting(options.maxPerUser, 10, 1, 100);
  const maxTotal = numberSetting(options.maxTotal, 5000, 1, 100000);

  const byUser = new Map();
  const bySession = new Map();
  let total = 0;
  let nextConnectionId = 1;
  let heartbeatTimer = null;

  function addIndex(map, key, conn) {
    if (key === null || key === undefined) return;
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    set.add(conn);
  }

  function removeIndex(map, key, conn) {
    if (key === null || key === undefined) return;
    const set = map.get(key);
    if (!set) return;
    set.delete(conn);
    if (!set.size) map.delete(key);
  }

  function closeConnection(conn) {
    if (!conn || conn.closed) return;
    conn.closed = true;
    total -= 1;
    removeIndex(byUser, conn.userId, conn);
    removeIndex(bySession, conn.sessionId, conn);
    try {
      if (!conn.res.writableEnded) conn.res.end();
    } catch {
      /* the socket is already gone */
    }
  }

  function write(conn, chunk) {
    if (!conn || conn.closed || conn.res.writableEnded || conn.res.destroyed) {
      closeConnection(conn);
      return false;
    }
    try {
      conn.res.write(chunk);
      conn.lastWriteAt = Date.now();
      return true;
    } catch {
      closeConnection(conn);
      return false;
    }
  }

  function sendToConnection(conn, event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    return write(conn, payload);
  }

  function connect(req, res, { userId, sessionId }) {
    const uid = Number(userId);
    if (!Number.isSafeInteger(uid) || uid <= 0) return null;
    if (total >= maxTotal) return null;

    let set = byUser.get(uid);
    if (set && set.size >= maxPerUser) {
      // Close the oldest tab/device of this user instead of growing forever.
      const oldest = set.values().next().value;
      closeConnection(oldest);
      set = byUser.get(uid);
    }

    if (req.socket && typeof req.socket.setTimeout === 'function') {
      req.socket.setTimeout(0);
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const conn = {
      id: nextConnectionId,
      userId: uid,
      sessionId: sessionId || null,
      res,
      req,
      closed: false,
      connectedAt: Date.now(),
      lastWriteAt: Date.now(),
      lastPingAt: 0
    };
    nextConnectionId += 1;
    total += 1;
    addIndex(byUser, uid, conn);
    addIndex(bySession, conn.sessionId, conn);

    const cleanup = () => closeConnection(conn);
    req.on('close', cleanup);
    req.on('aborted', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    // The browser waits this many milliseconds before reconnecting.
    write(conn, 'retry: 3000\n\n');
    sendToConnection(conn, 'ready', {
      userId: uid,
      heartbeatMs,
      connectedAt: new Date(conn.connectedAt).toISOString()
    });
    return conn;
  }

  function send(userId, event, data) {
    const uid = Number(userId);
    if (!Number.isSafeInteger(uid) || uid <= 0) return 0;
    const set = byUser.get(uid);
    if (!set || !set.size) return 0;
    let sent = 0;
    for (const conn of Array.from(set)) {
      if (sendToConnection(conn, event, data)) sent += 1;
    }
    return sent;
  }

  function sendToSession(sessionId, event, data) {
    const set = bySession.get(sessionId);
    if (!set || !set.size) return 0;
    let sent = 0;
    for (const conn of Array.from(set)) {
      if (sendToConnection(conn, event, data)) sent += 1;
    }
    return sent;
  }

  function closeSession(sessionId) {
    const set = bySession.get(sessionId);
    if (!set) return 0;
    const list = Array.from(set);
    for (const conn of list) closeConnection(conn);
    return list.length;
  }

  function closeUser(userId, exceptSessionId = null) {
    const set = byUser.get(Number(userId));
    if (!set) return 0;
    let count = 0;
    for (const conn of Array.from(set)) {
      if (exceptSessionId !== null && conn.sessionId === exceptSessionId) continue;
      closeConnection(conn);
      count += 1;
    }
    return count;
  }

  function closeAll() {
    for (const set of Array.from(byUser.values())) {
      for (const conn of Array.from(set)) closeConnection(conn);
    }
  }

  function startHeartbeat() {
    if (heartbeatTimer) return;
    heartbeatTimer = setInterval(() => {
      const stamp = `: ping ${Date.now()}\n\n`;
      for (const set of Array.from(byUser.values())) {
        for (const conn of Array.from(set)) {
          conn.lastPingAt = Date.now();
          write(conn, stamp);
        }
      }
    }, heartbeatMs);
    if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
  }

  function stopHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  function sessionIds() {
    return Array.from(bySession.keys()).filter(
      (id) => id !== null && id !== undefined
    );
  }

  function stats() {
    return {
      connections: total,
      users: byUser.size,
      sessions: bySession.size,
      heartbeatMs,
      maxPerUser,
      maxTotal
    };
  }

  return {
    connect,
    send,
    sendToSession,
    closeSession,
    closeUser,
    closeAll,
    startHeartbeat,
    stopHeartbeat,
    sessionIds,
    stats
  };
}

module.exports = {
  createRealtimeHub,
  DEFAULT_HEARTBEAT_MS,
  numberSetting
};
