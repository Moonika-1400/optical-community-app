'use strict';

require('dotenv').config({ quiet: true });

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const db = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const BCRYPT_ROUNDS = Math.min(
  14,
  Math.max(10, Number.parseInt(process.env.BCRYPT_ROUNDS, 10) || 12)
);
const SESSION_COOKIE = 'oc_session';
const SESSION_DURATION_MS = 12 * 60 * 60 * 1000; // browser session, 12 hour maximum
const REMEMBER_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // remember me, 30 days
const ROLES = new Set(['student', 'professional', 'trainer', 'employer']);
const ROLE_LABELS = {
  student: 'Optometry student',
  professional: 'Optical professional',
  trainer: 'Trainer / educator',
  employer: 'Employer'
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// A valid hash used when an email does not exist so login timing does not
// reveal whether an account is registered.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-account-password', BCRYPT_ROUNDS);

app.disable('x-powered-by');
if (IS_PRODUCTION) app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"]
      }
    },
    crossOriginEmbedderPolicy: false
  })
);
app.use(cookieParser());
app.use(express.json({ limit: '16kb' }));

// State-changing requests must be JSON and same-origin. Combined with the
// SameSite=Lax session cookie this blocks common CSRF and form-based attacks.
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (!req.is('application/json')) {
    return res.status(415).json({ error: 'This endpoint accepts JSON requests only.' });
  }
  const origin = req.get('origin');
  if (origin) {
    let allowedOrigin;
    try {
      allowedOrigin = process.env.APP_ORIGIN
        ? new URL(process.env.APP_ORIGIN).origin
        : `${req.protocol}://${req.get('host')}`;
    } catch {
      return res.status(500).json({ error: 'Server origin is not configured correctly.' });
    }

    // Development convenience: localhost and 127.0.0.1 are interchangeable.
    // Production always enforces the exact APP_ORIGIN.
    let isLoopbackDevelopmentOrigin = false;
    if (!IS_PRODUCTION) {
      try {
        const parsed = new URL(origin);
        isLoopbackDevelopmentOrigin = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
          parsed.hostname
        );
      } catch {
        isLoopbackDevelopmentOrigin = false;
      }
    }

    if (origin !== allowedOrigin && !isLoopbackDevelopmentOrigin) {
      return res.status(403).json({ error: 'Request origin is not allowed.' });
    }
  }
  return next();
});

function createRateLimiter({ windowMs, max, message }) {
  const buckets = new Map();
  return function rateLimiter(req, res, next) {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    if (bucket.count > max) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      return res.status(429).json({ error: message });
    }

    if (buckets.size > 5000) {
      for (const [bucketKey, value] of buckets) {
        if (value.resetAt <= now) buckets.delete(bucketKey);
      }
    }
    return next();
  };
}

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many login attempts. Please wait 15 minutes and try again.'
});
const registerLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: 'Too many accounts created from this connection. Please try again later.'
});

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function hashSessionToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone || '',
    role: row.role,
    roleLabel: ROLE_LABELS[row.role] || row.role,
    createdAt: row.created_at
  };
}

function createSession(userId, remember) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = new Date(now + (remember ? REMEMBER_DURATION_MS : SESSION_DURATION_MS)).toISOString();
  const nowIso = new Date(now).toISOString();

  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, remember, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'
  ).run(hashSessionToken(token), userId, remember ? 1 : 0, expiresAt, nowIso);

  return { token, remember, expiresAt };
}

function sessionCookieOptions(remember) {
  const options = {
    httpOnly: true,
    secure: IS_PRODUCTION,
    sameSite: 'lax',
    path: '/'
  };
  if (remember) options.maxAge = REMEMBER_DURATION_MS;
  return options;
}

function setSessionCookie(res, session) {
  res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions(session.remember));
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: IS_PRODUCTION,
    sameSite: 'lax',
    path: '/'
  });
}

function getSession(req) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token || typeof token !== 'string' || token.length > 128) return null;

  const row = db
    .prepare(
      `SELECT
         s.id AS session_id,
         s.expires_at,
         s.last_seen_at,
         u.id,
         u.name,
         u.email,
         u.phone,
         u.role,
         u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(hashSessionToken(token));

  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return null;
  }

  const now = Date.now();
  if (!row.last_seen_at || now - Date.parse(row.last_seen_at) > 60 * 60 * 1000) {
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(now).toISOString(),
      row.session_id
    );
  }

  return {
    id: row.session_id,
    user: publicUser(row)
  };
}

function requireAuth(req, res, next) {
  const session = getSession(req);
  if (!session) {
    res.set('Cache-Control', 'no-store');
    return res.status(401).json({ error: 'Please log in to continue.' });
  }
  req.user = session.user;
  req.sessionId = session.id;
  return next();
}

function validateRegistration(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = normalizeEmail(body.email);
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  const role = typeof body.role === 'string' ? body.role : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
  const errors = {};

  if (name.length < 2 || name.length > 100 || /[\u0000-\u001F\u007F]/.test(name)) {
    errors.name = 'Enter your full name (2 to 100 characters).';
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    errors.email = 'Enter a valid email address.';
  }
  if (phone && (!/^[+()\d\s.-]{7,20}$/.test(phone) || phone.replace(/\D/g, '').length < 6)) {
    errors.phone = 'Enter a valid phone number or leave this blank.';
  }
  if (!ROLES.has(role)) {
    errors.role = 'Choose your role.';
  }
  if (password.length < 8) {
    errors.password = 'Password must be at least 8 characters.';
  } else if (Buffer.byteLength(password, 'utf8') > 72) {
    errors.password = 'Password is too long (maximum 72 bytes).';
  }
  if (confirmPassword !== password) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  return {
    errors,
    data: { name, email, phone: phone || null, role, password }
  };
}

// ---------------------------------------------------------------------------
// Authentication API
// ---------------------------------------------------------------------------

app.post('/api/register', registerLimiter, async (req, res, next) => {
  try {
    const { errors, data } = validateRegistration(req.body || {});
    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        error: 'Please correct the highlighted fields.',
        fields: errors
      });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(data.email);
    if (existing) {
      return res.status(409).json({
        error: 'An account with this email already exists. Please log in instead.',
        fields: { email: 'This email is already registered.' }
      });
    }

    const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);

    let result;
    try {
      result = db
        .prepare(
          'INSERT INTO users (name, email, phone, role, password_hash) VALUES (?, ?, ?, ?, ?)'
        )
        .run(data.name, data.email, data.phone, data.role, passwordHash);
    } catch (error) {
      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        return res.status(409).json({
          error: 'An account with this email already exists. Please log in instead.',
          fields: { email: 'This email is already registered.' }
        });
      }
      throw error;
    }

    return res.status(201).json({
      ok: true,
      message: 'Your account was created. Please log in.',
      user: {
        id: result.lastInsertRowid,
        name: data.name,
        role: data.role
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/login', loginLimiter, async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const remember = req.body?.remember === true;

    if (!email || !password) {
      return res.status(400).json({ error: 'Enter your email address and password.' });
    }

    const user = db
      .prepare(
        'SELECT id, name, email, phone, role, password_hash, created_at FROM users WHERE email = ?'
      )
      .get(email);

    // Always perform a secure comparison to avoid leaking account existence.
    const passwordMatches = await bcrypt.compare(
      password,
      user ? user.password_hash : DUMMY_HASH
    );

    if (!user || !passwordMatches) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }

    const session = createSession(user.id, remember);
    setSessionCookie(res, session);
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: true, user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/me', requireAuth, (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ user: req.user });
});

app.post('/api/logout', (req, res, next) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token && typeof token === 'string') {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token));
    }
    clearSessionCookie(res);
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ ok: true });
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

const publicDir = path.join(__dirname, 'public');

// This page is always checked on the server. The browser cannot reach it by
// requesting a static file because it lives outside the public directory.
app.get('/dashboard', (req, res) => {
  const session = getSession(req);
  if (!session) {
    return res.redirect(302, '/login?next=%2Fdashboard');
  }
  res.set('Cache-Control', 'no-store');
  return res.sendFile(path.join(__dirname, 'views', 'dashboard.html'));
});

app.use(
  express.static(publicDir, {
    extensions: ['html'],
    index: 'index.html',
    maxAge: IS_PRODUCTION ? '1h' : 0,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    }
  })
);

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid request body.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  // Log only the route and error message. Request bodies and credentials are
  // never logged.
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path}: ${err.message}`);
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

let server;
if (require.main === module) {
  server = app.listen(PORT, () => {
    console.log(`Optical Community is running at http://localhost:${PORT}`);
    console.log(`Environment: ${IS_PRODUCTION ? 'production' : 'development'}`);
  });

  const shutdown = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { app, server };
