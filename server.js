'use strict';

require('dotenv').config({ quiet: true });

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const db = require('./db');
const storage = require('./storage');
const { inspectAudio, inspectDocument, inspectVideo } = require('./media-inspect');
const encryption = require('./encryption');
const encryptionHealth = require('./encryption-health');
const { createRealtimeHub } = require('./realtime');
const PDFDocument = require('pdfkit');
const REGISTRATION = require('./config/registration-options');

async function getRegistrationOptions() {
  try {
    const row = await db.prepare("SELECT value FROM app_metadata WHERE name = ?").get('registration_options');
    if (row && row.value) {
      const parsed = JSON.parse(row.value);
      if (parsed && Array.isArray(parsed.professions)) {
        return {
          professions: parsed.professions,
          workplaceTypes: Array.isArray(parsed.workplaceTypes) ? parsed.workplaceTypes : REGISTRATION.workplaceTypes,
          experienceLevels: Array.isArray(parsed.experienceLevels) ? parsed.experienceLevels : REGISTRATION.experienceLevels,
          states: Array.isArray(parsed.states) ? parsed.states : REGISTRATION.states
        };
      }
    }
  } catch (error) {
    // Fall back to the file-based defaults when the table or row is missing.
  }
  return {
    professions: REGISTRATION.professions,
    workplaceTypes: REGISTRATION.workplaceTypes,
    experienceLevels: REGISTRATION.experienceLevels,
    states: REGISTRATION.states
  };
}
const {
  ELIGIBILITY_CATEGORIES,
  ELIGIBILITY_VALUES,
  REQUIREMENT_TYPES,
  RESUME_MAX_BYTES,
  RESUME_MIME_TYPES,
  normalizeEligibleCategories,
  parseJsonArray,
  toJsonArray,
  matchesEligibility
} = require('./mentor-requirements');

const app = express();

// Wrap Express 4 route handlers so a rejected promise is forwarded to the
// central error middleware instead of becoming an unhandled rejection.
const asyncHandler = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);
for (const method of ['get', 'post', 'patch', 'put', 'delete']) {
  const register = app[method].bind(app);
  app[method] = (path, ...handlers) => {
    const wrapped = handlers.map((handler) =>
      Array.isArray(handler)
        ? handler.map((item) =>
            typeof item === 'function' ? asyncHandler(item) : item
          )
        : typeof handler === 'function'
          ? asyncHandler(handler)
          : handler
    );
    return register(path, ...wrapped);
  };
}

// P1 Stage 5: authenticated Server-Sent Events for real-time chat and
// notification updates. This hub is process-local; polling remains the fallback
// and the multi-instance limitation is documented in realtime.js and DEPLOYMENT.md.
const realtime = createRealtimeHub({
  heartbeatMs: process.env.SSE_HEARTBEAT_MS,
  maxPerUser: process.env.SSE_MAX_CONNECTIONS_PER_USER,
  maxTotal: process.env.SSE_MAX_CONNECTIONS
});
realtime.startHeartbeat();

// Close streams whose session was deleted, blocked or expired elsewhere. The
// explicit logout/admin routes close streams immediately; this periodic check
// is the safety net for expiry and for changes made by another process.
const realtimeSessionCheck = setInterval(async () => {
  try {
    const ids = realtime.sessionIds();
    if (!ids.length) return;
    const now = new Date().toISOString();
    for (let offset = 0; offset < ids.length; offset += 200) {
      const chunk = ids.slice(offset, offset + 200);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = await db
        .prepare(`SELECT id FROM sessions WHERE id IN (${placeholders}) AND expires_at > ?`)
        .all(...chunk, now);
      const valid = new Set(rows.map((row) => Number(row.id)));
      for (const id of chunk) {
        if (!valid.has(Number(id))) realtime.closeSession(id);
      }
    }
  } catch {
    /* a transient database error retries on the next check */
  }
}, 60000);
if (typeof realtimeSessionCheck.unref === 'function') realtimeSessionCheck.unref();

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const BCRYPT_ROUNDS = Math.min(
  14,
  Math.max(10, Number.parseInt(process.env.BCRYPT_ROUNDS, 10) || 12)
);
const SESSION_COOKIE = 'oc_session';
// Logins last 30 days by default and 90 days with "remember me". The cookie is
// always persistent so restarting or redeploying the server does not sign people
// out, and the session row lives in SQLite rather than in server memory.
const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // default login, 30 days
const REMEMBER_DURATION_MS = 90 * 24 * 60 * 60 * 1000; // remember me, 90 days
const ALLOWED_ROLES = new Set([
  'student',
  'optometrist',
  'optician',
  'optical_technician',
  'shop_owner',
  'company',
  'trainer',
  'recruiter',
  'professional', // legacy
  'employer' // legacy
]);

const REGISTERABLE_ROLES = new Set([
  'student',
  'optometrist',
  'optician',
  'optical_technician',
  'shop_owner',
  'company',
  'trainer',
  'recruiter',
  // Legacy values stay accepted by the API so existing clients and accounts
  // keep working. The registration interface only offers the eight above.
  'professional',
  'employer'
]);

const ROLE_LABELS = {
  student: 'Optical Student',
  optometrist: 'Optometrist',
  optician: 'Optician',
  optical_technician: 'Optical Technician',
  shop_owner: 'Optical Shop Owner',
  company: 'Optical Company',
  trainer: 'Trainer / Educator',
  recruiter: 'Recruiter',
  professional: 'Optical Professional', // legacy
  employer: 'Employer' // legacy
};

const JOB_ELIGIBLE_ROLES = new Set(['company', 'trainer', 'recruiter', 'shop_owner']);
const ORG_ROLES = new Set(['company', 'shop_owner', 'trainer', 'recruiter']);

// Job-permission decisions an administrator may apply for each current status.
// "none" means the account has no permission record yet. A record can be
// approved again while it is pending or approved, so the job limit can change.
const JOB_PERMISSION_TRANSITIONS = {
  // A missing record can only be approved: the Admin Panel offers no other
  // decision for an account that never asked.
  none: ['approve'],
  pending: ['approve', 'reject', 'revoke', 'suspend'],
  // An approved record can be rejected, which closes its jobs, suspended for
  // moderation, or approved again so the job limit can change.
  approved: ['approve', 'reject', 'revoke', 'suspend'],
  rejected: ['approve'],
  revoked: ['approve'],
  suspended: ['approve']
};
const HIDDEN_JOB_PERMISSION_STATUSES = ['pending', 'rejected', 'revoked', 'suspended'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const JOB_TYPES = ['Full-time', 'Part-time', 'Internship', 'Training'];
const JOB_CATEGORIES = [
  'Optometry',
  'Opticianry',
  'Optical Sales',
  'Lab & Manufacturing',
  'Clinical Support',
  'Education & Training',
  'Management',
  'Recruitment'
];

const COURSE_CATEGORIES = [
  'Optometry',
  'Opticianry',
  'Contact Lenses',
  'Optical Lab',
  'Clinical Skills',
  'Practice Management',
  'Sales & Service',
  'Continuing Education'
];
const COURSE_LEVELS = ['Beginner', 'Intermediate', 'Advanced'];
const LESSON_KINDS = ['video', 'material', 'text'];
const LIVE_STATUSES = ['scheduled', 'live', 'ended', 'cancelled'];

// Allowed live-class status moves. Terminal states cannot move back into an
// active state, and a class cannot be ended before it has started.
const LIVE_CLASS_TRANSITIONS = {
  scheduled: new Set(['scheduled', 'live', 'cancelled']),
  live: new Set(['live', 'ended', 'cancelled']),
  ended: new Set(['ended']),
  cancelled: new Set(['cancelled'])
};

function canTransitionLiveClass(fromStatus, toStatus) {
  return Boolean(LIVE_CLASS_TRANSITIONS[fromStatus] && LIVE_CLASS_TRANSITIONS[fromStatus].has(toStatus));
}
const APPLICATION_STATUSES = ['submitted', 'shortlisted', 'accepted', 'rejected'];

// Accept the recruiter-facing labels as well as the stored values, so the UI can
// send either "received" or "submitted" and "not selected" or "rejected".
function normalizeApplicationStatus(value) {
  const text = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (text === 'received') return 'submitted';
  if (text === 'not_selected' || text === 'notselected') return 'rejected';
  return APPLICATION_STATUSES.includes(text) ? text : null;
}

// Recruiter-defined application questions. The field types map to the form
// controls on the applicant side. Limits keep a single job form reasonable.
const JOB_QUESTION_TYPES = REQUIREMENT_TYPES;
const MAX_JOB_QUESTIONS = 20;
const MAX_QUESTION_LABEL = 200;
const MAX_QUESTION_OPTIONS = 12;
const MAX_OPTION_LENGTH = 120;

// Activity tracking stays additive: new action names can be added here without
// a schema change, because activity_events has no CHECK on its action column.
const ACTIVITY_ACTIONS = new Set([
  'post.created',
  'post.liked',
  'post.unliked',
  'comment.created',
  'comment.deleted'
]);
const ACTIVITY_TARGET_TYPES = new Set(['post', 'comment']);

// Course authoring and live teaching are limited to trainers and administrators.
const TRAINER_ROLES = new Set(['trainer', 'recruiter']);

// Subscription plans are priced in minor units (cents). Payment confirmation is
// performed by an administrator, so no card processor is required.
const SUBSCRIPTION_PLANS = {
  free: {
    id: 'free',
    name: 'Community',
    amount: 0,
    period: 'forever',
    description: 'Profiles, posts, connections, jobs, messaging and open courses.'
  },
  learner: {
    id: 'learner',
    name: 'Learner Plus',
    amount: 1500,
    period: 'month',
    description: 'Everything in Community plus the full course library and certificates.'
  },
  organization: {
    id: 'organization',
    name: 'Organization',
    amount: 4500,
    period: 'month',
    description: 'For optical shops, companies and trainers recruiting and teaching at scale.'
  }
};
const PLAN_CURRENCY = String(process.env.PLAN_CURRENCY || 'USD').trim().slice(0, 8) || 'USD';

const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(PUBLIC_DIR, 'uploads');
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const IMAGE_SIGNATURES = [
  { mime: 'image/jpeg', ext: 'jpg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', ext: 'png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/webp', ext: 'webp', bytes: [0x52, 0x49, 0x46, 0x46] }
];

fs.mkdirSync(path.join(UPLOAD_DIR, 'posts'), { recursive: true });
fs.mkdirSync(path.join(UPLOAD_DIR, 'avatars'), { recursive: true });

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
app.use(express.json({ limit: '12mb' }));

// ---------------------------------------------------------------------------
// Expo mobile client access
//
// Native apps send no Origin header and authenticate with a bearer token that
// the login API returns. A browser build of the app (Expo web / preview) does
// send an Origin, so it needs a small, explicit allow-list from
// APP_MOBILE_ORIGINS. There is no wildcard and no fallback to "any origin".
// ---------------------------------------------------------------------------
function parseOriginList(value) {
  const origins = new Set();
  for (const entry of String(value || '').split(',')) {
    const raw = entry.trim();
    if (!raw) continue;
    try {
      origins.add(new URL(raw).origin);
    } catch {
      /* ignore malformed configuration entries */
    }
  }
  return origins;
}

const MOBILE_ORIGINS = parseOriginList(process.env.APP_MOBILE_ORIGINS);
// Separate browser origins allowed to call the admin APIs with a session cookie.
// Configure with ADMIN_PANEL_ORIGINS (comma-separated). The confirmed separate
// Admin Panel URL is the default, so a missing dashboard value does not break
// cross-origin sign-in. The main app origin is always allowed too.
const DEFAULT_ADMIN_PANEL_ORIGIN = 'https://optical-community-admin.onrender.com';
const ADMIN_PANEL_ORIGINS = parseOriginList(
  process.env.ADMIN_PANEL_ORIGINS || DEFAULT_ADMIN_PANEL_ORIGIN
);
const ADMIN_ORIGINS = new Set([
  ...ADMIN_PANEL_ORIGINS,
  ...parseOriginList(process.env.APP_ORIGIN),
  ...parseOriginList(process.env.RENDER_EXTERNAL_URL)
]);

// Read a bearer token from the Authorization header. The token format is the
// same opaque base64url value stored in the session cookie, so both methods
// resolve to one sessions table.
function bearerToken(req) {
  const header = req.get('authorization');
  if (!header || typeof header !== 'string') return null;
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,128})$/.exec(header.trim());
  return match ? match[1] : null;
}

app.use((req, res, next) => {
  const origin = req.get('origin');
  if (!origin) return next();
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin).origin;
  } catch {
    return next();
  }
  const isAllowedOrigin = ADMIN_ORIGINS.has(parsedOrigin);
  const isMobileOrigin = MOBILE_ORIGINS.has(parsedOrigin);
  if (!isAllowedOrigin && !isMobileOrigin) return next();

  // The separate Admin Panel origin gets CORS headers only on its approved
  // paths. Other member API responses stay unreadable from that origin.
  if (ADMIN_PANEL_ORIGINS.has(parsedOrigin) && !isAdminPanelAllowedRequest(req)) {
    return next();
  }

  res.set('Access-Control-Allow-Origin', parsedOrigin);
  res.set('Vary', 'Origin');
  res.set('Access-Control-Allow-Credentials', 'true');

  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Client-Type');
    res.set('Access-Control-Max-Age', '600');
    return res.status(204).end();
  }
  return next();
});

// Build the set of accepted browser origins for a request. This stays strict:
// only explicitly configured origins plus the exact host this request arrived
// on are allowed. There is no wildcard. Render terminates TLS and forwards the
// original protocol/host, so the forwarded values are used when present.
function allowedOriginsForRequest(req) {
  const origins = new Set();
  const candidates = [
    process.env.APP_ORIGIN,
    process.env.RENDER_EXTERNAL_URL,
    process.env.RENDER_EXTERNAL_HOSTNAME
      ? `https://${process.env.RENDER_EXTERNAL_HOSTNAME}`
      : ''
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      origins.add(new URL(String(candidate).trim()).origin);
    } catch {
      /* ignore malformed configuration entries */
    }
  }

  // Use the Host header set by the platform's proxy, never X-Forwarded-Host:
  // that header can be supplied by the client and would let an attacker make
  // a foreign Origin look same-origin. X-Forwarded-Proto only selects the
  // scheme, so it cannot widen which hosts are accepted.
  const forwardedProto = (req.get('x-forwarded-proto') || '').split(',')[0].trim();
  const protocol =
    forwardedProto === 'http' || forwardedProto === 'https' ? forwardedProto : req.protocol;
  const host = req.get('host');
  if (host) origins.add(`${protocol}://${host}`);

  return origins;
}

// The separate Admin Panel runs on its own origin and may call only the
// authentication, own-password and admin API paths. It never gains access to
// the rest of the member API through its configured origin.
function isAdminPanelOrigin(origin) {
  if (!origin) return false;
  try {
    return ADMIN_PANEL_ORIGINS.has(new URL(origin).origin);
  } catch {
    return false;
  }
}

function isAdminPanelPath(req) {
  const route = req.path || '';
  return (
    route === '/api/login' ||
    route === '/api/logout' ||
    route === '/api/profile/password' ||
    route === '/api/admin' ||
    route.startsWith('/api/admin/')
  );
}

// The separate Admin Panel origin may call the paths above plus GET /api/me
// (and its preflight) to check the signed-in admin. Other member API paths
// stay closed to this origin for reads and writes.
function isAdminPanelAllowedRequest(req) {
  if (isAdminPanelPath(req)) return true;
  if ((req.path || '') !== '/api/me') return false;
  if (req.method === 'GET') return true;
  return (
    req.method === 'OPTIONS' &&
    String(req.get('access-control-request-method') || '').toUpperCase() === 'GET'
  );
}

// Requests with an Origin header must come from an allowed origin. Writes
// must be JSON. The Admin Panel origin is limited to its approved paths for
// every method. Combined with the SameSite=Lax session cookie this blocks
// common CSRF and form-based attacks.
app.use(async (req, res, next) => {
  const isWriteRequest = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
  if (isWriteRequest) {
    // Only body-bearing requests must be JSON. A bodyless DELETE (for example
    // removing a post or connection) is legitimate and has no content type.
    const contentLength = Number.parseInt(req.headers['content-length'] || '0', 10);
    const hasBody = contentLength > 0 || Boolean(req.headers['transfer-encoding']);
    if (hasBody && !req.is('application/json')) {
      return res.status(415).json({ error: 'This endpoint accepts JSON requests only.' });
    }
  }
  const origin = req.get('origin');
  if (origin) {
    let parsedOrigin;
    try {
      parsedOrigin = new URL(origin).origin;
    } catch {
      return res.status(400).json({ error: 'Request origin is not valid.' });
    }

    const allowedOrigins = allowedOriginsForRequest(req);
    if (allowedOrigins.size === 0 && IS_PRODUCTION) {
      return res.status(500).json({ error: 'APP_ORIGIN must be configured in production.' });
    }

    // Development convenience: localhost and 127.0.0.1 are interchangeable.
    // Production always enforces an exact origin match.
    let isLoopbackDevelopmentOrigin = false;
    if (!IS_PRODUCTION) {
      try {
        isLoopbackDevelopmentOrigin = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
          new URL(parsedOrigin).hostname
        );
      } catch {
        isLoopbackDevelopmentOrigin = false;
      }
    }

    // A listed mobile origin may make bearer-token calls only. It cannot ride
    // on the browser session cookie, so allowing it here does not widen the
    // cookie-authenticated web surface.
    const isMobileOrigin = MOBILE_ORIGINS.has(parsedOrigin) && Boolean(bearerToken(req));

    const isAdminPanelRequest =
      ADMIN_PANEL_ORIGINS.has(parsedOrigin) && isAdminPanelAllowedRequest(req);

    if (
      !allowedOrigins.has(parsedOrigin) &&
      !isLoopbackDevelopmentOrigin &&
      !isMobileOrigin &&
      !isAdminPanelRequest
    ) {
      return res.status(403).json({ error: 'Request origin is not allowed.' });
    }
  }
  return next();
});

function createRateLimiter({ windowMs, max, message, keyFn }) {
  const buckets = new Map();
  return function rateLimiter(req, res, next) {
    const now = Date.now();
    const key =
      (typeof keyFn === 'function' ? keyFn(req) : '') ||
      req.ip ||
      req.socket.remoteAddress ||
      'unknown';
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
const postLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 60,
  message: 'Too many posts or comments created. Please try again later.'
});
const jobLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 30,
  message: 'Too many job actions. Please try again later.'
});
const chatLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  message: 'Too many chat messages. Please slow down.'
});
const adminLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 10000 : 120,
  message: 'Too many administrative requests. Please try again later.'
});
const storyLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: 'Too many story uploads. Please try again later.',
  keyFn: (req) =>
    req.user && req.user.id ? `user:${req.user.id}` : req.ip || req.socket.remoteAddress || ''
});

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

// ---------------------------------------------------------------------------
// Encryption at rest for sensitive free-text fields (phone numbers, block
// reasons). Passwords are never encrypted with this key: they are one-way
// bcrypt hashes. Email stays searchable because it is the login identifier.
// ---------------------------------------------------------------------------
const ENCRYPTION_PREFIX = encryption.ENCRYPTION_PREFIX;
let encryptionKey = null;
let encryptionWarningShown = false;

// Loading and validation live in encryption.js so the diagnostic command uses
// the same rules. Development and tests still get a local key file next to the
// SQLite database when APP_ENCRYPTION_KEY is not set.
(function loadEncryptionKey() {
  const result = encryption.loadEncryptionKey({
    production: IS_PRODUCTION,
    createLocal: true
  });
  for (const warning of result.warnings) console.warn(warning);
  if (result.error) {
    // Fail closed: without a stable key, encrypted fields cannot be read or
    // written safely, so production must not start with plaintext fallback.
    console.error(result.error.message);
    process.exit(1);
  }
  encryptionKey = result.key;
})();

function isEncryptedValue(value) {
  return encryption.isEncryptedValue(value);
}

function encryptValue(value) {
  return encryption.encryptValue(encryptionKey, value);
}

function decryptValue(value) {
  if (!encryptionKey && isEncryptedValue(value)) {
    if (!encryptionWarningShown) {
      console.warn('Encrypted data found but APP_ENCRYPTION_KEY is not configured.');
      encryptionWarningShown = true;
    }
    return '';
  }
  return encryption.decryptValue(encryptionKey, value);
}

// Strict variant used for message content. Unlike decryptValue, it never hides
// a decryption failure as an empty string. Plaintext values pass through unchanged.
function decryptMessageValue(value) {
  if (!encryptionKey && isEncryptedValue(value)) {
    if (!encryptionWarningShown) {
      console.warn('Encrypted message found but APP_ENCRYPTION_KEY is not configured.');
      encryptionWarningShown = true;
    }
    throw new Error('MESSAGE_DECRYPTION_FAILED');
  }
  return encryption.decryptMessageValue(encryptionKey, value);
}

// Per-record decryption for lists. A failure becomes an explicit flag instead
// of an empty normal value or a whole-list error. The error itself is dropped,
// so no ciphertext, key or cryptographic detail can reach a response or log.
function decodeStoredText(value) {
  try {
    return { text: decryptMessageValue(value), unreadable: false };
  } catch {
    return { text: '', unreadable: true };
  }
}

async function encryptExistingSensitiveData() {
  if (!encryptionKey) return;
  const targets = [
    {
      table: 'users',
      columns: [
        'phone',
        'blocked_reason',
        // Older EyeConnect profiles may hold these in plain text. New writes
        // are already encrypted by validateProfessionalProfile.
        'eyeconnect_profession_other',
        'eyeconnect_qualification_other',
        'eyeconnect_workplace_other',
        'eyeconnect_work_name',
        'eyeconnect_study_college',
        'eyeconnect_about'
      ]
    },
    { table: 'jobs', columns: ['contact_phone'] }
  ];
  const prefixed = `${ENCRYPTION_PREFIX}%`;
  for (const target of targets) {
    for (const column of target.columns) {
      // Rows without the prefix are always plain text. Rows with the prefix are
      // only skipped when they match the full ciphertext structure, so a note
      // that merely starts with "enc:v1:" is encrypted here too.
      const plain = await db
        .prepare(
          `SELECT id, ${column} AS value FROM ${target.table} WHERE ${column} IS NOT NULL AND ${column} NOT LIKE ?`
        )
        .all(prefixed);
      const marked = await db
        .prepare(
          `SELECT id, ${column} AS value FROM ${target.table} WHERE ${column} LIKE ?`
        )
        .all(prefixed);
      for (const row of plain.concat(marked)) {
        if (row.value === null || row.value === undefined || row.value === '') continue;
        if (isEncryptedValue(row.value)) continue;
        const encrypted = encryptValue(row.value);
        if (encrypted !== row.value) {
          await db
            .prepare(`UPDATE ${target.table} SET ${column} = ? WHERE id = ?`)
            .run(encrypted, row.id);
        }
      }
    }
  }
}

// Older accounts can have a phone number without a lookup hash (for example,
// numbers added before phone sign-in existed). Fill those in at startup so the
// stored pair always stays consistent.
async function backfillPhoneHashes() {
  const rows = await db
    .prepare('SELECT id, phone FROM users WHERE phone IS NOT NULL AND phone_hash IS NULL')
    .all();
  for (const row of rows) {
    const phoneHash = phoneLookupHash(decryptValue(row.phone));
    if (!phoneHash) continue;
    const taken = await db
      .prepare('SELECT id FROM users WHERE phone_hash = ? AND id != ?')
      .get(phoneHash, row.id);
    if (taken) continue;
    await db.prepare('UPDATE users SET phone_hash = ? WHERE id = ?').run(phoneHash, row.id);
  }
}

// One-way lookup value for mobile-number sign-in. The HMAC helper lives in
// encryption.js so the key check can use the same derivation.
function phoneLookupHash(phone) {
  return encryption.phoneLookupHash(encryptionKey, phone);
}

function phoneLookupHashes(phone) {
  return encryption.phoneLookupHashes(encryptionKey, phone);
}

async function findUserByPhone(phone) {
  const hashes = phoneLookupHashes(phone);
  if (!hashes.length) return null;
  return db
    .prepare(`SELECT * FROM users WHERE phone_hash IN (${hashes.map(() => '?').join(', ')}) ORDER BY id ASC LIMIT 1`)
    .get(...hashes);
}

async function findOtherUserByPhone(phone, userId) {
  const hashes = phoneLookupHashes(phone);
  if (!hashes.length) return null;
  return db
    .prepare(
      `SELECT id FROM users WHERE phone_hash IN (${hashes.map(() => '?').join(', ')}) AND id != ? LIMIT 1`
    )
    .get(...hashes, userId);
}

// Validate the EyeConnect professional profile steps. Only values that are
// present are checked, so the same rules serve registration and later profile
// edits. Returns database-ready values (with sensitive free text encrypted).
function validateProfessionalProfile(body) {
  const errors = {};
  const values = {};
  const text = (value, max) => (typeof value === 'string' ? safeText(value, max) : '');

  const professionId = text(body.profession, 40);
  const profession = REGISTRATION.PROFESSION_BY_ID.get(professionId);
  if (professionId && !profession) {
    errors.profession = 'Choose your profession from the list.';
  } else if (professionId) {
    values.eyeconnect_profession = professionId;
  }

  const professionOther = text(body.professionOther, 120);
  if (profession && profession.manual && !professionOther) {
    errors.professionOther = 'Please specify your profession.';
  }
  if (professionOther) values.eyeconnect_profession_other = encryptValue(professionOther);

  if (profession) {
    const raw = Array.isArray(body.qualifications)
      ? body.qualifications
      : typeof body.qualifications === 'string'
        ? [body.qualifications]
        : [];
    const allowed = new Set(profession.qualifications);
    const selected = [...new Set(raw.map((value) => text(value, 120)).filter(Boolean))];
    const invalid = selected.find((value) => !allowed.has(value));
    if (invalid) {
      errors.qualifications = 'Choose from the qualifications listed for your profession.';
    } else if (profession.qualifications.length > 0 && selected.length === 0) {
      errors.qualifications = 'Choose your qualification or subcategory.';
    } else if (selected.length > 1 && !profession.multi) {
      errors.qualifications = 'Choose only one option for this profession.';
    }
    values.eyeconnect_qualifications = JSON.stringify(selected);

    const qualificationOther = text(body.qualificationOther, 120);
    if (selected.includes('Other') && !qualificationOther) {
      errors.qualificationOther = 'Please specify your qualification.';
    }
    values.eyeconnect_qualification_other = qualificationOther ? encryptValue(qualificationOther) : null;
  }

  const workplaceId = text(body.workplaceType, 40);
  if (profession && !workplaceId) {
    errors.workplaceType = 'Choose where you currently work.';
  } else if (workplaceId && !REGISTRATION.WORKPLACE_BY_ID.has(workplaceId)) {
    errors.workplaceType = 'Choose a valid workplace type.';
  } else if (workplaceId) {
    values.eyeconnect_workplace_type = workplaceId;
  }

  const workplaceOther = text(body.workplaceOther, 120);
  if (workplaceId === 'other' && !workplaceOther) {
    errors.workplaceOther = 'Please specify your workplace type.';
  }
  if (workplaceOther) values.eyeconnect_workplace_other = encryptValue(workplaceOther);

  const organizationName = text(body.organizationName, 140);
  if (workplaceId && !['not_working', 'student', 'self_employed', 'other'].includes(workplaceId) && !organizationName) {
    errors.organizationName = 'Enter the organization, hospital or shop name.';
  }
  values.eyeconnect_work_name = organizationName ? encryptValue(organizationName) : null;

  const workState = text(body.workState, 80);
  const workDistrict = text(body.workDistrict, 80);
  const workCity = text(body.workCity, 80);
  if (workplaceId && workplaceId !== 'not_working') {
    if (!workState) errors.workState = 'Enter the state.';
    if (!workCity) errors.workCity = 'Enter the city or town.';
  }
  values.eyeconnect_work_state = workState || null;
  values.eyeconnect_work_district = workDistrict || null;
  values.eyeconnect_work_city = workCity || null;

  const studyCollege = text(body.studyCollege, 140);
  const studyState = text(body.studyState, 80);
  const studyDistrict = text(body.studyDistrict, 80);
  const studyCity = text(body.studyCity, 80);
  if (workplaceId === 'student') {
    if (!studyCollege) errors.studyCollege = 'Enter your college or institution name.';
    if (!studyState) errors.studyState = 'Enter the state.';
    if (!studyCity) errors.studyCity = 'Enter the city or town.';
  }
  values.eyeconnect_study_college = studyCollege ? encryptValue(studyCollege) : null;
  values.eyeconnect_study_state = studyState || null;
  values.eyeconnect_study_district = studyDistrict || null;
  values.eyeconnect_study_city = studyCity || null;

  const state = text(body.state, 80);
  const district = text(body.district, 80);
  const city = text(body.city, 80);
  values.eyeconnect_state = state || null;
  values.eyeconnect_district = district || null;
  values.eyeconnect_city = city || null;

  const experience = text(body.experienceLevel, 40);
  if (experience.length > 40) {
    errors.experienceLevel = 'Choose a valid experience range.';
  }
  values.eyeconnect_experience = experience || null;

  const about = text(body.about, 1000);
  values.eyeconnect_about = about ? encryptValue(about) : null;

  const complete =
    Boolean(values.eyeconnect_profession && values.eyeconnect_workplace_type) &&
    !Object.keys(errors).length;
  values.profile_completed = complete ? 1 : 0;

  return { errors, values };
}

function hashSessionToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function roleLabel(role) {
  return ROLE_LABELS[role] || role;
}

function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    // Mobile-only sign-ups get an internal placeholder address. It is never
    // shown to the member or to anyone else.
    email: String(row.email || '').endsWith('@mobile.eyeconnect.local') ? '' : row.email,
    phone: decryptValue(row.phone) || '',
    role: row.role,
    roleLabel: roleLabel(row.role),
    headline: row.headline || '',
    bio: row.bio || '',
    skills: row.skills || '',
    experience: row.experience || '',
    location: row.location || '',
    education: row.education || '',
    website: row.website || '',
    organizationName: row.organization_name || '',
    companySize: row.company_size || '',
    founded: row.founded || '',
    profilePicture: row.profile_picture || '',
    isAdmin: Boolean(row.is_admin),
    isBlocked: Boolean(row.is_blocked),
    isPrivate: Boolean(row.is_private),
    isOrganization: ORG_ROLES.has(row.role),
    // Profession and role verification are administrator-controlled. They are
    // read-only here and are never accepted from a member profile request.
    verifiedProfession: row.verified_profession || '',
    verifiedProfessionLabel: row.verified_profession
      ? REGISTRATION.professionLabel(row.verified_profession)
      : '',
    trainerApproved: Boolean(row.trainer_approved),
    professional: professionalProfile(row),
    profileCompleted: Boolean(row.profile_completed),
    createdAt: row.created_at,
    updatedAt: row.updated_at || null
  };
}

function parseQualifications(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

// Professional data added by the EyeConnect registration flow. Free-text
// answers (organization, college, about) are stored encrypted.
function professionalProfile(row) {
  if (!row) return null;
  const profession = row.eyeconnect_profession || '';
  return {
    profession,
    professionLabel: REGISTRATION.professionLabel(profession),
    verifiedProfession: row.verified_profession || '',
    verifiedProfessionLabel: row.verified_profession
      ? REGISTRATION.professionLabel(row.verified_profession)
      : '',
    professionVerified: Boolean(row.verified_profession),
    professionOther: decryptValue(row.eyeconnect_profession_other) || '',
    qualifications: parseQualifications(row.eyeconnect_qualifications),
    qualificationOther: decryptValue(row.eyeconnect_qualification_other) || '',
    workplaceType: row.eyeconnect_workplace_type || '',
    workplaceLabel: REGISTRATION.workplaceLabel(row.eyeconnect_workplace_type),
    workplaceOther: decryptValue(row.eyeconnect_workplace_other) || '',
    organizationName: decryptValue(row.eyeconnect_work_name) || '',
    workState: row.eyeconnect_work_state || '',
    workDistrict: row.eyeconnect_work_district || '',
    workCity: row.eyeconnect_work_city || '',
    studyCollege: decryptValue(row.eyeconnect_study_college) || '',
    studyState: row.eyeconnect_study_state || '',
    studyDistrict: row.eyeconnect_study_district || '',
    studyCity: row.eyeconnect_study_city || '',
    state: row.eyeconnect_state || '',
    district: row.eyeconnect_district || '',
    city: row.eyeconnect_city || '',
    experienceLevel: row.eyeconnect_experience || '',
    about: decryptValue(row.eyeconnect_about) || ''
  };
}

// Profiles shown to other members never expose email or phone unless the
// viewer is the owner or an administrator.
async function isConnected(viewerId, targetId) {
  if (!viewerId || !targetId || viewerId === targetId) return false;
  const row = await db
    .prepare("SELECT status FROM connections WHERE (requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?)")
    .get(viewerId, targetId, targetId, viewerId);
  return Boolean(row && row.status === 'accepted');
}

async function publicProfile(row, viewer) {
  const base = publicUser(row);
  const isSelf = Boolean(viewer && viewer.id === row.id);
  const isAdmin = Boolean(viewer && viewer.isAdmin);
  const connected = isSelf || isAdmin ? true : await isConnected(viewer && viewer.id, row.id);
  const isPrivate = Boolean(row.is_private);
  const canViewFull = isSelf || isAdmin || !isPrivate || connected;
  const profile = {
    ...base,
    email: isSelf || isAdmin ? base.email : '',
    phone: isSelf || isAdmin ? base.phone : '',
    connectionCount: Number(row.connection_count || 0),
    postCount: Number(row.post_count || 0),
    isPrivate,
    canViewFull,
    connectionStatus: connected ? 'connected' : (viewer ? 'none' : 'none')
  };
  if (!canViewFull) {
    // Hide detailed fields for private accounts from non-connections.
    profile.bio = '';
    profile.headline = '';
    profile.skills = '';
    profile.experience = '';
    profile.location = '';
    profile.education = '';
    profile.website = '';
    profile.organizationName = '';
    profile.companySize = '';
    profile.founded = '';
    profile.verifiedProfession = '';
    profile.verifiedProfessionLabel = '';
    profile.trainerApproved = false;
    profile.professional = null;
    profile.profilePicture = '';
  }
  delete profile.isBlocked;
  return profile;
}

function safeText(value, max = 5000) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}

function optionalText(value, max = 5000) {
  return safeText(value, max);
}

function exceedsLength(value, max) {
  return typeof value === 'string' && value.length > max;
}

function isJobEligibleRole(role) {
  if (!JOB_ELIGIBLE_ROLES) return false;
  if (typeof JOB_ELIGIBLE_ROLES.has === 'function') return JOB_ELIGIBLE_ROLES.has(role);
  if (Array.isArray(JOB_ELIGIBLE_ROLES)) return JOB_ELIGIBLE_ROLES.includes(role);
  return false;
}

function normalizeHttpUrl(value) {
  const text = optionalText(value, 500);
  if (!text) return '';
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function positiveInt(value, fallback, max = 100) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

async function saveImageDataUrl(value, folder) {
  if (typeof value !== 'string' || !value.startsWith('data:image/')) {
    const error = new Error('Choose a valid JPEG, PNG or WebP image.');
    error.status = 400;
    throw error;
  }

  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(value);
  if (!match) {
    const error = new Error('Use a JPEG, PNG or WebP image.');
    error.status = 400;
    throw error;
  }

  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) {
    const error = new Error('The selected image is empty.');
    error.status = 400;
    throw error;
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    const error = new Error('Images must be 3 MB or smaller.');
    error.status = 413;
    throw error;
  }

  const signature = IMAGE_SIGNATURES.find((entry) =>
    entry.bytes.every((byte, index) => buffer[index] === byte)
  );
  if (!signature) {
    const error = new Error('The file is not a valid JPEG, PNG or WebP image.');
    error.status = 400;
    throw error;
  }
  if (signature.ext === 'webp' && buffer.toString('ascii', 8, 12) !== 'WEBP') {
    const error = new Error('The file is not a valid WebP image.');
    error.status = 400;
    throw error;
  }

  const safeFolder = folder === 'avatars' ? 'avatars' : 'posts';
  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${signature.ext}`;
  const key = `${safeFolder}/${filename}`;
  await storage.put(key, buffer, match[1].toLowerCase());
  return `/uploads/${key}`;
}

// Chat and lesson attachments: images, documents and short videos. Each kind
// has its own size ceiling and a MIME allow-list, and uploads stay on the
// server's persistent upload directory rather than in the database.
const ATTACHMENT_KINDS = {
  image: {
    max: 3 * 1024 * 1024,
    extensions: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
  },
  document: {
    max: 5 * 1024 * 1024,
    extensions: {
      'application/pdf': 'pdf',
      'application/msword': 'doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
      'text/plain': 'txt',
      'application/zip': 'zip'
    }
  },
  video: {
    max: 8 * 1024 * 1024,
    extensions: { 'video/mp4': 'mp4', 'video/webm': 'webm' }
  },
  // Voice messages and audio files. Browsers label the same container in more
  // than one way, so the common aliases map to one stored extension.
  audio: {
    max: 5 * 1024 * 1024,
    extensions: {
      'audio/webm': 'webm',
      'audio/ogg': 'ogg',
      'audio/mp4': 'm4a',
      'audio/x-m4a': 'm4a',
      'audio/mpeg': 'mp3',
      'audio/wav': 'wav',
      'audio/x-wav': 'wav',
      'audio/wave': 'wav'
    }
  }
};

// Content types used when an audio attachment is served. The file extension
// alone cannot tell audio WebM from video WebM, so the message row's type is
// checked in the /uploads route.
const AUDIO_CONTENT_TYPES = {
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav'
};

// Keep the stored display name safe and make sure its extension matches the
// validated MIME type. Path parts and control characters are never kept.
function prepareAttachmentName(value, expectedExt, allowedExtensions, invalid) {
  const raw = String(value || '').replace(/\\/g, '/').split('/').pop() || '';
  const cleaned = safeText(raw, 160).replace(/[. ]+$/, '');
  if (!cleaned) return `attachment.${expectedExt}`;
  const dot = cleaned.lastIndexOf('.');
  if (dot > 0) {
    const ext = cleaned.slice(dot + 1).toLowerCase();
    if (!allowedExtensions.includes(ext)) throw invalid('The file name does not match its type.');
    return cleaned;
  }
  return `${cleaned}.${expectedExt}`;
}

async function saveAttachmentDataUrl(value, { name = '' } = {}) {
  const invalid = (message, status = 400) => {
    const error = new Error(message);
    error.status = status;
    return error;
  };
  if (typeof value !== 'string' || !value.startsWith('data:')) {
    throw invalid('Choose a valid image, document, audio or video file.');
  }
  const match = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(value);
  if (!match) throw invalid('Choose a valid image, document, audio or video file.');

  const mime = match[1].toLowerCase();
  const kind = Object.keys(ATTACHMENT_KINDS).find((key) =>
    Object.prototype.hasOwnProperty.call(ATTACHMENT_KINDS[key].extensions, mime)
  );
  if (!kind) {
    throw invalid(
      'Supported files: JPEG, PNG, WebP, PDF, Word, text, ZIP, MP4, WebM, MP3, WAV, M4A and Ogg audio.'
    );
  }

  const spec = ATTACHMENT_KINDS[kind];
  const expectedExt = spec.extensions[mime];
  const allowedExtensions =
    kind === 'image' && mime === 'image/jpeg' ? ['jpg', 'jpeg'] : [expectedExt];
  const safeName = prepareAttachmentName(name, expectedExt, allowedExtensions, invalid);
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) throw invalid('The selected file is empty.');
  if (buffer.length > spec.max) {
    throw invalid(`This file is too large. The limit is ${Math.round(spec.max / (1024 * 1024))} MB.`, 413);
  }

  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng = buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG';
  const isWebp =
    buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';

  // Video and document files are checked by their internal structure. For
  // images the magic bytes must match the declared MIME type.
  const imageSignatureByMime = {
    'image/jpeg': isJpeg,
    'image/png': isPng,
    'image/webp': isWebp
  };
  let matchesKind = kind === 'image' && Boolean(imageSignatureByMime[mime]);
  if (kind === 'audio') {
    try {
      inspectAudio(buffer, mime);
      matchesKind = true;
    } catch (error) {
      if (error && error.code === 'VIDEO_TRACK') {
        throw invalid('Audio files must not contain video tracks.');
      }
      throw invalid('The file content does not match its type.');
    }
  } else if (kind === 'video') {
    try {
      inspectVideo(buffer, mime);
      matchesKind = true;
    } catch {
      throw invalid('The file content does not match its type.');
    }
  } else if (kind === 'document') {
    try {
      inspectDocument(buffer, mime);
      matchesKind = true;
    } catch {
      throw invalid('The file content does not match its type.');
    }
  }
  if (!matchesKind) {
    throw invalid('The file content does not match its type.');
  }

  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${expectedExt}`;
  const key = `chat/${filename}`;
  await storage.put(key, buffer, mime);
  return {
    path: `/uploads/${key}`,
    type: kind,
    name: safeName
  };
}

// ---------------------------------------------------------------------------
// Private resumes
//
// Resumes never use the /uploads/... URL space. The storage key is a random
// name under `resumes/` and is kept in the database only. A browser downloads
// a resume through /api/applications/:id/resume after an authorization check.
// The declared file type, extension and client name are never trusted: the
// real type comes from the file signature.
// ---------------------------------------------------------------------------

const RESUME_EXTENSIONS = {
  pdf: { mime: 'application/pdf', ext: 'pdf' },
  doc: { mime: 'application/msword', ext: 'doc' },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: 'docx'
  }
};

function resumeError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

// Detect the real format from the bytes. A DOCX file is a ZIP package, so the
// check also confirms that the Word document part is present.
function resumeKind(buffer) {
  if (buffer.length >= 5 && buffer.toString('ascii', 0, 5) === '%PDF-') return 'pdf';
  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  ) {
    return 'doc';
  }
  if (buffer.length > 200 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
    const hasContentTypes = buffer.includes(Buffer.from('[Content_Types].xml'));
    const hasDocument = buffer.includes(Buffer.from('word/document.xml'));
    if (hasContentTypes && hasDocument) return 'docx';
  }
  return null;
}

// Build a safe display name. Path parts and unusual characters are removed and
// the extension always matches the detected format.
function safeResumeName(value, ext) {
  const raw = String(value || '').replace(/\\/g, '/').split('/').pop() || '';
  const base = raw
    .replace(/\.[A-Za-z0-9]{1,8}$/, '')
    .replace(/[^\w .()&+-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return `${base || 'resume'}.${ext}`;
}

// Validate and store one resume sent as a data URL. Returns the private storage
// key and the metadata that is safe to show in an application response.
async function saveResumeDataUrl(value) {
  const payload = value && typeof value === 'object' ? value : { data: value };
  const dataUrl = typeof payload.data === 'string' ? payload.data : '';
  if (!dataUrl) throw resumeError('Choose a resume file to upload.');

  const match = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) throw resumeError('Choose a PDF, DOC or DOCX resume.');
  if (!Object.prototype.hasOwnProperty.call(RESUME_MIME_TYPES, match[1].toLowerCase())) {
    throw resumeError('Choose a PDF, DOC or DOCX resume.');
  }

  const base64 = match[2].replace(/\s+/g, '');
  // Reject an oversized file before decoding it, so a large body is cheap.
  if (Math.ceil((base64.length * 3) / 4) > RESUME_MAX_BYTES + 4) {
    throw resumeError('This resume is too large. The limit is 5 MB.', 413);
  }
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length) throw resumeError('The selected resume file is empty.');
  if (buffer.length > RESUME_MAX_BYTES) {
    throw resumeError('This resume is too large. The limit is 5 MB.', 413);
  }

  const kind = resumeKind(buffer);
  if (!kind) {
    throw resumeError('The file content does not match a PDF, DOC or DOCX file.');
  }

  const spec = RESUME_EXTENSIONS[kind];
  const key = `resumes/${Date.now()}-${crypto.randomBytes(16).toString('hex')}.${spec.ext}`;
  await storage.put(key, buffer, spec.mime);
  return {
    key,
    name: safeResumeName(payload.name, spec.ext),
    mime: spec.mime,
    size: buffer.length
  };
}

function removeUpload(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath.startsWith('/uploads/')) return;
  const key = relativePath.slice('/uploads/'.length);
  storage.remove(key).catch(() => {});
}

function safeDownloadName(value, fallback = 'attachment') {
  const cleaned = String(value || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 160);
  return cleaned || fallback;
}

// Serves bytes from private storage with optional HTTP byte ranges so video
// controls can seek and stream. A download request adds an attachment header.
function sendPrivateUpload(req, res, buffer, contentType, downloadName = '') {
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Type', contentType || 'application/octet-stream');
  res.set('Accept-Ranges', 'bytes');

  if (downloadName) {
    const name = safeDownloadName(downloadName);
    const asciiName = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'attachment';
    let encoded;
    try {
      encoded = encodeURIComponent(name);
    } catch {
      encoded = encodeURIComponent(asciiName);
    }
    res.set(
      'Content-Disposition',
      `attachment; filename="${asciiName}"; filename*=UTF-8''${encoded}`
    );
  }

  const total = buffer.length;
  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
    const suffixOnly = match && match[1] === '' && match[2] !== '';
    if (!match || (match[1] === '' && match[2] === '') || total === 0) {
      res.status(416);
      res.set('Content-Range', `bytes */${total}`);
      return res.end();
    }
    let start;
    let end;
    if (suffixOnly) {
      const suffix = Number(match[2]);
      if (!Number.isSafeInteger(suffix) || suffix <= 0) {
        res.status(416);
        res.set('Content-Range', `bytes */${total}`);
        return res.end();
      }
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else {
      start = Number(match[1]);
      end = match[2] === '' ? total - 1 : Number(match[2]);
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        start >= total ||
        end < start
      ) {
        res.status(416);
        res.set('Content-Range', `bytes */${total}`);
        return res.end();
      }
      end = Math.min(end, total - 1);
    }
    res.status(206);
    res.set('Content-Range', `bytes ${start}-${end}/${total}`);
    res.set('Content-Length', String(end - start + 1));
    if (req.method === 'HEAD') return res.end();
    return res.send(buffer.subarray(start, end + 1));
  }

  res.set('Content-Length', String(total));
  if (req.method === 'HEAD') return res.end();
  return res.send(buffer);
}

async function insertNotification(executor, userId, { actorId = null, type, title, body = '', link = '' }) {
  if (!userId || Number(userId) === Number(actorId)) return null;
  const result = await executor
    .prepare(
      `INSERT INTO notifications (user_id, actor_id, type, title, body, link)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(userId, actorId || null, type, safeText(title, 200), optionalText(body, 500), optionalText(link, 300));
  return { userId: Number(userId), id: Number(result.lastInsertRowid) };
}

function publicNotification(row) {
  const body = decodeStoredText(row.body || '');
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: body.text,
    unreadable: body.unreadable,
    link: row.link || '',
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
    actor: row.actor_id
      ? {
          id: row.actor_id,
          name: row.actor_name || 'Optical Community',
          role: row.actor_role || '',
          roleLabel: row.actor_role ? roleLabel(row.actor_role) : 'Optical Community',
          profilePicture: row.actor_picture || ''
        }
      : null
  };
}

async function notificationUnreadCount(userId) {
  return (await db
    .prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND COALESCE(is_read, 0) = 0')
    .get(userId)).count;
}

async function publishNotificationEvent(userId, notificationId) {
  try {
    const row = await db
      .prepare(
        `SELECT n.*, u.name AS actor_name, u.role AS actor_role,
                u.profile_picture AS actor_picture
         FROM notifications n
         LEFT JOIN users u ON u.id = n.actor_id
         WHERE n.id = ? AND n.user_id = ?`
      )
      .get(notificationId, userId);
    if (!row) return;
    realtime.send(userId, 'notification:new', {
      notification: publicNotification(row),
      notificationUnread: await notificationUnreadCount(userId)
    });
  } catch {
    /* real-time delivery is best effort; the notification row is saved */
  }
}

async function createNotification(userId, payload) {
  const inserted = await insertNotification(db, userId, payload);
  if (inserted) await publishNotificationEvent(inserted.userId, inserted.id);
  return inserted ? inserted.id : null;
}

async function adminUserIds() {
  return (await db
    .prepare('SELECT id FROM users WHERE is_admin = 1 AND is_blocked = 0')
    .all()
  ).map((row) => row.id);
}

async function notifyAdmins(payload) {
  for (const id of await adminUserIds()) createNotification(id, payload);
}

async function logAdminAction(req, action, targetType = null, targetId = null, details = '', executor = db) {
  await executor.prepare(
    `INSERT INTO admin_actions (admin_id, action, target_type, target_id, details)
     VALUES (?, ?, ?, ?, ?)`
  ).run(req.user.id, action, targetType, targetId, optionalText(details, 1000));
}

// Safe wrappers for detached background work. The underlying functions stay
// strict when awaited, but these wrappers prevent unhandled rejections.
async function createNotificationSafe(userId, payload) {
  try {
    return await createNotification(userId, payload);
  } catch (error) {
    console.error('Notification insert failed');
    return null;
  }
}

async function logAdminActionSafe(req, action, targetType = null, targetId = null, details = '', executor = db) {
  try {
    return await logAdminAction(req, action, targetType, targetId, details, executor);
  } catch (error) {
    console.error('Admin audit log failed');
    return null;
  }
}

async function notifyAdminsSafe(payload) {
  let ids = [];
  try {
    ids = await adminUserIds();
  } catch (error) {
    console.error('Admin notification lookup failed');
    return;
  }
  for (const id of ids) {
    void createNotification(id, payload).catch((error) => {
      console.error('Notification insert failed');
    });
  }
}


// Record one activity event after the operation it describes has succeeded.
// Logging never breaks the request: a failure is reported to the server log and
// the original response is still sent. Call this only from a branch that
// actually changed state, so repeated requests that change nothing are not
// recorded twice.
async function logActivity(userId, action, targetType, targetId, details = null) {
  if (!userId || !ACTIVITY_ACTIONS.has(action) || !ACTIVITY_TARGET_TYPES.has(targetType)) {
    return null;
  }
  const numericId = Number.parseInt(targetId, 10);
  const detailsText =
    details === null || details === undefined
      ? null
      : typeof details === 'object'
        ? JSON.stringify(details).slice(0, 1000)
        : optionalText(details, 1000) || null;
  try {
    const result = await db
      .prepare(
        `INSERT INTO activity_events (user_id, action, target_type, target_id, details)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        action,
        targetType,
        Number.isFinite(numericId) ? numericId : null,
        detailsText
      );
    return result.lastInsertRowid;
  } catch (error) {
    console.error('Could not record activity event:', error.message);
    return null;
  }
}

async function getJobPermission(userId) {
  return (
    await db
      .prepare(
        `SELECT jp.*, reviewer.name AS reviewer_name
         FROM job_permissions jp
         LEFT JOIN users reviewer ON reviewer.id = jp.reviewed_by
         WHERE jp.user_id = ?`
      )
      .get(userId) || null
  );
}

async function activeJobCount(userId) {
  return (await db
    .prepare(
      `SELECT COUNT(*) AS count FROM jobs
       WHERE user_id = ?
         AND status IN ('active','pending')
         AND (deadline IS NULL OR deadline = '' OR deadline >= ?)`
    )
    .get(userId, todayIso())).count;
}

async function jobPostingAccess(user) {
  if (user.isAdmin) {
    return { allowed: true, status: 'approved', activeCount: await activeJobCount(user.id), limit: null, isAdmin: true, verified: true };
  }
  if (!isJobEligibleRole(user.role)) {
    return { allowed: false, reason: 'role', status: 'not-eligible', activeCount: await activeJobCount(user.id), limit: null };
  }
  const permission = await getJobPermission(user.id);
  const activeCount = await activeJobCount(user.id);
  const status = permission ? permission.status : 'none';
  const limit = permission ? permission.job_limit : null;

  // Suspended or revoked publishers stay blocked until an administrator restores access.
  if (status === 'suspended' || status === 'revoked') {
    return { allowed: false, reason: status, status, activeCount, limit };
  }

  // Only organizations explicitly approved by an administrator may publish
  // jobs. Eligibility (role) alone is not enough.
  if (status !== 'approved') {
    return { allowed: false, reason: 'approval', status, activeCount, limit };
  }

  if (limit !== null && activeCount >= limit) {
    return { allowed: false, reason: 'limit', status, activeCount, limit };
  }
  return { allowed: true, status, activeCount, limit, verified: true };
}

async function permissionPayload(userId) {
  const permission = await getJobPermission(userId);
  const activeCount = await activeJobCount(userId);
  return {
    status: permission ? permission.status : 'none',
    jobLimit: permission ? permission.job_limit : null,
    note: permission ? permission.note || '' : '',
    requestedAt: permission ? permission.requested_at : null,
    reviewedAt: permission ? permission.reviewed_at : null,
    activeCount
  };
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

// SQLite timestamps are stored as TEXT. Generate the same lexical format in
// JavaScript so date comparisons behave identically on SQLite and PostgreSQL.
function sqliteDateTime(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString().slice(0, 19).replace('T', ' ');
}

function effectiveJobStatus(job) {
  if (job.status === 'active' && job.deadline && job.deadline < todayIso()) {
    return 'expired';
  }
  return job.status;
}

// The session user is a public profile, so the EyeConnect profession id lives
// inside `professional`. Applicants qualify by profession id or by role.
function eligibilityViewer(viewer) {
  if (!viewer) return null;
  return {
    // Only an administrator-verified profession counts. The self-declared
    // profession is for display and directory search, not for eligibility.
    verified_profession: viewer.verifiedProfession || ''
  };
}

function eligibilityPayload(row, viewer) {
  const ids = normalizeEligibleCategories(row.eligible_categories);
  const categories = ids.map((value) => {
    const match = ELIGIBILITY_CATEGORIES.find((item) => item.value === value);
    return { value, label: match ? match.label : value };
  });
  return {
    restricted: categories.length > 0,
    categories,
    canApply: matchesEligibility(eligibilityViewer(viewer), row.eligible_categories)
  };
}

function publicJob(row, viewer) {
  const permissionStatus = row.owner_permission_status || '';
  const verified = Boolean(row.owner_is_admin) || permissionStatus === 'approved';
  const eligibility = eligibilityPayload(row, viewer);
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    companyName: row.company_name,
    description: row.description,
    category: row.category,
    qualifications: row.qualifications || '',
    skills: row.skills || '',
    experienceRequired: row.experience_required || '',
    location: row.location,
    employmentType: row.employment_type,
    salary: row.salary || '',
    deadline: row.deadline || '',
    applicationLink: row.application_link || '',
    contactEmail: (viewer && (viewer.isAdmin || viewer.id === row.user_id)) ? (row.contact_email || '') : '',
    contactPhone: (viewer && (viewer.isAdmin || viewer.id === row.user_id)) ? (decryptValue(row.contact_phone) || '') : '',
    status: row.status,
    effectiveStatus: effectiveJobStatus(row),
    isVerified: verified,
    createdAt: row.created_at,
    updatedAt: row.updated_at || null,
    isOwner: Boolean(viewer && viewer.id === row.user_id),
    canManage: Boolean(viewer && (viewer.id === row.user_id || viewer.isAdmin)),
    eligibleCategories: eligibility.categories.map((item) => item.value),
    eligibility,
    author: {
      id: row.user_id,
      name: row.owner_name || row.company_name,
      role: row.owner_role || 'company',
      roleLabel: roleLabel(row.owner_role || 'company'),
      profilePicture: row.owner_profile_picture || '',
      organizationName: row.owner_organization_name || row.company_name
    }
  };
}

function profileRowQuery() {
  return `SELECT u.*,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id) AS post_count,
      (SELECT COUNT(*) FROM connections c
        WHERE c.status = 'accepted' AND (c.requester_id = u.id OR c.receiver_id = u.id)) AS connection_count
    FROM users u`;
}

async function getProfileRow(id) {
  return (await db.prepare(`${profileRowQuery()} WHERE u.id = ?`).get(id)) || null;
}

async function relationStatus(viewerId, otherId) {
  const row = await db
    .prepare(
      `SELECT requester_id, receiver_id, status FROM connections
       WHERE (requester_id = ? AND receiver_id = ?)
          OR (requester_id = ? AND receiver_id = ?)
       LIMIT 1`
    )
    .get(viewerId, otherId, otherId, viewerId);
  if (!row) return 'none';
  if (row.status === 'accepted') return 'connected';
  if (row.status === 'pending') {
    return row.requester_id === viewerId ? 'pending_out' : 'pending_in';
  }
  return 'none';
}

function postSelect(viewerId) {
  return `SELECT p.*, u.name AS author_name, u.role AS author_role,
      u.profile_picture AS author_picture, u.headline AS author_headline,
      u.is_admin AS author_is_admin, u.is_private AS author_is_private,
      (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) AS like_count,
      (SELECT COUNT(*) FROM post_comments c WHERE c.post_id = p.id) AS comment_count,
      (SELECT COUNT(*) FROM post_shares s WHERE s.post_id = p.id) AS share_count,
      EXISTS(SELECT 1 FROM post_likes l WHERE l.post_id = p.id AND l.user_id = ?) AS liked_by_me
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE u.is_blocked = 0
      AND (u.is_private = 0 OR u.id = ? OR ? = 1 OR EXISTS (
        SELECT 1 FROM connections c WHERE c.status = 'accepted' AND (
          (c.requester_id = u.id AND c.receiver_id = ?) OR
          (c.requester_id = ? AND c.receiver_id = u.id)
        )
      ))`;
}

function publicPost(row, viewer) {
  return {
    id: row.id,
    userId: row.user_id,
    content: row.content || '',
    imagePath: row.image_path || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at || null,
    likeCount: Number(row.like_count || 0),
    commentCount: Number(row.comment_count || 0),
    shareCount: Number(row.share_count || 0),
    likedByMe: Boolean(row.liked_by_me),
    canEdit: Boolean(viewer && viewer.id === row.user_id),
    canDelete: Boolean(viewer && (viewer.id === row.user_id || viewer.isAdmin)),
    author: {
      id: row.user_id,
      name: row.author_name,
      role: row.author_role,
      roleLabel: roleLabel(row.author_role),
      profilePicture: row.author_picture || '',
      headline: row.author_headline || '',
      isAdmin: Boolean(row.author_is_admin)
    }
  };
}

function publicComment(row, viewer, postOwnerId) {
  return {
    id: row.id,
    postId: row.post_id,
    userId: row.user_id,
    parentId: row.parent_id || null,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at || null,
    canDelete: Boolean(
      viewer && (viewer.id === row.user_id || viewer.id === postOwnerId || viewer.isAdmin)
    ),
    author: {
      id: row.user_id,
      name: row.author_name,
      role: row.author_role,
      roleLabel: roleLabel(row.author_role),
      profilePicture: row.author_picture || ''
    }
  };
}

async function createSession(userId, remember) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = new Date(now + (remember ? REMEMBER_DURATION_MS : SESSION_DURATION_MS)).toISOString();
  const nowIso = new Date(now).toISOString();

  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
  await db.prepare(
    'INSERT INTO sessions (token_hash, user_id, remember, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'
  ).run(hashSessionToken(token), userId, remember ? 1 : 0, expiresAt, nowIso);

  return { token, remember, expiresAt };
}

function sessionCookieOptions(remember, crossSite = false) {
  return {
    httpOnly: true,
    secure: IS_PRODUCTION || crossSite,
    sameSite: crossSite ? 'none' : 'lax',
    path: '/',
    maxAge: remember ? REMEMBER_DURATION_MS : SESSION_DURATION_MS
  };
}

function setSessionCookie(res, session, crossSite = false) {
  res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions(session.remember, crossSite));
}

function clearSessionCookie(res, crossSite = false) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: IS_PRODUCTION || crossSite,
    sameSite: crossSite ? 'none' : 'lax',
    path: '/'
  });
}

// The web browser sends the session token in an HttpOnly cookie. The Expo app
// sends the same token as "Authorization: Bearer ...". Both resolve through
// this one lookup, so expiry, blocking and logout behave the same for each.
function sessionTokensForRequest(req) {
  const tokens = [];
  const cookieToken = req.cookies?.[SESSION_COOKIE];
  if (cookieToken && typeof cookieToken === 'string') tokens.push(cookieToken);
  const headerToken = bearerToken(req);
  if (headerToken && headerToken !== cookieToken) tokens.push(headerToken);
  return tokens;
}

async function findSessionByToken(token) {
  if (!token || typeof token !== 'string' || token.length > 128) return null;

  const row = await db
    .prepare(
      `SELECT
         s.id AS session_id,
         s.expires_at,
         s.last_seen_at,
         u.*
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(hashSessionToken(token));

  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return null;
  }

  const now = Date.now();
  if (!row.last_seen_at || now - Date.parse(row.last_seen_at) > 60 * 60 * 1000) {
    await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(now).toISOString(),
      row.session_id
    );
  }

  return {
    id: row.session_id,
    user: publicUser(row)
  };
}

async function getSession(req) {
  for (const token of sessionTokensForRequest(req)) {
    const session = await findSessionByToken(token);
    if (session) return session;
  }
  return null;
}

async function requireAuth(req, res, next) {
  const session = await getSession(req);
  if (!session) {
    res.set('Cache-Control', 'no-store');
    return res.status(401).json({ error: 'Please log in to continue.' });
  }
  if (session.user.isBlocked) {
    clearSessionCookie(res);
    await db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
    res.set('Cache-Control', 'no-store');
    return res.status(403).json({ error: 'Your account has been blocked. Please contact the administrator.' });
  }
  req.user = session.user;
  req.sessionId = session.id;
  return next();
}

async function requireAuthPage(req, res, next) {
  const session = await getSession(req);
  if (!session) {
    const nextPath = encodeURIComponent(req.originalUrl || '/home');
    return res.redirect(302, `/login?next=${nextPath}`);
  }
  if (session.user.isBlocked) {
    clearSessionCookie(res);
    await db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
    return res.redirect(302, '/login?blocked=1');
  }
  req.user = session.user;
  req.sessionId = session.id;
  return next();
}

function requireAdmin(req, res, next) {
  return requireAuth(req, res, () => {
    if (!req.user.isAdmin) {
      return res.status(403).json({ error: 'Admin access is required.' });
    }
    return next();
  });
}

function requireAdminPage(req, res, next) {
  return requireAuthPage(req, res, () => {
    if (!req.user.isAdmin) {
      return res.redirect(302, '/home');
    }
    return next();
  });
}

function validateRegistration(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = normalizeEmail(body.email);
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  let role = typeof body.role === 'string' ? body.role : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
  const errors = {};
  const professional = validateProfessionalProfile(body || {});

  if (name.length < 2 || name.length > 100 || /[\u0000-\u001F\u007F]/.test(name)) {
    errors.name = 'Enter your full name (2 to 100 characters).';
  }
  if (!email && !phone) {
    errors.email = 'Enter an email address or a mobile number.';
  }
  if (email && (email.length > 254 || !EMAIL_RE.test(email))) {
    errors.email = 'Enter a valid email address.';
  }
  if (phone && (!/^[+()\d\s.-]{7,20}$/.test(phone) || phone.replace(/\D/g, '').length < 6)) {
    errors.phone = 'Enter a valid mobile number or leave this blank.';
  }
  const professionId = professional.values && professional.values.eyeconnect_profession
    ? professional.values.eyeconnect_profession
    : '';
  const selectedProfession = professionId
    ? REGISTRATION.PROFESSION_BY_ID.get(professionId)
    : null;

  // Roles that are produced by the profession mapping require a profession.
  // Trainer, recruiter and the legacy roles keep their direct registration
  // flow, but a profession-derived role can never be chosen without one.
  const PROFESSION_DERIVED_ROLES = new Set(
    (REGISTRATION.professions || []).map((item) => item.role).filter(Boolean)
  );

  if (selectedProfession) {
    const derivedRole = selectedProfession.role;
    if (role && role !== derivedRole) {
      errors.role = 'The selected role does not match your profession.';
    }
    role = derivedRole;
  } else if (
    professionId === '' &&
    PROFESSION_DERIVED_ROLES.has(role) &&
    role !== 'professional' &&
    role !== 'employer'
  ) {
    errors.profession = 'Choose your profession.';
  }

  if (!REGISTERABLE_ROLES.has(role)) {
    errors.role = 'Choose your role.';
  }
  // Never allow a privileged role through registration, even if a client
  // sends it directly.
  if (role === 'admin') {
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

  Object.assign(errors, professional.errors);

  return {
    errors,
    professional,
    data: {
      name,
      // Email is the unique account key. Mobile-only sign-ups get an internal
      // placeholder that is shown nowhere and is not used for sign-in.
      email: email || `${phone.replace(/\D/g, '')}@mobile.eyeconnect.local`,
      phone: phone || null,
      phoneHash: phone ? phoneLookupHash(phone) : null,
      role,
      password
    }
  };
}

// ---------------------------------------------------------------------------
// Authentication API
// ---------------------------------------------------------------------------

// The Expo app identifies itself with this header (or { client: 'mobile' }) so
// the reply can include its bearer token. Browsers never send it, so the web
// replies keep their existing shape.
function mobileClientRequested(req) {
  return (
    String(req.get('x-client-type') || '').toLowerCase() === 'mobile' ||
    req.body?.client === 'mobile'
  );
}

app.post('/api/register', registerLimiter, async (req, res, next) => {
  try {
    const { errors, data, professional } = validateRegistration(req.body || {});
    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        error: 'Please correct the highlighted fields.',
        fields: errors
      });
    }

    const existing = await db.prepare('SELECT id FROM users WHERE email = ?').get(data.email);
    const phoneTaken = data.phoneHash ? await findUserByPhone(data.phone) : null;
    if (existing || phoneTaken) {
      return res.status(409).json({
        error: 'Unable to create an account with these details. If an account already exists, please log in instead.'
      });
    }

    const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);

    const profileValues = { ...professional.values };
    if (typeof req.body?.profilePicture === 'string' && req.body.profilePicture.startsWith('data:')) {
      try {
        profileValues.profile_picture = await saveImageDataUrl(req.body.profilePicture, 'avatars');
      } catch (error) {
        return res.status(error.status || 400).json({ error: error.message });
      }
    }

    const columns = [
      'name',
      'email',
      'phone',
      'phone_hash',
      'role',
      'password_hash',
      ...Object.keys(profileValues)
    ];
    const params = [
      data.name,
      data.email,
      encryptValue(data.phone),
      data.phoneHash,
      data.role,
      passwordHash,
      ...Object.values(profileValues)
    ];

    let result;
    try {
      result = await db
        .prepare(
          `INSERT INTO users (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
        )
        .run(...params);
    } catch (error) {
      if (
        String(error.code || '').startsWith('SQLITE_CONSTRAINT') ||
        db.isUniqueViolation?.(error)
      ) {
        return res.status(409).json({
          error: 'Unable to create an account with these details. If an account already exists, please log in instead.'
        });
      }
      throw error;
    }

    // Start the session at once, so the member goes from the last step of the
    // wizard straight to their user panel. The password check is not needed
    // here: this request created the account.
    const session = await createSession(result.lastInsertRowid, false);
    setSessionCookie(res, session);
    res.set('Cache-Control', 'no-store');

    const payload = {
      ok: true,
      message: 'Your account is ready.',
      redirect: '/home',
      user: {
        id: result.lastInsertRowid,
        name: data.name,
        role: data.role,
        profileCompleted: Boolean(profileValues.profile_completed)
      }
    };
    if (mobileClientRequested(req)) {
      payload.token = session.token;
      payload.expiresAt = session.expiresAt;
    }
    return res.status(201).json(payload);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/login', loginLimiter, async (req, res, next) => {
  try {
    const identifierRaw =
      typeof req.body?.identifier === 'string'
        ? req.body.identifier
        : typeof req.body?.email === 'string'
          ? req.body.email
          : typeof req.body?.phone === 'string'
            ? req.body.phone
            : '';
    const identifier = identifierRaw.trim();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const remember = req.body?.remember === true;

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Enter your email or mobile number and password.' });
    }

    // Sign in with an email address or a mobile number. The phone number is
    // stored encrypted, so it is matched through its one-way lookup hash.
    const user = identifier.includes('@')
      ? await db.prepare('SELECT * FROM users WHERE email = ?').get(normalizeEmail(identifier))
      : await findUserByPhone(identifier);

    // Always perform a secure comparison to avoid leaking account existence.
    const passwordMatches = await bcrypt.compare(
      password,
      user ? user.password_hash : DUMMY_HASH
    );

    if (!user || !passwordMatches) {
      return res.status(401).json({ error: 'Email, mobile number or password is incorrect.' });
    }

    if (user.is_blocked) {
      return res.status(403).json({
        error: 'This account has been suspended. Please contact the Optical Community administrator.'
      });
    }

    const session = await createSession(user.id, remember);
    setSessionCookie(res, session, isAdminPanelOrigin(req.get('origin')));
    res.set('Cache-Control', 'no-store');

    // Browsers keep using the cookie only, so the web response is unchanged.
    const payload = { ok: true, user: publicUser(user) };
    if (mobileClientRequested(req)) {
      payload.token = session.token;
      payload.expiresAt = session.expiresAt;
    }
    return res.json(payload);
  } catch (error) {
    return next(error);
  }
});

app.get('/api/me', requireAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ user: req.user });
});

app.post('/api/logout', async (req, res, next) => {
  try {
    // Delete the session for either authentication method, so a token cannot
    // stay valid after the app signs out.
    const session = await getSession(req);
    for (const token of sessionTokensForRequest(req)) {
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token));
    }
    // Close the SSE streams that belonged to this session right away.
    if (session) realtime.closeSession(session.id);
    clearSessionCookie(res, isAdminPanelOrigin(req.get('origin')));
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/health', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    await db.get('SELECT 1');
    return res.json({ ok: true });
  } catch {
    console.error('Health database check failed');
    return res.status(503).json({ ok: false });
  }
});

// Authenticated Server-Sent Events stream. Each connection is bound to the
// signed-in user id and session id; the hub only sends events addressed to
// that user. Multiple tabs open separate streams. Closing the request or
// logging out removes the stream from the hub.
app.get('/api/events', requireAuth, (req, res, next) => {
  try {
    const connection = realtime.connect(req, res, {
      userId: req.user.id,
      sessionId: req.sessionId
    });
    if (!connection) {
      res.set('Cache-Control', 'no-store');
      return res.status(503).json({
        error: 'Real-time updates are busy. The open page will keep polling.'
      });
    }
    return undefined;
  } catch (error) {
    return next(error);
  }
});

// ---------------------------------------------------------------------------
// Profile API
// ---------------------------------------------------------------------------

app.patch('/api/profile', requireAuth, async (req, res, next) => {
  try {
    const body = req.body || {};
    const errors = {};
    const updates = {};

    if (body.name !== undefined) {
      const name = safeText(body.name, 100);
      if (name.length < 2) errors.name = 'Enter your full name (2 to 100 characters).';
      else updates.name = name;
    }
    if (body.phone !== undefined) {
      const phone = safeText(body.phone, 20);
      if (phone && (!/^[+()\d\s.-]{7,20}$/.test(phone) || phone.replace(/\D/g, '').length < 6)) {
        errors.phone = 'Enter a valid phone number or leave this blank.';
      } else if (!phone) {
        updates.phone = null;
        updates.phone_hash = null;
      } else {
        // The encrypted value and its one-way lookup hash must always change
        // together, or mobile-number sign-in keeps matching the old number.
        const phoneHash = phoneLookupHash(phone);
        const taken = await findOtherUserByPhone(phone, req.user.id);
        if (taken) {
          errors.phone = 'This mobile number is already registered to another account.';
        } else {
          updates.phone = encryptValue(phone);
          updates.phone_hash = phoneHash;
        }
      }
    }
    if (body.role !== undefined) {
      const role = safeText(body.role, 40);
      if (!REGISTERABLE_ROLES.has(role)) {
        errors.role = 'Choose a valid professional role.';
      } else if (role !== req.user.role) {
        // Roles are privileged and must never be self-granted through a
        // profile edit. Only an administrator can change an account role.
        errors.role = 'Only an administrator can change your role.';
      }
    }
    if (body.headline !== undefined) updates.headline = optionalText(body.headline, 120) || null;
    if (body.bio !== undefined) updates.bio = optionalText(body.bio, 1000) || null;
    if (body.skills !== undefined) updates.skills = optionalText(body.skills, 500) || null;
    if (body.experience !== undefined) updates.experience = optionalText(body.experience, 2000) || null;
    if (body.education !== undefined) updates.education = optionalText(body.education, 500) || null;
    if (body.location !== undefined) updates.location = optionalText(body.location, 120) || null;
    if (body.organizationName !== undefined) {
      updates.organization_name = optionalText(body.organizationName, 140) || null;
    }
    if (body.companySize !== undefined) updates.company_size = optionalText(body.companySize, 50) || null;
    if (body.founded !== undefined) updates.founded = optionalText(body.founded, 20) || null;
    if (body.website !== undefined) {
      const rawWebsite = optionalText(body.website, 500);
      const website = normalizeHttpUrl(rawWebsite);
      if (rawWebsite && !website) errors.website = 'Enter a valid http:// or https:// website address.';
      else updates.website = website || null;
    }

    // EyeConnect professional profile fields. They stay editable after
    // registration through the same rules used at sign-up.
    if (body.profession !== undefined || body.workplaceType !== undefined) {
      const professional = validateProfessionalProfile(body);
      Object.assign(errors, professional.errors);
      Object.assign(updates, professional.values);
    }

    let newPicture = null;
    if (typeof body.profilePicture === 'string' && body.profilePicture.startsWith('data:')) {
      newPicture = await saveImageDataUrl(body.profilePicture, 'avatars');
      updates.profile_picture = newPicture;
    } else if (body.removeProfilePicture === true) {
      updates.profile_picture = null;
    }

    // A verified profession belongs to one profession. If the member changes
    // their declared profession, the previous verification is removed and an
    // administrator must verify the new one before it counts for job access.
    if (
      updates.eyeconnect_profession !== undefined &&
      req.user.verifiedProfession &&
      updates.eyeconnect_profession !== req.user.verifiedProfession
    ) {
      updates.verified_profession = null;
      updates.verified_profession_at = null;
      updates.verified_profession_by = null;
    }

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ error: 'Please correct the highlighted fields.', fields: errors });
    }
    if (Object.keys(updates).length === 0) {
      return res.json({ ok: true, user: req.user });
    }

    updates.updated_at = new Date().toISOString();
    const columns = Object.keys(updates);
    const assignments = columns.map((column) => `${column} = ?`).join(', ');
    const values = columns.map((column) => updates[column]);
    values.push(req.user.id);
    await db.prepare(`UPDATE users SET ${assignments} WHERE id = ?`).run(...values);

    if (updates.role && !isJobEligibleRole(updates.role)) {
      await db.prepare(
        `UPDATE job_permissions SET status = 'suspended', reviewed_at = ?
         WHERE user_id = ? AND status IN ('approved','pending')`
      ).run(new Date().toISOString(), req.user.id);
    }

    if (req.user.profilePicture && newPicture) removeUpload(req.user.profilePicture);
    if (req.user.profilePicture && body.removeProfilePicture === true) {
      removeUpload(req.user.profilePicture);
    }

    const updated = await getProfileRow(req.user.id);
    return res.json({ ok: true, user: publicUser(updated) });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/profile/password', requireAuth, async (req, res, next) => {
  try {
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const confirmPassword =
      typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';

    if (!currentPassword) {
      return res.status(400).json({ error: 'Enter your current password.' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'Your new password must be at least 8 characters.' });
    }
    if (Buffer.byteLength(newPassword, 'utf8') > 72) {
      return res.status(400).json({ error: 'Your new password is too long (maximum 72 bytes).' });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'The new passwords do not match.' });
    }

    const row = await db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    const matches = await bcrypt.compare(currentPassword, row.password_hash);
    if (!matches) {
      return res.status(401).json({ error: 'Your current password is incorrect.' });
    }

    const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hash,
      new Date().toISOString(),
      req.user.id
    );
    await db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(
      req.user.id,
      req.sessionId
    );
    realtime.closeUser(req.user.id, req.sessionId);
    return res.json({ ok: true, message: 'Your password has been updated.' });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/profile/privacy', requireAuth, async (req, res) => {
  const isPrivate = Boolean(req.body?.isPrivate);
  await db.prepare('UPDATE users SET is_private = ?, updated_at = ? WHERE id = ?').run(
    isPrivate ? 1 : 0,
    new Date().toISOString(),
    req.user.id
  );
  return res.json({ ok: true, isPrivate });
});

app.post('/api/profile/logout-all', requireAuth, async (req, res, next) => {
  try {
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
    realtime.closeUser(req.user.id);
    clearSessionCookie(res);
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/users/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(404).json({ error: 'Profile not found.' });
  const row = await getProfileRow(id);
  if (!row || (row.is_blocked && id !== req.user.id && !req.user.isAdmin)) {
    return res.status(404).json({ error: 'Profile not found.' });
  }
  return res.json({
    user: await publicProfile(row, req.user),
    relation: await relationStatus(req.user.id, id),
    isSelf: id === req.user.id
  });
});

// ---------------------------------------------------------------------------
// Community feed API
// ---------------------------------------------------------------------------

app.get('/api/posts', requireAuth, async (req, res) => {
  const limit = positiveInt(req.query.limit, 20, 50);
  const before = Number.parseInt(req.query.before, 10);
  const author = Number.parseInt(req.query.author, 10);
  const search = optionalText(req.query.search, 120);

  const params = [req.user.id, req.user.id, req.user.isAdmin ? 1 : 0, req.user.id, req.user.id];
  let sql = postSelect(req.user.id);
  if (Number.isFinite(author)) {
    sql += ' AND p.user_id = ?';
    params.push(author);
  }
  if (search) {
    sql += ' AND (LOWER(p.content) LIKE LOWER(?) OR LOWER(u.name) LIKE LOWER(?))';
    params.push(`%${search}%`, `%${search}%`);
  }
  if (Number.isFinite(before)) {
    sql += ' AND p.id < ?';
    params.push(before);
  }
  sql += ' ORDER BY p.id DESC LIMIT ?';
  params.push(limit);

  const rows = await db.prepare(sql).all(...params);
  return res.json({
    posts: rows.map((row) => publicPost(row, req.user)),
    nextBefore: rows.length === limit ? rows[rows.length - 1].id : null
  });
});

app.get('/api/posts/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(404).json({ error: 'Post not found.' });
  const row = await db.prepare(`${postSelect(req.user.id)} AND p.id = ?`).get(req.user.id, req.user.id, req.user.isAdmin ? 1 : 0, req.user.id, req.user.id, id);
  if (!row) return res.status(404).json({ error: 'Post not found.' });
  return res.json({ post: publicPost(row, req.user) });
});

app.post('/api/posts', postLimiter, requireAuth, async (req, res, next) => {
  try {
    if (exceedsLength(req.body?.content, 3000)) {
      return res.status(400).json({
        error: 'Your post is too long. Keep it under 3,000 characters.',
        fields: { content: 'Keep your post under 3,000 characters.' }
      });
    }
    const content = safeText(req.body?.content, 3000);
    const imageInput = req.body?.image;
    if (!content && !imageInput) {
      return res.status(400).json({ error: 'Write something or add an image before posting.' });
    }

    const imagePath = imageInput ? await saveImageDataUrl(imageInput, 'posts') : null;
    const result = await db
      .prepare('INSERT INTO posts (user_id, content, image_path) VALUES (?, ?, ?)')
      .run(req.user.id, content, imagePath);
    await logActivity(req.user.id, 'post.created', 'post', result.lastInsertRowid);
    const row = await db
      .prepare(`${postSelect(req.user.id)} AND p.id = ?`)
      .get(req.user.id, req.user.id, req.user.isAdmin ? 1 : 0, req.user.id, req.user.id, result.lastInsertRowid);
    return res.status(201).json({ ok: true, post: publicPost(row, req.user) });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/posts/:id', requireAuth, async (req, res, next) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    const post = await db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    if (post.user_id !== req.user.id) {
      return res.status(403).json({ error: 'You can only edit your own posts.' });
    }

    const content =
      req.body?.content !== undefined ? safeText(req.body.content, 3000) : post.content;
    if (req.body?.content !== undefined && exceedsLength(req.body.content, 3000)) {
      return res.status(400).json({
        error: 'Your post is too long. Keep it under 3,000 characters.',
        fields: { content: 'Keep your post under 3,000 characters.' }
      });
    }
    let imagePath = post.image_path;
    if (typeof req.body?.image === 'string' && req.body.image.startsWith('data:')) {
      imagePath = await saveImageDataUrl(req.body.image, 'posts');
    } else if (req.body?.removeImage === true) {
      imagePath = null;
    }
    if (!content && !imagePath) {
      return res.status(400).json({ error: 'A post needs text or an image.' });
    }

    await db.prepare('UPDATE posts SET content = ?, image_path = ?, updated_at = ? WHERE id = ?').run(
      content,
      imagePath,
      new Date().toISOString(),
      id
    );
    if (post.image_path && post.image_path !== imagePath) removeUpload(post.image_path);

    const row = await db.prepare(`${postSelect(req.user.id)} AND p.id = ?`).get(req.user.id, req.user.id, req.user.isAdmin ? 1 : 0, req.user.id, req.user.id, id);
    return res.json({ ok: true, post: publicPost(row, req.user) });
  } catch (error) {
    return next(error);
  }
});

app.delete('/api/posts/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = await db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  if (post.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'You can only delete your own posts.' });
  }
  await db.prepare('DELETE FROM posts WHERE id = ?').run(id);
  if (post.image_path) removeUpload(post.image_path);
  if (req.user.isAdmin && post.user_id !== req.user.id) {
    logAdminActionSafe(req, 'post.delete', 'post', id, 'Removed a community post');
    createNotificationSafe(post.user_id, {
      actorId: req.user.id,
      type: 'moderation',
      title: 'Your post was removed',
      body: 'A community administrator removed one of your posts for breaking the community guidelines.',
      link: '/home'
    });
  }
  return res.json({ ok: true });
});

app.post('/api/posts/:id/like', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = await db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const existing = await db
    .prepare('SELECT id FROM post_likes WHERE post_id = ? AND user_id = ?')
    .get(id, req.user.id);
  let liked;
  if (existing) {
    await db.prepare('DELETE FROM post_likes WHERE id = ?').run(existing.id);
    liked = false;
    await logActivity(req.user.id, 'post.unliked', 'post', id);
  } else {
    await db.prepare('INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)').run(id, req.user.id);
    liked = true;
    await logActivity(req.user.id, 'post.liked', 'post', id);
    createNotificationSafe(post.user_id, {
      actorId: req.user.id,
      type: 'like',
      title: `${req.user.name} liked your post`,
      body: 'Your contribution is getting attention in the community.',
      link: '/home'
    });
  }
  const likeCount = (await db
    .prepare('SELECT COUNT(*) AS count FROM post_likes WHERE post_id = ?')
    .get(id)).count;
  return res.json({ ok: true, liked, likeCount });
});

app.get('/api/posts/:id/comments', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = await db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  const rows = await db
    .prepare(
      `SELECT c.*, u.name AS author_name, u.role AS author_role,
              u.profile_picture AS author_picture
       FROM post_comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.post_id = ? AND u.is_blocked = 0
       ORDER BY c.id ASC`
    )
    .all(id);
  return res.json({
    comments: rows.map((row) => publicComment(row, req.user, post.user_id)),
    postOwnerId: post.user_id
  });
});

app.post('/api/posts/:id/comments', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = await db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  if (exceedsLength(req.body?.content, 1000)) {
    return res.status(400).json({
      error: 'Your comment is too long. Keep it under 1,000 characters.',
      fields: { content: 'Keep your comment under 1,000 characters.' }
    });
  }
  const content = safeText(req.body?.content, 1000);
  if (!content) return res.status(400).json({ error: 'Write a comment before sending it.' });

  const parentId = Number.parseInt(req.body?.parentId, 10);
  let parent = null;
  if (Number.isFinite(parentId)) {
    parent = await db
      .prepare('SELECT id, user_id FROM post_comments WHERE id = ? AND post_id = ?')
      .get(parentId, id);
    if (!parent) return res.status(400).json({ error: 'The comment you replied to no longer exists.' });
  }

  const result = await db
    .prepare('INSERT INTO post_comments (post_id, user_id, parent_id, content) VALUES (?, ?, ?, ?)')
    .run(id, req.user.id, parent ? parent.id : null, content);
  await logActivity(req.user.id, 'comment.created', 'comment', result.lastInsertRowid, {
    postId: id
  });

  const row = await db
    .prepare(
      `SELECT c.*, u.name AS author_name, u.role AS author_role,
              u.profile_picture AS author_picture
       FROM post_comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?`
    )
    .get(result.lastInsertRowid);

  createNotificationSafe(post.user_id, {
    actorId: req.user.id,
    type: parent ? 'reply' : 'comment',
    title: parent ? `${req.user.name} replied to a comment` : `${req.user.name} commented on your post`,
    body: content.slice(0, 140),
    link: '/home#post-' + id
  });
  if (parent && parent.user_id !== post.user_id) {
    createNotificationSafe(parent.user_id, {
      actorId: req.user.id,
      type: 'reply',
      title: `${req.user.name} replied to your comment`,
      body: content.slice(0, 140),
      link: '/home#post-' + id
    });
  }

  return res.status(201).json({
    ok: true,
    comment: publicComment(row, req.user, post.user_id)
  });
});

app.delete('/api/comments/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const row = await db
    .prepare(
      `SELECT c.*, p.user_id AS post_owner_id FROM post_comments c
       JOIN posts p ON p.id = c.post_id WHERE c.id = ?`
    )
    .get(id);
  if (!row) return res.status(404).json({ error: 'Comment not found.' });
  if (row.user_id !== req.user.id && row.post_owner_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'You cannot delete this comment.' });
  }
  await db.prepare('DELETE FROM post_comments WHERE id = ?').run(id);
  await logActivity(req.user.id, 'comment.deleted', 'comment', id, { postId: row.post_id });
  if (req.user.isAdmin && row.user_id !== req.user.id) {
    logAdminActionSafe(req, 'comment.delete', 'comment', id, 'Removed a community comment');
  }
  return res.json({ ok: true });
});

app.post('/api/posts/:id/share', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = await db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  await db.prepare('INSERT INTO post_shares (post_id, user_id) VALUES (?, ?)').run(id, req.user.id);
  createNotificationSafe(post.user_id, {
    actorId: req.user.id,
    type: 'share',
    title: `${req.user.name} shared your post`,
    body: 'Your post is reaching more people in the community.',
    link: '/home#post-' + id
  });
  const shareCount = (await db
    .prepare('SELECT COUNT(*) AS count FROM post_shares WHERE post_id = ?')
    .get(id)).count;
  return res.json({ ok: true, shareCount, url: `/home#post-${id}` });
});

// ---------------------------------------------------------------------------
// Activity API
// ---------------------------------------------------------------------------

// Both activity queries share this projection. The correlated sub-selects keep
// the query portable across SQLite and PostgreSQL. A deleted target still shows
// its own event, with targetExists = false and a neutral preview.
function activitySelect() {
  return `SELECT a.*,
      (SELECT p.content FROM posts p
        WHERE p.id = a.target_id AND a.target_type = 'post') AS post_content,
      (SELECT c.content FROM post_comments c
        WHERE c.id = a.target_id AND a.target_type = 'comment') AS comment_content,
      CASE
        WHEN a.target_type = 'post' THEN
          CASE WHEN EXISTS(SELECT 1 FROM posts p WHERE p.id = a.target_id) THEN 1 ELSE 0 END
        WHEN a.target_type = 'comment' THEN
          CASE WHEN EXISTS(SELECT 1 FROM post_comments c WHERE c.id = a.target_id) THEN 1 ELSE 0 END
        ELSE 0
      END AS target_exists
    FROM activity_events a`;
}

function publicActivity(row) {
  const exists = Number(row.target_exists || 0) === 1;
  const preview = row.post_content || row.comment_content || '';
  return {
    id: row.id,
    userId: row.user_id,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id === null || row.target_id === undefined ? null : Number(row.target_id),
    details: row.details || '',
    createdAt: row.created_at,
    targetExists: exists,
    targetPreview: exists ? safeText(preview, 160) : 'This item was removed.'
  };
}

app.get('/api/activity', requireAuth, async (req, res) => {
  const limit = positiveInt(req.query.limit, 20, 50);
  const before = Number.parseInt(req.query.before, 10);
  const action = optionalText(req.query.action, 40);
  const targetType = optionalText(req.query.targetType, 20);
  if (action && !ACTIVITY_ACTIONS.has(action)) {
    return res.status(400).json({ error: 'Unknown activity action.' });
  }
  if (targetType && !ACTIVITY_TARGET_TYPES.has(targetType)) {
    return res.status(400).json({ error: 'Unknown activity target type.' });
  }

  // The user id always comes from the session, never from the query string, so
  // one member cannot read another member's activity here.
  const params = [req.user.id];
  let sql = activitySelect();
  sql += ' WHERE a.user_id = ?';
  if (action) {
    sql += ' AND a.action = ?';
    params.push(action);
  }
  if (targetType) {
    sql += ' AND a.target_type = ?';
    params.push(targetType);
  }
  if (Number.isFinite(before) && before > 0) {
    sql += ' AND a.id < ?';
    params.push(before);
  }
  sql += ' ORDER BY a.id DESC LIMIT ?';
  params.push(limit);

  const rows = await db.prepare(sql).all(...params);
  return res.json({
    events: rows.map(publicActivity),
    nextBefore: rows.length === limit ? rows[rows.length - 1].id : null
  });
});

// ---------------------------------------------------------------------------
// Network and connections API
// ---------------------------------------------------------------------------

app.get('/api/network', requireAuth, async (req, res) => {
  const search = optionalText(req.query.search, 120);
  const role = optionalText(req.query.role, 40);
  const params = { viewer: req.user.id, isAdmin: req.user.isAdmin ? 1 : 0 };
  const visibilitySql =
    "(COALESCE(u.is_private, 0) = 0 OR u.id = @viewer OR @isAdmin = 1 OR EXISTS (" +
    "SELECT 1 FROM connections c WHERE c.status = 'accepted' AND (" +
    "(c.requester_id = u.id AND c.receiver_id = @viewer) OR " +
    "(c.receiver_id = u.id AND c.requester_id = @viewer))))";
  let sql = `SELECT u.*,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id) AS post_count,
      (SELECT COUNT(*) FROM connections c
        WHERE c.status = 'accepted' AND (c.requester_id = u.id OR c.receiver_id = u.id)) AS connection_count,
      (SELECT c.status FROM connections c
        WHERE (c.requester_id = @viewer AND c.receiver_id = u.id)
           OR (c.requester_id = u.id AND c.receiver_id = @viewer)
        LIMIT 1) AS conn_status,
      (SELECT c.requester_id FROM connections c
        WHERE (c.requester_id = @viewer AND c.receiver_id = u.id)
           OR (c.requester_id = u.id AND c.receiver_id = @viewer)
        LIMIT 1) AS conn_requester
    FROM users u
    WHERE u.id != @viewer AND u.is_blocked = 0`;
  if (role && ALLOWED_ROLES.has(role)) {
    sql += ' AND u.role = @role';
    params.role = role;
  }
  if (search) {
    sql += ` AND (LOWER(u.name) LIKE LOWER(@query) OR LOWER(u.role) LIKE LOWER(@query)
              OR (${visibilitySql} AND (LOWER(u.bio) LIKE LOWER(@query)
              OR LOWER(u.skills) LIKE LOWER(@query) OR LOWER(u.location) LIKE LOWER(@query)
              OR LOWER(u.organization_name) LIKE LOWER(@query))))`;
    params.query = `%${search}%`;
  }
  sql += ' ORDER BY u.is_admin ASC, u.created_at DESC LIMIT 200';

  const rows = await db.prepare(sql).all(params);
  const people = await Promise.all(
    rows.map(async (row) => {
      let connectionStatus = 'none';
      if (row.conn_status === 'accepted') connectionStatus = 'connected';
      else if (row.conn_status === 'pending') {
        connectionStatus = row.conn_requester === req.user.id ? 'pending_out' : 'pending_in';
      }
      const profile = await publicProfile(row, req.user);
      return { ...profile, connectionStatus };
    })
  );

  const accepted = (await db
    .prepare(
      `SELECT COUNT(*) AS count FROM connections
       WHERE status = 'accepted' AND (requester_id = ? OR receiver_id = ?)`
    )
    .get(req.user.id, req.user.id)).count;
  const incoming = (await db
    .prepare(`SELECT COUNT(*) AS count FROM connections WHERE receiver_id = ? AND status = 'pending'`)
    .get(req.user.id)).count;
  const outgoing = (await db
    .prepare(`SELECT COUNT(*) AS count FROM connections WHERE requester_id = ? AND status = 'pending'`)
    .get(req.user.id)).count;

  return res.json({
    people,
    counts: { connections: accepted, incoming, outgoing }
  });
});

app.post('/api/connections/:userId/request', requireAuth, async (req, res) => {
  const targetId = Number.parseInt(req.params.userId, 10);
  if (!Number.isFinite(targetId) || targetId === req.user.id) {
    return res.status(400).json({ error: 'Choose a valid community member.' });
  }
  const target = await db
    .prepare('SELECT id, name, is_blocked FROM users WHERE id = ?')
    .get(targetId);
  if (!target || target.is_blocked) return res.status(404).json({ error: 'Member not found.' });

  const requestNotice = {
    actorId: req.user.id,
    type: 'connection_request',
    title: `${req.user.name} wants to connect`,
    body: 'Review the request in My Network.',
    link: '/network'
  };
  const acceptedNotice = {
    actorId: req.user.id,
    type: 'connection_accepted',
    title: `${req.user.name} accepted your connection request`,
    body: 'You are now connected on Optical Community.',
    link: '/network'
  };

  const runRequest = async (tx) => {
    if (db.dialect === 'postgres') {
      // Lock both accounts in a stable order so opposite-direction requests
      // cannot pass each other and create two rows for the same pair.
      const lockIds = [req.user.id, targetId].sort((a, b) => a - b);
      for (const lockId of lockIds) {
        await tx.prepare('SELECT id FROM users WHERE id = ? FOR UPDATE').get(lockId);
      }
    }

    const sameDirection = await tx
      .prepare('SELECT * FROM connections WHERE requester_id = ? AND receiver_id = ?')
      .get(req.user.id, targetId);
    const reverseDirection = await tx
      .prepare('SELECT * FROM connections WHERE requester_id = ? AND receiver_id = ?')
      .get(targetId, req.user.id);

    if (sameDirection?.status === 'accepted' || reverseDirection?.status === 'accepted') {
      return { statusCode: 200, body: { ok: true, status: 'connected' }, notify: null };
    }

    // A request made in the opposite direction of an existing pending request
    // completes the connection instead of creating a second request.
    if (reverseDirection?.status === 'pending') {
      await tx.prepare('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?').run(
        'accepted',
        new Date().toISOString(),
        reverseDirection.id
      );
      return { statusCode: 200, body: { ok: true, status: 'connected' }, notify: acceptedNotice };
    }

    if (sameDirection?.status === 'pending') {
      return { statusCode: 200, body: { ok: true, status: 'pending_out' }, notify: null };
    }

    if (sameDirection?.status === 'declined') {
      await tx.prepare('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?').run(
        'pending',
        new Date().toISOString(),
        sameDirection.id
      );
      return { statusCode: 200, body: { ok: true, status: 'pending_out' }, notify: requestNotice };
    }

    if (reverseDirection?.status === 'declined') {
      // Do not swap the declined row if another record already represents this
      // pair. Let that record determine the request state instead.
      if (sameDirection) {
        if (sameDirection.status === 'accepted') {
          return { statusCode: 200, body: { ok: true, status: 'connected' }, notify: null };
        }
        if (sameDirection.status === 'pending') {
          return { statusCode: 200, body: { ok: true, status: 'pending_out' }, notify: null };
        }
        if (sameDirection.status === 'declined') {
          await tx.prepare('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?').run(
            'pending',
            new Date().toISOString(),
            sameDirection.id
          );
          return { statusCode: 200, body: { ok: true, status: 'pending_out' }, notify: requestNotice };
        }
      }

      await tx.prepare(
        'UPDATE connections SET requester_id = ?, receiver_id = ?, status = ?, updated_at = ? WHERE id = ?'
      ).run(
        req.user.id,
        targetId,
        'pending',
        new Date().toISOString(),
        reverseDirection.id
      );
      return { statusCode: 200, body: { ok: true, status: 'pending_out' }, notify: requestNotice };
    }

    await tx.prepare(
      `INSERT INTO connections (requester_id, receiver_id, status) VALUES (?, ?, 'pending')`
    ).run(req.user.id, targetId);
    return { statusCode: 201, body: { ok: true, status: 'pending_out' }, notify: requestNotice };
  };

  let outcome = null;
  for (let attempt = 0; attempt < 3 && !outcome; attempt += 1) {
    try {
      outcome = await db.transaction(runRequest);
    } catch (error) {
      if (!db.isUniqueViolation(error)) throw error;
    }
  }
  if (!outcome) {
    // A uniqueness conflict means another request inserted the same-direction
    // row first. Return the resulting state instead of a server error.
    const sameDirection = await db
      .prepare('SELECT * FROM connections WHERE requester_id = ? AND receiver_id = ?')
      .get(req.user.id, targetId);
    const reverseDirection = await db
      .prepare('SELECT * FROM connections WHERE requester_id = ? AND receiver_id = ?')
      .get(targetId, req.user.id);
    if (sameDirection?.status === 'accepted' || reverseDirection?.status === 'accepted') {
      return res.json({ ok: true, status: 'connected' });
    }
    if (sameDirection?.status === 'pending') {
      return res.json({ ok: true, status: 'pending_out' });
    }
    return res.status(409).json({ error: 'Connection request could not be completed. Please try again.' });
  }

  if (outcome.notify) {
    createNotificationSafe(targetId, outcome.notify);
  }
  return res.status(outcome.statusCode).json(outcome.body);
});

app.post('/api/connections/:userId/respond', requireAuth, async (req, res) => {
  const targetId = Number.parseInt(req.params.userId, 10);
  const action = req.body?.action === 'accept' ? 'accept' : req.body?.action === 'decline' ? 'decline' : '';
  if (!Number.isFinite(targetId) || !action) {
    return res.status(400).json({ error: 'Choose whether to accept or decline the request.' });
  }
  const request = await db
    .prepare(
      `SELECT * FROM connections
       WHERE requester_id = ? AND receiver_id = ? AND status = 'pending'`
    )
    .get(targetId, req.user.id);
  if (!request) return res.status(404).json({ error: 'Connection request not found.' });

  await db.prepare('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?').run(
    action === 'accept' ? 'accepted' : 'declined',
    new Date().toISOString(),
    request.id
  );

  if (action === 'accept') {
    createNotificationSafe(targetId, {
      actorId: req.user.id,
      type: 'connection_accepted',
      title: `${req.user.name} accepted your connection request`,
      body: 'You are now connected on Optical Community.',
      link: '/network'
    });
  }
  return res.json({ ok: true, status: action === 'accept' ? 'connected' : 'declined' });
});

app.delete('/api/connections/:userId', requireAuth, async (req, res) => {
  const targetId = Number.parseInt(req.params.userId, 10);
  await db
    .prepare(
      `DELETE FROM connections
       WHERE (requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?)`
    )
    .run(req.user.id, targetId, targetId, req.user.id);
  return res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Jobs API
// ---------------------------------------------------------------------------

function jobSelect() {
  return `SELECT j.*, u.name AS owner_name, u.role AS owner_role,
      u.profile_picture AS owner_profile_picture,
      u.organization_name AS owner_organization_name, u.is_admin AS owner_is_admin,
      u.is_blocked AS owner_is_blocked,
      (SELECT status FROM job_permissions jp WHERE jp.user_id = j.user_id) AS owner_permission_status
    FROM jobs j JOIN users u ON u.id = j.user_id`;
}

function isJobOwnerPublic(row) {
  if (!row || Boolean(row.owner_is_blocked)) return false;
  if (Boolean(row.owner_is_admin)) return true;
  if (!isJobEligibleRole(row.owner_role)) return false;
  return !HIDDEN_JOB_PERMISSION_STATUSES.includes(row.owner_permission_status || '');
}

app.get('/api/jobs', requireAuth, async (req, res) => {
  const search = optionalText(req.query.search, 120);
  const category = optionalText(req.query.category, 60);
  const type = optionalText(req.query.type, 30);
  const location = optionalText(req.query.location, 120);
  const author = Number.parseInt(req.query.author, 10);
  const params = {};
  let sql = `${jobSelect()}
    WHERE j.status = 'active'
      AND (j.deadline IS NULL OR j.deadline = '' OR j.deadline >= @today)
      AND u.is_blocked = 0
      AND (u.is_admin = 1 OR u.role IN (${Array.from(JOB_ELIGIBLE_ROLES).map((role) => `'${role}'`).join(', ')}))
      AND (u.is_admin = 1 OR NOT EXISTS (
        SELECT 1 FROM job_permissions jp
        WHERE jp.user_id = j.user_id
          AND jp.status IN (${HIDDEN_JOB_PERMISSION_STATUSES.map((status) => `'${status}'`).join(', ')})
      ))`;
  params.today = todayIso();
  if (Number.isFinite(author)) {
    sql += ' AND j.user_id = @author';
    params.author = author;
  }
  if (search) {
    sql += ` AND (LOWER(j.title) LIKE LOWER(@query) OR LOWER(j.company_name) LIKE LOWER(@query)
              OR LOWER(j.description) LIKE LOWER(@query) OR LOWER(j.skills) LIKE LOWER(@query)
              OR LOWER(j.location) LIKE LOWER(@query))`;
    params.query = `%${search}%`;
  }
  if (category && JOB_CATEGORIES.includes(category)) {
    sql += ' AND j.category = @category';
    params.category = category;
  }
  if (type && JOB_TYPES.includes(type)) {
    sql += ' AND j.employment_type = @type';
    params.type = type;
  }
  if (location) {
    sql += ' AND LOWER(j.location) LIKE LOWER(@location)';
    params.location = `%${location}%`;
  }
  sql += ' ORDER BY j.created_at DESC, j.id DESC LIMIT 100';
  const rows = await db.prepare(sql).all(params);
  return res.json({
    jobs: rows.map((row) => publicJob(row, req.user)),
    categories: JOB_CATEGORIES,
    types: JOB_TYPES
  });
});

app.get('/api/jobs/my', requireAuth, async (req, res) => {
  const rows = await db
    .prepare(`${jobSelect()} WHERE j.user_id = ? ORDER BY j.id DESC LIMIT 100`)
    .all(req.user.id);
  const jobs = [];
  for (const row of rows) {
    const job = publicJob(row, req.user);
    const countRow = await db
      .prepare('SELECT COUNT(*) AS count FROM job_applications WHERE job_id = ?')
      .get(row.id);
    job.applicationCount = countRow ? countRow.count : 0;
    const statusRows = await db
      .prepare('SELECT status, COUNT(*) AS count FROM job_applications WHERE job_id = ? GROUP BY status')
      .all(row.id);
    job.applicationStatusCounts = {
      received: 0,
      shortlisted: 0,
      accepted: 0,
      notSelected: 0,
      total: job.applicationCount
    };
    for (const item of statusRows) {
      if (item.status === 'submitted') job.applicationStatusCounts.received += item.count;
      else if (item.status === 'shortlisted') job.applicationStatusCounts.shortlisted += item.count;
      else if (item.status === 'accepted') job.applicationStatusCounts.accepted += item.count;
      else if (item.status === 'rejected') job.applicationStatusCounts.notSelected += item.count;
    }
    jobs.push(job);
  }
  const access = await jobPostingAccess(req.user);
  return res.json({
    jobs,
    permission: await permissionPayload(req.user.id),
    access,
    eligible: isJobEligibleRole(req.user.role)
  });
});

app.get('/api/jobs/permission/me', requireAuth, async (req, res) => {
  const access = await jobPostingAccess(req.user);
  return res.json({
    permission: await permissionPayload(req.user.id),
    eligible: isJobEligibleRole(req.user.role),
    isAdmin: req.user.isAdmin,
    access
  });
});

app.post('/api/jobs/permission/request', requireAuth, async (req, res) => {
  if (req.user.isAdmin) {
    return res.json({ ok: true, permission: await permissionPayload(req.user.id), status: 'approved' });
  }
  if (!isJobEligibleRole(req.user.role)) {
    return res.status(403).json({
      error: 'Job publishing is limited to Optical Companies, Trainers, Recruiters and Optical Shop Owners.'
    });
  }
  const existing = await getJobPermission(req.user.id);
  if (existing && existing.status === 'approved') {
    return res.json({ ok: true, permission: await permissionPayload(req.user.id), status: 'approved' });
  }
  const note = optionalText(req.body?.note, 500);
  const now = new Date().toISOString();
  if (existing) {
    await db.prepare(
      `UPDATE job_permissions SET status = 'pending', note = ?, requested_at = ? WHERE user_id = ?`
    ).run(note || existing.note, now, req.user.id);
  } else {
    await db.prepare(
      `INSERT INTO job_permissions (user_id, status, note) VALUES (?, 'pending', ?)`
    ).run(req.user.id, note);
  }

  await notifyAdmins({
    actorId: req.user.id,
    type: 'job_access',
    title: 'New job publishing request',
    body: `${req.user.name} requested permission to publish jobs.`,
    link: '/admin?tab=access'
  });
  return res.status(201).json({ ok: true, permission: await permissionPayload(req.user.id), status: 'pending' });
});

app.get('/api/jobs/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const row = await db.prepare(`${jobSelect()} WHERE j.id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'Job not found.' });
  const isOwner = row.user_id === req.user.id;
  if (
    (row.status === 'removed' || row.status === 'pending' || !isJobOwnerPublic(row)) &&
    !isOwner &&
    !req.user.isAdmin
  ) {
    return res.status(404).json({ error: 'Job not found.' });
  }
  const job = publicJob(row, req.user);
  job.hasApplied = Boolean(
    await db.prepare('SELECT 1 FROM job_applications WHERE job_id = ? AND user_id = ?').get(id, req.user.id)
  );
  if (isOwner || req.user.isAdmin) {
    job.applicationCount = (await db
      .prepare('SELECT COUNT(*) AS count FROM job_applications WHERE job_id = ?')
      .get(id)).count;
    const statusRows = await db
      .prepare('SELECT status, COUNT(*) AS count FROM job_applications WHERE job_id = ? GROUP BY status')
      .all(id);
    job.applicationStatusCounts = {
      received: 0,
      shortlisted: 0,
      accepted: 0,
      notSelected: 0,
      total: job.applicationCount
    };
    for (const item of statusRows) {
      if (item.status === 'submitted') job.applicationStatusCounts.received += item.count;
      else if (item.status === 'shortlisted') job.applicationStatusCounts.shortlisted += item.count;
      else if (item.status === 'accepted') job.applicationStatusCounts.accepted += item.count;
      else if (item.status === 'rejected') job.applicationStatusCounts.notSelected += item.count;
    }
  }
  // Questions are part of the application form, so every viewer who can see
  // the role may see what the employer will ask.
  job.questions = await jobQuestions(id);
  return res.json({ job });
});

// Validate the recruiter-defined questions. `undefined` means "keep the
// current questions"; an array replaces them. Every value is checked here so a
// client cannot inject an unknown field type, a broken choice list or too many
// questions.
function validateJobQuestions(input) {
  if (!Array.isArray(input)) {
    return { error: 'Application questions must be a list.' };
  }
  if (input.length > MAX_JOB_QUESTIONS) {
    return { error: `Add no more than ${MAX_JOB_QUESTIONS} application questions.` };
  }
  const questions = [];
  for (let index = 0; index < input.length; index += 1) {
    const item = input[index] || {};
    const label = safeText(item.label, MAX_QUESTION_LABEL + 1);
    const fieldType = typeof item.fieldType === 'string' ? item.fieldType.trim() : '';
    if (label.length < 3 || label.length > MAX_QUESTION_LABEL) {
      return { error: `Question ${index + 1}: enter a label of 3 to ${MAX_QUESTION_LABEL} characters.` };
    }
    if (!JOB_QUESTION_TYPES.includes(fieldType)) {
      return { error: `Question ${index + 1}: choose a valid field type.` };
    }

    let options = [];
    if (fieldType === 'select' || fieldType === 'dropdown') {
      const raw = Array.isArray(item.options)
        ? item.options
        : typeof item.options === 'string'
          ? item.options.split(/\r?\n|,/)
          : [];
      for (const option of raw) {
        const text = safeText(option, MAX_OPTION_LENGTH + 1);
        if (!text) continue;
        if (text.length > MAX_OPTION_LENGTH) {
          return { error: `Question ${index + 1}: keep each option under ${MAX_OPTION_LENGTH} characters.` };
        }
        if (!options.includes(text)) options.push(text);
      }
      if (options.length < 2) {
        return { error: `Question ${index + 1}: add at least two answer options.` };
      }
      if (options.length > MAX_QUESTION_OPTIONS) {
        return { error: `Question ${index + 1}: add no more than ${MAX_QUESTION_OPTIONS} options.` };
      }
    }

    const id = Number.parseInt(item.id, 10);
    questions.push({
      id: Number.isFinite(id) && id > 0 ? id : null,
      label,
      fieldType,
      options,
      required: Boolean(item.required)
    });
  }
  return { questions };
}

function publicQuestion(row) {
  return {
    id: row.id,
    label: row.label,
    fieldType: row.field_type,
    options: parseJsonArray(row.options),
    isRequired: Boolean(row.is_required),
    position: row.position
  };
}

async function jobQuestions(jobId) {
  const rows = await db
    .prepare('SELECT * FROM job_requirements WHERE job_id = ? ORDER BY position ASC, id ASC')
    .all(jobId);
  return rows.map(publicQuestion);
}

// Replace a job's form with the submitted list. A question that still belongs
// to this job keeps its id, so answers that point to it stay linked. Removed
// questions are deleted; submitted answers keep their copied label and type.
async function syncJobQuestions(jobId, questions) {
  const existing = await db.prepare('SELECT id FROM job_requirements WHERE job_id = ?').all(jobId);
  const existingIds = new Set(existing.map((row) => row.id));
  const kept = new Set();
  for (let index = 0; index < questions.length; index += 1) {
    const question = questions[index];
    const options = question.options.length ? toJsonArray(question.options) : null;
    if (question.id && existingIds.has(question.id)) {
      await db
        .prepare(
          `UPDATE job_requirements SET label = ?, field_type = ?, options = ?,
            is_required = ?, position = ? WHERE id = ? AND job_id = ?`
        )
        .run(
          question.label,
          question.fieldType,
          options,
          question.required ? 1 : 0,
          index,
          question.id,
          jobId
        );
      kept.add(question.id);
    } else {
      await db
        .prepare(
          `INSERT INTO job_requirements (job_id, label, field_type, options, is_required, position)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(jobId, question.label, question.fieldType, options, question.required ? 1 : 0, index);
    }
  }
  for (const row of existing) {
    if (!kept.has(row.id)) {
      await db.prepare('DELETE FROM job_requirements WHERE id = ? AND job_id = ?').run(row.id, jobId);
    }
  }
}

// Check applicant answers against the job's current questions. Unknown question
// ids (including questions that belong to another job) are rejected, required
// answers must be present and choice answers must match the recruiter options.
async function validateJobAnswers(jobId, input) {
  const rows = await db
    .prepare('SELECT * FROM job_requirements WHERE job_id = ? ORDER BY position ASC, id ASC')
    .all(jobId);
  const list = input === undefined || input === null ? [] : input;
  if (!Array.isArray(list)) {
    return { error: 'Answers must be a list.' };
  }
  const ids = new Set(rows.map((row) => row.id));
  const supplied = new Map();
  for (const item of list) {
    const requirementId = Number.parseInt(item && item.requirementId, 10);
    if (!Number.isFinite(requirementId) || !ids.has(requirementId)) {
      return { error: 'An answer does not belong to this job.' };
    }
    if (supplied.has(requirementId)) {
      return { error: 'A question was answered more than once.' };
    }
    supplied.set(requirementId, item.answer);
  }

  const answers = [];
  for (const row of rows) {
    const max = row.field_type === 'textarea' ? 5000 : 500;
    let answer = safeText(supplied.get(row.id), max);
    if (row.field_type === 'checkbox') {
      const normalized = answer.toLowerCase();
      if (normalized && normalized !== 'yes' && normalized !== 'no') {
        return { error: `Choose Yes or No for “${row.label}”.` };
      }
      answer = normalized === 'yes' ? 'Yes' : normalized === 'no' ? 'No' : '';
    }
    if ((row.field_type === 'select' || row.field_type === 'dropdown') && answer) {
      const options = parseJsonArray(row.options);
      if (!options.includes(answer)) {
        return { error: `Choose a valid option for “${row.label}”.` };
      }
    }
    if (row.is_required && !answer) {
      return { error: `Answer the required question “${row.label}”.` };
    }
    answers.push({ requirement: row, answer });
  }
  return { answers };
}

function validateJobFields(body, existing = null) {
  const source = body || {};
  const errors = {};
  const value = (key, current, max) =>
    source[key] !== undefined ? safeText(source[key], max) : current || '';

  const job = {
    title: value('title', existing?.title, 140),
    companyName: value('companyName', existing?.company_name, 140),
    description: value('description', existing?.description, 5000),
    category: value('category', existing?.category, 60),
    qualifications: value('qualifications', existing?.qualifications, 1200),
    skills: value('skills', existing?.skills, 600),
    experienceRequired: value('experienceRequired', existing?.experience_required, 200),
    location: value('location', existing?.location, 140),
    employmentType: value('employmentType', existing?.employment_type, 30),
    salary: value('salary', existing?.salary, 100),
    deadline: value('deadline', existing?.deadline, 10),
    applicationLink: value('applicationLink', existing?.application_link, 500),
    contactEmail: value('contactEmail', existing?.contact_email, 254),
    contactPhone: value('contactPhone', existing?.contact_phone, 20)
  };

  if (job.title.length < 3) errors.title = 'Enter a job title (3 to 140 characters).';
  if (job.companyName.length < 2) errors.companyName = 'Enter the organization name.';
  if (job.description.length < 20) {
    errors.description = 'Describe the role in at least 20 characters.';
  }
  if (!JOB_CATEGORIES.includes(job.category)) errors.category = 'Choose a job category.';
  if (job.location.length < 2) errors.location = 'Enter the job location.';
  if (!JOB_TYPES.includes(job.employmentType)) errors.employmentType = 'Choose an employment type.';
  if (job.deadline && (!DATE_RE.test(job.deadline) || Number.isNaN(Date.parse(job.deadline)))) {
    errors.deadline = 'Use a valid closing date.';
  } else if (job.deadline && job.deadline < todayIso()) {
    errors.deadline = 'The closing date cannot be in the past.';
  }
  if (job.applicationLink) {
    const normalized = normalizeHttpUrl(job.applicationLink);
    if (!normalized) errors.applicationLink = 'Enter a valid http:// or https:// application link.';
    else job.applicationLink = normalized;
  }
  if (job.contactEmail && !EMAIL_RE.test(job.contactEmail)) {
    errors.contactEmail = 'Enter a valid contact email address.';
  }
  if (
    job.contactPhone &&
    (!/^[+()\d\s.-]{7,20}$/.test(job.contactPhone) ||
      job.contactPhone.replace(/\D/g, '').length < 6)
  ) {
    errors.contactPhone = 'Enter a valid contact phone number.';
  }
  if (!job.applicationLink && !job.contactEmail && !job.contactPhone) {
    errors.applicationLink = 'Add an application link, contact email or contact phone.';
  }

  // An empty list means the role is open to every applicant. Old rows have a
  // NULL column and behave the same way.
  let eligibleCategories = existing
    ? normalizeEligibleCategories(existing.eligible_categories)
    : [];
  if (source.eligibleCategories !== undefined) {
    const raw = source.eligibleCategories;
    const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
    const cleaned = list.map((item) => (typeof item === 'string' ? item.trim() : ''));
    if (cleaned.some((item) => !ELIGIBILITY_VALUES.has(item))) {
      errors.eligibleCategories = 'Choose only valid applicant categories.';
    } else {
      eligibleCategories = normalizeEligibleCategories(cleaned);
    }
  }
  job.eligibleCategories = eligibleCategories;

  let questions = null;
  if (source.questions !== undefined) {
    const parsed = validateJobQuestions(source.questions);
    if (parsed.error) errors.questions = parsed.error;
    else questions = parsed.questions;
  }
  job.questions = questions;

  return { errors, job };
}

app.post('/api/jobs', jobLimiter, requireAuth, async (req, res, next) => {
  try {
    const access = await jobPostingAccess(req.user);
    if (!access.allowed) {
      if (access.reason === 'limit') {
        return res.status(403).json({
          error: `You have reached your active job posting limit (${access.limit}). Close an existing job or ask an administrator to raise the limit.`
        });
      }
      if (access.reason === 'role') {
        return res.status(403).json({
          error: 'Job publishing is limited to Optical Companies, Trainers, Recruiters and Optical Shop Owners.'
        });
      }
      if (access.reason === 'approval') {
        return res.status(403).json({
          error: 'Your organization must be approved by an administrator before publishing jobs.'
        });
      }
      return res.status(403).json({
        error: 'An administrator has suspended job publishing for your account. Contact the administrator to restore it.'
      });
    }

    const { errors, job } = validateJobFields(req.body, null);
    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ error: 'Please correct the highlighted job details.', fields: errors });
    }

    const result = await db
      .prepare(
        `INSERT INTO jobs (
          user_id, title, company_name, description, category, qualifications, skills,
          experience_required, location, employment_type, salary, deadline,
          application_link, contact_email, contact_phone, eligible_categories, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
      )
      .run(
        req.user.id,
        job.title,
        job.companyName,
        job.description,
        job.category,
        job.qualifications || null,
        job.skills || null,
        job.experienceRequired || null,
        job.location,
        job.employmentType,
        job.salary || null,
        job.deadline || null,
        job.applicationLink || null,
        job.contactEmail || null,
        job.contactPhone ? encryptValue(job.contactPhone) : null,
        job.eligibleCategories.length ? toJsonArray(job.eligibleCategories) : null
      );
    if (job.questions) await syncJobQuestions(result.lastInsertRowid, job.questions);
    const row = await db.prepare(`${jobSelect()} WHERE j.id = ?`).get(result.lastInsertRowid);
    const payload = publicJob(row, req.user);
    payload.questions = await jobQuestions(row.id);
    return res.status(201).json({ ok: true, job: payload });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/jobs/:id', requireAuth, async (req, res, next) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    const existing = await db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Job not found.' });
    if (existing.user_id !== req.user.id && !req.user.isAdmin) {
      return res.status(403).json({ error: 'You can only manage your own job posts.' });
    }

    const requestedStatus = optionalText(req.body?.status, 20);
    if (requestedStatus && !['active', 'closed', 'removed'].includes(requestedStatus)) {
      return res.status(400).json({ error: 'Choose a valid job status.' });
    }

    const wantsActivation = requestedStatus === 'active' && existing.status !== 'active';
    if (requestedStatus === 'active' && !req.user.isAdmin) {
      if (existing.status === 'removed') {
        return res.status(403).json({
          error: 'A job removed by an administrator cannot be restored by the publisher.'
        });
      }
      if (existing.status === 'pending') {
        return res.status(403).json({
          error: 'This job is awaiting administrator approval and cannot be activated by the publisher.'
        });
      }
    }
    if (wantsActivation && existing.user_id === req.user.id && !req.user.isAdmin) {
      const access = await jobPostingAccess(req.user);
      const activeExcludingThis = await activeJobCount(req.user.id) - (effectiveJobStatus(existing) === 'active' ? 1 : 0);
      if (!access.allowed && access.reason === 'approval') {
        return res.status(403).json({
          error: 'Your organization must be approved by an administrator before publishing jobs.'
        });
      }
      if (!access.allowed && access.reason !== 'limit') {
        return res.status(403).json({
          error: 'An administrator has suspended job publishing for your account. Contact the administrator to restore it.'
        });
      }
      if (access.limit !== null && activeExcludingThis >= access.limit) {
        return res.status(403).json({
          error: `You have reached your active job posting limit (${access.limit}).`
        });
      }
    }

    const existingForEdit = { ...existing, contact_phone: decryptValue(existing.contact_phone) };
    const { errors, job } = validateJobFields(req.body, existingForEdit);
    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ error: 'Please correct the highlighted job details.', fields: errors });
    }

    const status = requestedStatus || existing.status;
    await db.prepare(
      `UPDATE jobs SET title = ?, company_name = ?, description = ?, category = ?,
        qualifications = ?, skills = ?, experience_required = ?, location = ?,
        employment_type = ?, salary = ?, deadline = ?, application_link = ?,
        contact_email = ?, contact_phone = ?, eligible_categories = ?, status = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      job.title,
      job.companyName,
      job.description,
      job.category,
      job.qualifications || null,
      job.skills || null,
      job.experienceRequired || null,
      job.location,
      job.employmentType,
      job.salary || null,
      job.deadline || null,
      job.applicationLink || null,
      job.contactEmail || null,
      job.contactPhone ? encryptValue(job.contactPhone) : null,
      job.eligibleCategories.length ? toJsonArray(job.eligibleCategories) : null,
      status,
      new Date().toISOString(),
      id
    );

    if (req.user.isAdmin && existing.user_id !== req.user.id && status === 'removed') {
      logAdminActionSafe(req, 'job.remove', 'job', id, `Removed: ${existing.title}`);
      createNotificationSafe(existing.user_id, {
        actorId: req.user.id,
        type: 'job_removed',
        title: 'Your job post was removed',
        body: `“${existing.title}” was removed by a platform administrator.`,
        link: '/jobs'
      });
    }

    if (job.questions !== null) await syncJobQuestions(id, job.questions);

    const row = await db.prepare(`${jobSelect()} WHERE j.id = ?`).get(id);
    const payload = publicJob(row, req.user);
    payload.questions = await jobQuestions(id);
    return res.json({ ok: true, job: payload });
  } catch (error) {
    return next(error);
  }
});

app.delete('/api/jobs/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const existing = await db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Job not found.' });
  if (existing.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'You can only remove your own job posts.' });
  }
  await db.prepare('UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?').run(
    'removed',
    new Date().toISOString(),
    id
  );
  if (req.user.isAdmin && existing.user_id !== req.user.id) {
    logAdminActionSafe(req, 'job.remove', 'job', id, `Removed: ${existing.title}`);
    createNotificationSafe(existing.user_id, {
      actorId: req.user.id,
      type: 'job_removed',
      title: 'Your job post was removed',
      body: `“${existing.title}” was removed by a platform administrator.`,
      link: '/jobs'
    });
  }
  return res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Notifications API
// ---------------------------------------------------------------------------

app.get('/api/notifications', requireAuth, async (req, res, next) => {
  const rows = await db
    .prepare(
      `SELECT n.*, u.name AS actor_name, u.role AS actor_role,
              u.profile_picture AS actor_picture,
              (SELECT COUNT(*) FROM notifications un
                WHERE un.user_id = n.user_id AND COALESCE(un.is_read, 0) = 0) AS unread_count
       FROM notifications n
       LEFT JOIN users u ON u.id = n.actor_id
       WHERE n.user_id = ?
       ORDER BY n.id DESC LIMIT 100`
    )
    .all(req.user.id);
  try {
    const unreadCount = rows.length ? Math.max(0, Number(rows[0].unread_count) || 0) : 0;
    return res.json({ notifications: rows.map(publicNotification), unreadCount });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/notifications/unread-count', requireAuth, async (req, res) => {
  const count = await notificationUnreadCount(req.user.id);
  return res.json({ count });
});

app.post('/api/notifications/read-all', requireAuth, async (req, res) => {
  await db.prepare('UPDATE notifications SET is_read = 1, read_at = ? WHERE user_id = ? AND COALESCE(is_read, 0) = 0').run(
    new Date().toISOString(),
    req.user.id
  );
  realtime.send(req.user.id, 'notification:read', { all: true, count: 0 });
  realtime.send(req.user.id, 'notification:unread', { count: 0 });
  return res.json({ ok: true, count: 0 });
});

app.post('/api/notifications/:id/read', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  await db.prepare(
    'UPDATE notifications SET is_read = 1, read_at = ? WHERE id = ? AND user_id = ?'
  ).run(new Date().toISOString(), id, req.user.id);
  const count = await notificationUnreadCount(req.user.id);
  realtime.send(req.user.id, 'notification:read', { id, count });
  realtime.send(req.user.id, 'notification:unread', { count });
  return res.json({ ok: true, count });
});

// ---------------------------------------------------------------------------
// Reporting API
// ---------------------------------------------------------------------------

app.post('/api/reports', requireAuth, async (req, res) => {
  const targetType = optionalText(req.body?.targetType, 20);
  const targetId = Number.parseInt(req.body?.targetId, 10);
  const reason = safeText(req.body?.reason, 1000);
  if (!['post', 'comment', 'user', 'job'].includes(targetType) || !Number.isFinite(targetId)) {
    return res.status(400).json({ error: 'Choose something valid to report.' });
  }
  if (reason.length < 5) {
    return res.status(400).json({ error: 'Tell us briefly why you are reporting this.' });
  }
  const table = { post: 'posts', comment: 'post_comments', user: 'users', job: 'jobs' }[targetType];
  const target = await db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(targetId);
  if (!target) return res.status(404).json({ error: 'The reported item no longer exists.' });

  const duplicate = await db
    .prepare(
      `SELECT id FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = 'open'`
    )
    .get(req.user.id, targetType, targetId);
  if (duplicate) return res.json({ ok: true, message: 'This report is already being reviewed.' });

  await db.prepare(
    `INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES (?, ?, ?, ?)`
  ).run(req.user.id, targetType, targetId, reason);
  notifyAdminsSafe({
    actorId: req.user.id,
    type: 'report',
    title: 'New community report',
    body: `${req.user.name} reported a ${targetType}.`,
    link: '/admin?tab=reports'
  });
  return res.status(201).json({ ok: true, message: 'Thank you. An administrator will review this report.' });
});

// ---------------------------------------------------------------------------
// Job applications
// ---------------------------------------------------------------------------

function applicationSelect() {
  return `SELECT ja.*, u.name AS applicant_name, u.role AS applicant_role,
      u.headline AS applicant_headline, u.skills AS applicant_skills,
      u.location AS applicant_location, u.profile_picture AS applicant_picture,
      u.email AS applicant_email, u.phone AS applicant_phone,
      u.verified_profession AS applicant_verified_profession,
      j.title AS job_title, j.company_name, j.user_id AS job_owner_id
    FROM job_applications ja
    JOIN users u ON u.id = ja.user_id
    JOIN jobs j ON j.id = ja.job_id`;
}

function publicApplication(row, viewer) {
  const canViewContact = Boolean(viewer && (viewer.isAdmin || viewer.id === row.job_owner_id));
  return {
    id: row.id,
    jobId: row.job_id,
    jobTitle: row.job_title || '',
    companyName: row.company_name || '',
    userId: row.user_id,
    note: row.note || '',
    // The label and type are copied from the question at submit time, so an
    // application keeps its answers even if the employer later edits or
    // removes the question.
    answers: (row.answers || []).map((answer) => ({
      label: answer.label,
      fieldType: answer.field_type,
      answer: answer.answer || ''
    })),
    status: row.status,
    // Only safe metadata is returned. The storage key and the server storage
    // path never leave the server; the client uses the authorized route.
    resume: row.resume_path
      ? {
          name: row.resume_name || `resume.${String(row.resume_mime || '').includes('pdf') ? 'pdf' : 'file'}`,
          mime: row.resume_mime || '',
          size: row.resume_size || null,
          url: `/api/applications/${row.id}/resume`
        }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at || null,
    applicant: {
      id: row.user_id,
      name: row.applicant_name,
      role: row.applicant_role,
      roleLabel: roleLabel(row.applicant_role),
      headline: row.applicant_headline || '',
      skills: row.applicant_skills || '',
      location: row.applicant_location || '',
      profilePicture: row.applicant_picture || '',
      verifiedProfession: row.applicant_verified_profession || '',
      verifiedProfessionLabel: row.applicant_verified_profession
        ? (REGISTRATION && REGISTRATION.professionLabel
            ? REGISTRATION.professionLabel(row.applicant_verified_profession)
            : row.applicant_verified_profession)
        : '',
      professionVerified: Boolean(row.applicant_verified_profession),
      email: canViewContact ? row.applicant_email || '' : '',
      phone: canViewContact ? decryptValue(row.applicant_phone) || '' : ''
    }
  };
}

// Load the answers for a list of applications in one query. The caller has
// already checked that the viewer may see these applications: the applicant
// for "mine" and the job owner or an administrator for a job's applicant list.
async function attachApplicationAnswers(rows) {
  if (!rows.length) return rows;
  const placeholders = rows.map(() => '?').join(',');
  const saved = await db
    .prepare(
      `SELECT application_id, label, field_type, answer
       FROM job_application_answers WHERE application_id IN (${placeholders})
       ORDER BY id ASC`
    )
    .all(...rows.map((row) => row.id));
  const byApplication = new Map(rows.map((row) => [row.id, []]));
  for (const answer of saved) {
    const list = byApplication.get(answer.application_id);
    if (list) list.push(answer);
  }
  return rows.map((row) => ({ ...row, answers: byApplication.get(row.id) || [] }));
}

app.post('/api/jobs/:id/apply', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const job = await db
    .prepare(
      `SELECT j.*, u.role AS owner_role, u.is_admin AS owner_is_admin, u.is_blocked AS owner_is_blocked,
              (SELECT status FROM job_permissions jp WHERE jp.user_id = j.user_id) AS owner_permission_status
       FROM jobs j JOIN users u ON u.id = j.user_id
       WHERE j.id = ?`
    )
    .get(id);
  if (!job) return res.status(404).json({ error: 'Job not found.' });
  if (job.user_id === req.user.id) {
    return res.status(400).json({ error: 'You cannot apply to your own job post.' });
  }
  if (!isJobOwnerPublic(job)) {
    return res.status(404).json({ error: 'Job not found.' });
  }
  if (effectiveJobStatus(job) !== 'active') {
    return res.status(400).json({ error: 'This role is no longer accepting applications.' });
  }
  if (!matchesEligibility(eligibilityViewer(req.user), job.eligible_categories)) {
    return res.status(403).json({
      error: 'This role is limited to selected applicant categories. Your profile does not match them.'
    });
  }

  const note = optionalText(req.body?.note, 1500);
  const existing = await db
    .prepare('SELECT * FROM job_applications WHERE job_id = ? AND user_id = ?')
    .get(id, req.user.id);
  if (existing) {
    return res.status(409).json({ error: 'You have already applied for this role.' });
  }

  const validated = await validateJobAnswers(id, req.body?.answers);
  if (validated.error) {
    return res.status(400).json({ error: validated.error });
  }

  // The resume is optional. It is validated and stored only after every other
  // check has passed, so a rejected application never leaves a file behind.
  let resume = null;
  if (req.body?.resume !== undefined && req.body?.resume !== null && req.body?.resume !== '') {
    try {
      resume = await saveResumeDataUrl(req.body.resume);
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message });
    }
  }

  let inserted;
  try {
    inserted = await db
      .prepare(
        `INSERT INTO job_applications
          (job_id, user_id, note, resume_path, resume_name, resume_mime, resume_size)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        req.user.id,
        note || null,
        resume ? resume.key : null,
        resume ? resume.name : null,
        resume ? resume.mime : null,
        resume ? resume.size : null
      );
  } catch (error) {
    if (resume) await storage.remove(resume.key).catch(() => {});
    console.error('Could not save a job application:', error.message);
    return res.status(500).json({ error: 'Could not save your application. Please try again.' });
  }

  try {
    for (const item of validated.answers) {
      await db
        .prepare(
          `INSERT INTO job_application_answers
            (application_id, requirement_id, label, field_type, answer)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          inserted.lastInsertRowid,
          item.requirement.id,
          item.requirement.label,
          item.requirement.field_type,
          item.answer
        );
    }
  } catch (error) {
    // Keep the application and its resume consistent: remove both.
    await db.prepare('DELETE FROM job_applications WHERE id = ?').run(inserted.lastInsertRowid);
    if (resume) await storage.remove(resume.key).catch(() => {});
    console.error('Could not save job application answers:', error.message);
    return res.status(500).json({ error: 'Could not save your application. Please try again.' });
  }

  createNotificationSafe(job.user_id, {
    actorId: req.user.id,
    type: 'job_application',
    title: 'New job application',
    body: `${req.user.name} applied for “${job.title}”.`,
    link: `/jobs/${id}`
  });
  return res.status(201).json({
    ok: true,
    message: 'Application sent. The employer can now view your profile.',
    hasApplied: true
  });
});

app.get('/api/jobs/:id/applications', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const job = await db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!job) return res.status(404).json({ error: 'Job not found.' });
  if (job.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Only the job owner can view applicants.' });
  }
  const search = optionalText(req.query.search || req.query.q || req.query.name, 120);
  const statusInput = optionalText(req.query.status, 40);
  const status = statusInput ? normalizeApplicationStatus(statusInput) : null;
  if (statusInput && !status) {
    return res.status(400).json({ error: 'Choose a valid application status.' });
  }
  const profession = optionalText(
    req.query.profession || req.query.category || req.query.role,
    60
  );
  const sort = String(req.query.sort || req.query.order || req.query.sortBy || 'newest')
    .trim()
    .toLowerCase();

  let sql = `${applicationSelect()} WHERE ja.job_id = ?`;
  const params = [id];
  if (search) {
    sql += ' AND LOWER(u.name) LIKE LOWER(?)';
    params.push(`%${search}%`);
  }
  if (status) {
    sql += ' AND ja.status = ?';
    params.push(status);
  }
  if (profession) {
    sql += ` AND (
      LOWER(u.role) = LOWER(?) OR
      LOWER(COALESCE(u.verified_profession, '')) = LOWER(?) OR
      LOWER(COALESCE(u.verified_profession, '')) LIKE LOWER(?)
    )`;
    params.push(profession, profession, `%${profession}%`);
  }
  const oldest = ['oldest', 'asc', 'ascending', 'old'].includes(sort);
  sql += oldest ? ' ORDER BY ja.id ASC' : ' ORDER BY ja.id DESC';
  sql += ' LIMIT 300';

  const rows = await attachApplicationAnswers(await db.prepare(sql).all(...params));
  return res.json({ applications: rows.map((row) => publicApplication(row, req.user)) });
});

app.get('/api/applications/mine', requireAuth, async (req, res) => {
  const rows = await attachApplicationAnswers(
    await db
      .prepare(`${applicationSelect()} WHERE ja.user_id = ? ORDER BY ja.id DESC LIMIT 200`)
      .all(req.user.id)
  );
  return res.json({ applications: rows.map((row) => publicApplication(row, req.user)) });
});

// Read one application. The applicant, the owner of the job and an administrator
// may open it. Unauthorized or missing applications return 404 so a guessed id
// does not confirm that an application exists.
app.get('/api/applications/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(404).json({ error: 'Application not found.' });
  const rows = await attachApplicationAnswers(
    await db
      .prepare(`${applicationSelect()} WHERE ja.id = ?`)
      .all(id)
  );
  const row = rows[0];
  if (!row) return res.status(404).json({ error: 'Application not found.' });
  const allowed =
    row.user_id === req.user.id || row.job_owner_id === req.user.id || req.user.isAdmin;
  if (!allowed) return res.status(403).json({ error: 'You cannot view this application.' });
  return res.json({ application: publicApplication(row, req.user) });
});

// Download one resume. Only the applicant, the owner of the job the resume was
// sent to, and an administrator may read it. A missing application, a missing
// resume and a viewer without permission all return 404, so a guessed id does
// not confirm that a resume exists.
app.get('/api/applications/:id/resume', requireAuth, async (req, res, next) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ error: 'Resume not found.' });

    const row = await db
      .prepare(
        `SELECT ja.id, ja.user_id, ja.resume_path, ja.resume_name, ja.resume_mime,
                j.user_id AS job_owner_id
         FROM job_applications ja JOIN jobs j ON j.id = ja.job_id
         WHERE ja.id = ?`
      )
      .get(id);

    const allowed =
      row &&
      (row.user_id === req.user.id || row.job_owner_id === req.user.id || req.user.isAdmin);
    if (!allowed || !row.resume_path) {
      return res.status(404).json({ error: 'Resume not found.' });
    }

    const object = await storage.get(row.resume_path);
    if (!object || !object.buffer || !object.buffer.length) {
      return res.status(404).json({ error: 'Resume not found.' });
    }

    const name = safeResumeName(
      row.resume_name,
      String(row.resume_mime || '').toLowerCase() === 'application/pdf'
        ? 'pdf'
        : String(row.resume_mime || '').includes('wordprocessingml')
          ? 'docx'
          : 'doc'
    );
    const asciiName = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'resume';
    res.set('Content-Type', row.resume_mime || 'application/octet-stream');
    res.set('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'none'");
    res.set('Cache-Control', 'private, no-store');
    return res.send(object.buffer);
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/applications/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const application = await db
    .prepare(
      `SELECT ja.*, j.user_id AS job_owner_id, j.title AS job_title
       FROM job_applications ja JOIN jobs j ON j.id = ja.job_id WHERE ja.id = ?`
    )
    .get(id);
  if (!application) return res.status(404).json({ error: 'Application not found.' });
  if (application.job_owner_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Only the employer can update this application.' });
  }
  const status = normalizeApplicationStatus(optionalText(req.body?.status, 40));
  if (!status) {
    return res.status(400).json({ error: 'Choose a valid application status.' });
  }
  await db.prepare('UPDATE job_applications SET status = ?, updated_at = ? WHERE id = ?').run(
    status,
    new Date().toISOString(),
    id
  );
  const labels = {
    submitted: 'received',
    shortlisted: 'shortlisted',
    accepted: 'accepted',
    rejected: 'not selected'
  };
  createNotificationSafe(application.user_id, {
    actorId: req.user.id,
    type: 'application_update',
    title: `Your application was ${labels[status]}`,
    body: `“${application.job_title}”.`,
    link: `/applications`
  });
  return res.json({ ok: true, status });
});

// ---------------------------------------------------------------------------
// Personal and group chat
// ---------------------------------------------------------------------------

// Parses a chat message id from an untrusted body or path value. Digits only,
// so "12abc" or "1.5" is rejected instead of being silently truncated.
function chatMessageId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  const text = String(value ?? '').trim();
  if (!/^[1-9]\d{0,15}$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) ? id : null;
}

// Chat timestamps are TEXT in both databases. Sending writes an ISO-8601 value
// ("2026-12-14T10:31:00.123Z"), while message rows keep the SQL form
// ("2026-12-14 10:31:00"), so a plain text compare is not chronological. This
// builds a fixed-width UTC key "YYYY-MM-DD HH:MM:SS.mmm" that sorts correctly in
// SQLite and PostgreSQL. It only reads values: no stored row changes.
// A trailing "Z" is dropped; offsets are never written by this app.
function sqlTimestampKey(column) {
  const value = `replace(replace(${column}, 'T', ' '), 'Z', '')`;
  return `(substr(${value}, 1, 19) || CASE WHEN length(${value}) > 20 THEN '.' || substr(${value}, 21, 3) ELSE '.000' END)`;
}

async function chatMember(conversationId, userId) {
  return (
    await db
      .prepare('SELECT * FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(conversationId, userId) || null
  );
}

async function chatMembers(conversationId) {
  const rows = await db
    .prepare(
      `SELECT cm.role AS member_role, u.id, u.name, u.role, u.profile_picture
       FROM conversation_members cm JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id = ? ORDER BY u.name`
    )
    .all(conversationId);
  return rows.map((row) => ({
      id: row.id,
      name: row.name,
      role: row.role,
      roleLabel: roleLabel(row.role),
      profilePicture: row.profile_picture || '',
      memberRole: row.member_role
    }));
}

function publicChatMessage(row, viewerId) {
  const body = decodeStoredText(row.body || '');
  return {
    id: row.id,
    conversationId: row.conversation_id,
    body: body.text,
    unreadable: body.unreadable,
    attachment: row.attachment_path
      ? {
          path: row.attachment_path,
          type: row.attachment_type || 'document',
          name: row.attachment_name || 'Attachment'
        }
      : null,
    createdAt: row.created_at,
    mine: row.user_id === viewerId,
    author: {
      id: row.user_id,
      name: row.author_name || 'Member',
      role: row.author_role || '',
      roleLabel: row.author_role ? roleLabel(row.author_role) : '',
      profilePicture: row.author_picture || ''
    }
  };
}

async function conversationPayload(row, viewerId) {
  const members = await chatMembers(row.id);
  const others = members.filter((member) => member.id !== viewerId);
  const last = decodeStoredText(row.last_body || '');
  return {
    id: row.id,
    type: row.type,
    title: row.type === 'group' ? row.title || 'Group chat' : others[0] ? others[0].name : 'Chat',
    members,
    otherMember: row.type === 'direct' ? others[0] || null : null,
    lastMessage: last.text,
    lastMessageUnreadable: last.unreadable,
    lastAttachmentType: row.last_attachment || '',
    lastAt: row.last_at || row.updated_at,
    unreadCount: Number(row.unread || 0),
    createdAt: row.created_at
  };
}

async function chatConversationPayloadFor(conversationId, viewerId) {
  const row = await db
    .prepare(
      `SELECT c.*, cm.last_read_at,
         (SELECT COUNT(*) FROM messages m
           WHERE m.conversation_id = c.id AND m.user_id <> @me
             AND (CASE WHEN cm.last_read_message_id IS NOT NULL
                   THEN m.id > cm.last_read_message_id
                   ELSE (cm.last_read_at IS NULL
                     OR ${sqlTimestampKey('m.created_at')} > ${sqlTimestampKey('cm.last_read_at')}) END)) AS unread,
         (SELECT m.body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_body,
         (SELECT m.attachment_type FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_attachment,
         (SELECT m.created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_at
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = @me
       WHERE c.id = @id`
    )
    .get({ id: conversationId, me: viewerId });
  return row ? conversationPayload(row, viewerId) : null;
}

async function chatUnreadCount(userId) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM conversation_members cm
       JOIN messages m ON m.conversation_id = cm.conversation_id
       WHERE cm.user_id = ? AND m.user_id <> ?
         AND (CASE WHEN cm.last_read_message_id IS NOT NULL
               THEN m.id > cm.last_read_message_id
               ELSE (cm.last_read_at IS NULL
                 OR ${sqlTimestampKey('m.created_at')} > ${sqlTimestampKey('cm.last_read_at')}) END)`
    )
    .get(userId, userId);
  return Number(row.count || 0);
}

async function realtimeCountsFor(userId) {
  return {
    chatUnread: await chatUnreadCount(userId),
    notificationUnread: await notificationUnreadCount(userId)
  };
}

// Same aggregate and named-member rules as the receipts endpoint. The message
// author sees names; everyone else sees counts only.
async function receiptSummaryFor(conversationId, messageId, viewerId) {
  const message = await db
    .prepare('SELECT id, user_id FROM messages WHERE id = ? AND conversation_id = ?')
    .get(messageId, conversationId);
  if (!message) return null;
  const recipients = await db
    .prepare(
      `SELECT u.id, u.name, u.profile_picture,
              cm.last_delivered_message_id, cm.last_read_message_id
       FROM conversation_members cm JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id = ? AND cm.user_id <> ?
       ORDER BY u.name`
    )
    .all(conversationId, message.user_id);
  const deliveredBy = recipients.filter(
    (row) => Number(row.last_delivered_message_id) >= messageId
  );
  const readBy = recipients.filter((row) => Number(row.last_read_message_id) >= messageId);
  const summary = {
    messageId,
    totalRecipients: recipients.length,
    deliveredCount: deliveredBy.length,
    readCount: readBy.length
  };
  if (message.user_id !== viewerId) return summary;
  const brief = (row) => ({
    id: row.id,
    name: row.name,
    profilePicture: row.profile_picture || ''
  });
  return {
    ...summary,
    deliveredBy: deliveredBy.map(brief),
    readBy: readBy.map(brief)
  };
}

async function publishReceiptUpdate(conversationId, messageId) {
  try {
    const message = await db
      .prepare('SELECT id, user_id FROM messages WHERE id = ? AND conversation_id = ?')
      .get(messageId, conversationId);
    if (!message || !message.user_id) return;
    const summary = await receiptSummaryFor(conversationId, messageId, message.user_id);
    if (!summary) return;
    realtime.send(message.user_id, 'chat:receipt', {
      conversationId,
      messageId,
      summary
    });
  } catch {
    /* receipt indicators still refresh on the next request or poll */
  }
}

async function publishReadEffects(conversationId, readerId, oldReadId, newReadId) {
  try {
    if (newReadId && newReadId > oldReadId) {
      const affected = await db
        .prepare(
          `SELECT id, user_id FROM messages
           WHERE conversation_id = ? AND user_id <> ? AND id > ? AND id <= ?
           ORDER BY id DESC LIMIT 200`
        )
        .all(conversationId, readerId, oldReadId, newReadId);
      for (const row of affected) {
        const summary = await receiptSummaryFor(conversationId, row.id, row.user_id);
        if (!summary) continue;
        realtime.send(row.user_id, 'chat:receipt', {
          conversationId,
          messageId: row.id,
          summary
        });
      }
    }
    const conversation = await chatConversationPayloadFor(conversationId, readerId);
    const counts = await realtimeCountsFor(readerId);
    realtime.send(readerId, 'chat:unread', {
      conversationId,
      conversation,
      chatUnread: counts.chatUnread,
      notificationUnread: counts.notificationUnread
    });
  } catch {
    /* the read state is saved; badges still refresh through polling */
  }
}

app.get('/api/chat/conversations', requireAuth, async (req, res, next) => {
  const rows = await db
    .prepare(
      `SELECT c.*, cm.last_read_at,
         (SELECT COUNT(*) FROM messages m
           WHERE m.conversation_id = c.id AND m.user_id <> @me
             AND (CASE WHEN cm.last_read_message_id IS NOT NULL
                   THEN m.id > cm.last_read_message_id
                   ELSE (cm.last_read_at IS NULL
                     OR ${sqlTimestampKey('m.created_at')} > ${sqlTimestampKey('cm.last_read_at')}) END)) AS unread,
         (SELECT m.body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_body,
         (SELECT m.attachment_type FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_attachment,
         (SELECT m.created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_at
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = @me
       ORDER BY c.updated_at DESC LIMIT 60`
    )
    .all({ me: req.user.id });
  try {
    return res.json({
      conversations: await Promise.all(rows.map((row) => conversationPayload(row, req.user.id))),
      unreadTotal: rows.reduce((total, row) => total + Number(row.unread || 0), 0)
    });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/chat/unread-count', requireAuth, async (req, res) => {
  return res.json({ count: await chatUnreadCount(req.user.id) });
});

app.post('/api/chat/conversations', requireAuth, async (req, res) => {
  const type = req.body?.type === 'group' ? 'group' : 'direct';
  let memberIds = Array.isArray(req.body?.memberIds)
    ? req.body.memberIds.map((value) => Number.parseInt(value, 10)).filter(Number.isFinite)
    : [];
  memberIds = [...new Set(memberIds)].filter((id) => id !== req.user.id).slice(0, 25);
  if (!memberIds.length) {
    return res.status(400).json({ error: 'Choose at least one member to chat with.' });
  }
  if (type === 'direct' && memberIds.length !== 1) {
    return res.status(400).json({ error: 'Choose one member for a personal chat.' });
  }
  const placeholders = memberIds.map(() => '?').join(',');
  const validMembers = await db
    .prepare(`SELECT id FROM users WHERE id IN (${placeholders}) AND is_blocked = 0`)
    .all(...memberIds);
  if (validMembers.length !== memberIds.length) {
    return res.status(400).json({ error: 'One of the selected members is unavailable.' });
  }

  if (type === 'direct') {
    const existing = await db
      .prepare(
        `SELECT c.id FROM conversations c
         JOIN conversation_members a ON a.conversation_id = c.id AND a.user_id = ?
         JOIN conversation_members b ON b.conversation_id = c.id AND b.user_id = ?
         WHERE c.type = 'direct' LIMIT 1`
      )
      .get(req.user.id, memberIds[0]);
    if (existing) {
      const row = await db
        .prepare(
          `SELECT c.*, cm.last_read_at, 0 AS unread
           FROM conversations c JOIN conversation_members cm
             ON cm.conversation_id = c.id AND cm.user_id = ?
           WHERE c.id = ?`
        )
        .get(req.user.id, existing.id);
      return res.json({ ok: true, conversation: await conversationPayload(row, req.user.id) });
    }
  }

  const title = type === 'group' ? optionalText(req.body?.title, 100) : '';
  if (type === 'group' && title.length < 2) {
    return res.status(400).json({ error: 'Give the group a name (2 to 100 characters).' });
  }

  let conversationId;
  const notificationInserts = [];
  try {
    conversationId = await db.transaction(async (tx) => {
      const result = await tx
        .prepare('INSERT INTO conversations (type, title, created_by) VALUES (?, ?, ?)')
        .run(type, title || null, req.user.id);
      const newId = Number(result.lastInsertRowid);
      const insertMember = tx.prepare(
        'INSERT INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, ?)'
      );
      await insertMember.run(newId, req.user.id, 'admin');
      for (const memberId of memberIds) await insertMember.run(newId, memberId, 'member');
      if (type === 'group') {
        for (const memberId of memberIds) {
          const inserted = await insertNotification(tx, memberId, {
            actorId: req.user.id,
            type: 'group_added',
            title: 'You were added to a group chat',
            body: title,
            link: `/messages?c=${newId}`
          });
          if (inserted) notificationInserts.push(inserted);
        }
      }
      return newId;
    });
  } catch (error) {
    return next(error);
  }
  const creatorConversation = await chatConversationPayloadFor(conversationId, req.user.id);
  try {
    const allMemberIds = [...new Set([req.user.id, ...memberIds])];
    for (const memberId of allMemberIds) {
      const conversation =
        memberId === req.user.id
          ? creatorConversation
          : await chatConversationPayloadFor(conversationId, memberId);
      if (!conversation) continue;
      const counts = await realtimeCountsFor(memberId);
      realtime.send(memberId, 'chat:conversation', {
        conversation,
        chatUnread: counts.chatUnread,
        notificationUnread: counts.notificationUnread
      });
    }
    for (const notice of notificationInserts) {
      await publishNotificationEvent(notice.userId, notice.id);
    }
  } catch {
    /* the conversation is saved; clients still load it on the next poll */
  }
  return res.status(201).json({
    ok: true,
    conversation: creatorConversation
  });
});

app.get('/api/chat/conversations/:id/messages', requireAuth, async (req, res, next) => {
  const id = Number.parseInt(req.params.id, 10);
  const conversation = await db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  if (!(await chatMember(id, req.user.id))) {
    return res.status(403).json({ error: 'You are not a member of this conversation.' });
  }
  const after = Number.parseInt(req.query.after, 10);
  const rows = await db
    .prepare(
      `SELECT m.*, u.name AS author_name, u.role AS author_role, u.profile_picture AS author_picture
       FROM messages m JOIN users u ON u.id = m.user_id
       WHERE m.conversation_id = ? ${Number.isFinite(after) ? 'AND m.id > ?' : ''}
       ORDER BY m.id ${Number.isFinite(after) ? 'ASC' : 'DESC'} LIMIT 100`
    )
    .all(...(Number.isFinite(after) ? [id, after] : [id]));
  if (!Number.isFinite(after)) rows.reverse();
  try {
    return res.json({
      messages: rows.map((row) => publicChatMessage(row, req.user.id)),
      conversation: await conversationPayload(
        { ...conversation, last_read_at: null, unread: 0 },
        req.user.id
      )
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/chat/conversations/:id/messages', chatLimiter, requireAuth, async (req, res, next) => {
  const id = Number.parseInt(req.params.id, 10);
  const conversation = await db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  if (!(await chatMember(id, req.user.id))) {
    return res.status(403).json({ error: 'You are not a member of this conversation.' });
  }
  const body = optionalText(req.body?.body, 4000);
  let attachment = null;
  if (req.body?.attachment?.dataUrl) {
    try {
      attachment = await saveAttachmentDataUrl(req.body.attachment.dataUrl, {
        name: req.body.attachment.name
      });
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message });
    }
  }
  if (!body && !attachment) {
    return res.status(400).json({ error: 'Write a message or attach a file.' });
  }
  const now = new Date().toISOString();
  const members = await chatMembers(id);
  const preview = encryptValue(body.slice(0, 120) || 'Sent an attachment');
  const notificationInserts = [];
  let messageId;
  try {
    // The message row, conversation timestamp, sender watermark and one
    // notification per recipient commit together. If any insert fails, no
    // message or notification is left behind in half a state.
    messageId = await db.transaction(async (tx) => {
      const result = await tx
        .prepare(
          `INSERT INTO messages (conversation_id, user_id, body, attachment_path, attachment_type, attachment_name)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          req.user.id,
          encryptValue(body),
          attachment ? attachment.path : null,
          attachment ? attachment.type : null,
          attachment ? attachment.name : null
        );
      const newId = Number(result.lastInsertRowid);
      await tx.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, id);
      await tx
        .prepare(
          'UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?'
        )
        .run(now, id, req.user.id);
      for (const member of members) {
        if (member.id === req.user.id) continue;
        const title =
          conversation.type === 'group'
            ? `New message from ${req.user.name} in ${conversation.title || 'Group chat'}`
            : `New message from ${req.user.name}`;
        const inserted = await insertNotification(tx, member.id, {
          actorId: req.user.id,
          type: 'message',
          title,
          body: preview,
          link: `/messages?c=${id}`
        });
        if (inserted) notificationInserts.push(inserted);
      }
      return newId;
    });
  } catch (error) {
    return next(error);
  }

  const row = await db
    .prepare(
      `SELECT m.*, u.name AS author_name, u.role AS author_role, u.profile_picture AS author_picture
       FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = ?`
    )
    .get(messageId);
  try {
    for (const member of members) {
      const conversationView = await chatConversationPayloadFor(id, member.id);
      const counts = await realtimeCountsFor(member.id);
      realtime.send(member.id, 'chat:message', {
        conversationId: id,
        message: publicChatMessage(row, member.id),
        conversation: conversationView,
        chatUnread: counts.chatUnread,
        notificationUnread: counts.notificationUnread
      });
    }
    for (const notice of notificationInserts) {
      await publishNotificationEvent(notice.userId, notice.id);
    }
  } catch {
    /* the message is saved; clients still load it on the next poll */
  }
  try {
    return res.status(201).json({ ok: true, message: publicChatMessage(row, req.user.id) });
  } catch (error) {
    return next(error);
  }
});

// Acknowledges delivery of one message for the signed-in member only. The
// watermark is cumulative and never moves backwards, so an old device cannot
// undo a newer acknowledgement. A message that the member has not fetched is
// never marked delivered by the server; only the client's explicit call does
// that. The update is limited to the caller's own member row.
app.post('/api/chat/conversations/:id/delivered', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const messageId = chatMessageId(req.body?.messageId);
  if (!messageId) {
    return res.status(400).json({ error: 'messageId must be a positive whole number.' });
  }
  if (!(await chatMember(id, req.user.id))) {
    return res.status(403).json({ error: 'You are not a member of this conversation.' });
  }
  const message = await db
    .prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ?')
    .get(messageId, id);
  if (!message) {
    return res.status(404).json({ error: 'Message not found in this conversation.' });
  }
  const membership = await chatMember(id, req.user.id);
  const watermark = Number(membership.last_delivered_message_id || 0);
  // An id at or below the watermark is a repeat from this or another device.
  if (messageId <= watermark) return res.json({ ok: true, messageId, unchanged: true });
  // The only message that can be acknowledged next is the first message in
  // this conversation after the member's watermark. A later id is not proof
  // that the messages before it arrived, so it is refused.
  const next = await db
    .prepare(
      'SELECT MIN(id) AS id FROM messages WHERE conversation_id = ? AND id > ?'
    )
    .get(id, watermark);
  if (!next || !next.id || Number(next.id) !== messageId) {
    return res.status(409).json({
      error: 'Acknowledge messages in order, one message at a time.',
      expectedMessageId: next && next.id ? Number(next.id) : null
    });
  }
  await db
    .prepare(
      `UPDATE conversation_members
       SET last_delivered_message_id =
         CASE WHEN last_delivered_message_id IS NULL OR last_delivered_message_id < ?
           THEN ? ELSE last_delivered_message_id END
       WHERE conversation_id = ? AND user_id = ?`
    )
    .run(messageId, messageId, id, req.user.id);
  await publishReceiptUpdate(id, messageId);
  return res.json({ ok: true, messageId });
});

// Acknowledges read state. Without messageId this keeps the old behaviour and
// treats every message in the conversation as read. With messageId only that
// message and older ones are read, so newer messages stay unread.
app.post('/api/chat/conversations/:id/read', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const membership = await chatMember(id, req.user.id);
  if (!membership) {
    return res.status(403).json({ error: 'You are not a member of this conversation.' });
  }
  const oldReadId = Number(membership.last_read_message_id || 0);
  const rawMessageId = req.body?.messageId;
  let message = null;
  if (rawMessageId !== undefined && rawMessageId !== null) {
    const messageId = chatMessageId(rawMessageId);
    if (!messageId) {
      return res.status(400).json({ error: 'messageId must be a positive whole number.' });
    }
    message = await db
      .prepare('SELECT id, created_at FROM messages WHERE id = ? AND conversation_id = ?')
      .get(messageId, id);
    if (!message) {
      return res.status(404).json({ error: 'Message not found in this conversation.' });
    }
  }

  if (message) {
    // Reading implies delivery, so both watermarks move forward together.
    // Unread counts use this read watermark when it is present, so an older
    // message keeps the newer messages unread. last_read_at is kept in step as
    // the existing timestamp source and as the fallback for old members.
    const latest = await db
      .prepare('SELECT MAX(id) AS id FROM messages WHERE conversation_id = ?')
      .get(id);
    const isNewest = latest && latest.id ? message.id >= latest.id : true;
    const readAt = isNewest ? new Date().toISOString() : membership.last_read_at;
    await db
      .prepare(
        `UPDATE conversation_members
         SET last_read_at = ?,
             last_delivered_message_id =
               CASE WHEN last_delivered_message_id IS NULL OR last_delivered_message_id < ?
                 THEN ? ELSE last_delivered_message_id END,
             last_read_message_id =
               CASE WHEN last_read_message_id IS NULL OR last_read_message_id < ?
                 THEN ? ELSE last_read_message_id END
         WHERE conversation_id = ? AND user_id = ?`
      )
      .run(readAt, message.id, message.id, message.id, message.id, id, req.user.id);
    await publishReadEffects(id, req.user.id, oldReadId, message.id);
    return res.json({ ok: true, messageId: message.id });
  }

  const latest = await db
    .prepare('SELECT MAX(id) AS id FROM messages WHERE conversation_id = ?')
    .get(id);
  const latestId = latest && latest.id ? latest.id : null;
  const now = new Date().toISOString();
  if (latestId === null) {
    await db
      .prepare(
        'UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?'
      )
      .run(now, id, req.user.id);
  } else {
    await db
      .prepare(
        `UPDATE conversation_members
         SET last_read_at = ?,
             last_delivered_message_id =
               CASE WHEN last_delivered_message_id IS NULL OR last_delivered_message_id < ?
                 THEN ? ELSE last_delivered_message_id END,
             last_read_message_id =
               CASE WHEN last_read_message_id IS NULL OR last_read_message_id < ?
                 THEN ? ELSE last_read_message_id END
         WHERE conversation_id = ? AND user_id = ?`
      )
      .run(now, latestId, latestId, latestId, latestId, id, req.user.id);
  }
  await publishReadEffects(id, req.user.id, oldReadId, latestId || 0);
  return res.json({ ok: true, messageId: latestId });
});

// Receipt summary for one message. Only the message author sees member names.
// Every other member sees aggregate counts, so group members cannot learn who
// else read a message.
app.get('/api/chat/conversations/:id/messages/:messageId/receipts', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const messageId = chatMessageId(req.params.messageId);
  if (!messageId) {
    return res.status(400).json({ error: 'Message id must be a positive whole number.' });
  }
  if (!(await chatMember(id, req.user.id))) {
    return res.status(403).json({ error: 'You are not a member of this conversation.' });
  }
  const summary = await receiptSummaryFor(id, messageId, req.user.id);
  if (!summary) {
    return res.status(404).json({ error: 'Message not found in this conversation.' });
  }
  return res.json(summary);
});

app.post('/api/chat/conversations/:id/members', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const conversation = await db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  const membership = await chatMember(id, req.user.id);
  if (!membership) return res.status(403).json({ error: 'You are not a member of this conversation.' });
  if (conversation.type !== 'group') {
    return res.status(400).json({ error: 'Only group chats can have members added.' });
  }
  if (membership.role !== 'admin') {
    return res.status(403).json({ error: 'Only the group creator can add members.' });
  }
  const userId = Number.parseInt(req.body?.userId, 10);
  const user = await db.prepare('SELECT id, name FROM users WHERE id = ? AND is_blocked = 0').get(userId);
  if (!user) return res.status(404).json({ error: 'Member not found.' });
  if (await chatMember(id, userId)) {
    return res.json({ ok: true, message: 'This member is already in the group.' });
  }
  let insertedNotice = null;
  try {
    insertedNotice = await db.transaction(async (tx) => {
      await tx
        .prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)')
        .run(id, userId);
      // A new member can read the existing history, so that history must not
      // look undelivered. Read state is left empty: old messages stay unread
      // for them, exactly as before.
      const history = await tx
        .prepare('SELECT MAX(id) AS id FROM messages WHERE conversation_id = ?')
        .get(id);
      if (history && history.id) {
        await tx
          .prepare(
            `UPDATE conversation_members SET last_delivered_message_id = ?
             WHERE conversation_id = ? AND user_id = ? AND last_delivered_message_id IS NULL`
          )
          .run(history.id, id, userId);
      }
      return insertNotification(tx, userId, {
        actorId: req.user.id,
        type: 'group_added',
        title: 'You were added to a group chat',
        body: conversation.title || 'Group chat',
        link: `/messages?c=${id}`
      });
    });
  } catch (error) {
    return next(error);
  }
  const members = await chatMembers(id);
  try {
    if (insertedNotice) await publishNotificationEvent(insertedNotice.userId, insertedNotice.id);
    for (const member of members) {
      const conversationView = await chatConversationPayloadFor(id, member.id);
      if (!conversationView) continue;
      const counts = await realtimeCountsFor(member.id);
      realtime.send(member.id, 'chat:members', {
        conversationId: id,
        members,
        conversation: conversationView,
        chatUnread: counts.chatUnread,
        notificationUnread: counts.notificationUnread
      });
    }
  } catch {
    /* membership is saved; clients still load it on the next poll */
  }
  return res.status(201).json({ ok: true, members });
});

app.delete('/api/chat/conversations/:id/members/:userId', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const userId = Number.parseInt(req.params.userId, 10);
  const membership = await chatMember(id, req.user.id);
  if (!membership || (userId !== req.user.id && membership.role !== 'admin')) {
    return res.status(403).json({ error: 'You cannot remove this member.' });
  }
  const target = await chatMember(id, userId);
  await db.prepare('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?').run(id, userId);
  if (target) {
    try {
      realtime.send(userId, 'chat:conversation_removed', { conversationId: id });
      const members = await chatMembers(id);
      for (const member of members) {
        const conversationView = await chatConversationPayloadFor(id, member.id);
        if (!conversationView) continue;
        const counts = await realtimeCountsFor(member.id);
        realtime.send(member.id, 'chat:members', {
          conversationId: id,
          members,
          conversation: conversationView,
          chatUnread: counts.chatUnread,
          notificationUnread: counts.notificationUnread
        });
      }
    } catch {
      /* membership is saved; clients still load it on the next poll */
    }
  }
  return res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Learning: courses, lessons, enrolments and certificates
// ---------------------------------------------------------------------------

// A trainer role alone is not enough. An administrator must approve trainer
// privileges before the account can create courses or live classes.
function canTeach(user) {
  return Boolean(
    user && (user.isAdmin || (TRAINER_ROLES.has(user.role) && user.trainerApproved))
  );
}

// Blocked trainers' learning content is hidden from members. Administrators
// keep access so they can moderate the content.
function isBlockedTrainerContent(blocked, viewer) {
  return Boolean(blocked) && !(viewer && viewer.isAdmin);
}

function courseSelect() {
  return `SELECT c.*, u.name AS instructor_name, u.role AS instructor_role,
      u.profile_picture AS instructor_picture, u.is_blocked AS instructor_is_blocked,
      (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id) AS lesson_count,
      (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id) AS enrollment_count
    FROM courses c JOIN users u ON u.id = c.user_id`;
}

async function courseLessonCount(courseId) {
  return (await db.prepare('SELECT COUNT(*) AS count FROM lessons WHERE course_id = ?').get(courseId)).count;
}

async function hasCourseEntitlement(user, course) {
  if (!user || !course) return false;
  const price = Number(course.price || 0);
  if (price <= 0) return true;
  if (user.isAdmin || Number(user.id) === Number(course.user_id)) return true;
  const subscription = await db
    .prepare('SELECT * FROM subscriptions WHERE user_id = ?')
    .get(user.id);
  if (!subscription || subscription.status !== 'active') return false;
  const plan = SUBSCRIPTION_PLANS[subscription.plan];
  if (!plan || plan.amount <= 0) return false;
  if (subscription.expires_at) {
    const expires = Date.parse(subscription.expires_at);
    if (!Number.isFinite(expires) || expires <= Date.now()) return false;
  }
  return true;
}

async function publicCourse(row, viewer) {
  const enrolled = viewer
    ? Boolean(await db.prepare('SELECT 1 FROM enrollments WHERE course_id = ? AND user_id = ?').get(row.id, viewer.id))
    : false;
  const completedLessons = viewer
    ? (await db
        .prepare(
          `SELECT COUNT(*) AS count FROM lesson_completions lc
           JOIN lessons l ON l.id = lc.lesson_id
           WHERE l.course_id = ? AND lc.user_id = ?`
        )
        .get(row.id, viewer.id)).count
    : 0;
  const lessonCount = Number(row.lesson_count || 0);
  const isOwner = Boolean(viewer && viewer.id === row.user_id);
  const entitled = viewer
    ? await hasCourseEntitlement(viewer, row)
    : Number(row.price || 0) <= 0;
  const canManage = Boolean(viewer && (isOwner || viewer.isAdmin));
  return {
    id: row.id,
    title: row.title,
    summary: row.summary || '',
    description: row.description || '',
    category: row.category,
    level: row.level,
    price: Number(row.price || 0),
    isPublished: Boolean(row.is_published),
    lessonCount,
    enrollmentCount: Number(row.enrollment_count || 0),
    enrolled,
    completedLessons,
    progress: lessonCount ? Math.round((completedLessons / lessonCount) * 100) : 0,
    isOwner,
    canManage,
    entitled,
    canEnroll: Boolean(
      viewer &&
        !enrolled &&
        (canManage || Number(row.price || 0) <= 0 || entitled) &&
        (Boolean(row.is_published) || canManage)
    ),
    membershipRequired: Boolean(
      viewer &&
        !enrolled &&
        !canManage &&
        Number(row.price || 0) > 0 &&
        !entitled
    ),
    createdAt: row.created_at,
    instructor: {
      id: row.user_id,
      name: row.instructor_name,
      role: row.instructor_role,
      roleLabel: roleLabel(row.instructor_role),
      profilePicture: row.instructor_picture || ''
    }
  };
}

async function publicLesson(row, viewer, canViewProtected = false) {
  const completed = viewer
    ? Boolean(
        await db
          .prepare('SELECT 1 FROM lesson_completions WHERE lesson_id = ? AND user_id = ?')
          .get(row.id, viewer.id)
      )
    : false;
  const lesson = {
    id: row.id,
    courseId: row.course_id,
    title: row.title,
    kind: row.kind,
    position: row.position,
    completed: canViewProtected ? completed : false,
    createdAt: row.created_at
  };
  if (canViewProtected) {
    lesson.content = row.content || '';
    lesson.videoUrl = row.video_url || '';
    lesson.materialPath = row.material_path || '';
    lesson.materialName = row.material_name || '';
  } else {
    lesson.content = '';
    lesson.videoUrl = '';
    lesson.materialPath = '';
    lesson.materialName = '';
  }
  return lesson;
}

async function issueCertificateIfComplete(userId, courseId) {
  const lessonCount = await courseLessonCount(courseId);
  if (!lessonCount) return null;
  const completed = (await db
    .prepare(
      `SELECT COUNT(*) AS count FROM lesson_completions lc
       JOIN lessons l ON l.id = lc.lesson_id
       WHERE l.course_id = ? AND lc.user_id = ?`
    )
    .get(courseId, userId)).count;
  if (completed < lessonCount) return null;

  const now = new Date().toISOString();
  await db.prepare(
    `UPDATE enrollments SET completed_at = COALESCE(completed_at, ?)
     WHERE course_id = ? AND user_id = ?`
  ).run(now, courseId, userId);

  const existing = await db
    .prepare('SELECT * FROM certificates WHERE user_id = ? AND course_id = ?')
    .get(userId, courseId);
  if (existing) return existing;
  const code = `OC-${crypto.randomBytes(4).toString('hex').toUpperCase()}-${String(courseId).padStart(3, '0')}`;
  await db.prepare('INSERT INTO certificates (user_id, course_id, code) VALUES (?, ?, ?)').run(
    userId,
    courseId,
    code
  );
  return await db.prepare('SELECT * FROM certificates WHERE user_id = ? AND course_id = ?').get(userId, courseId);
}

async function certificatePayload(row) {
  const course = await db.prepare('SELECT title, category FROM courses WHERE id = ?').get(row.course_id);
  const user = await db.prepare('SELECT name, role FROM users WHERE id = ?').get(row.user_id);
  return {
    code: row.code,
    issuedAt: row.issued_at,
    courseId: row.course_id,
    courseTitle: course ? course.title : 'Optical course',
    category: course ? course.category : '',
    recipientName: user ? user.name : 'Member',
    recipientRole: user ? roleLabel(user.role) : ''
  };
}

app.get('/api/courses', requireAuth, async (req, res) => {
  const search = optionalText(req.query.search, 120);
  const category = optionalText(req.query.category, 60);
  const tab = optionalText(req.query.tab, 20);
  const params = { me: req.user.id };
  let sql = courseSelect();
  const conditions = [];

  if (!req.user.isAdmin) {
    conditions.push('u.is_blocked = 0');
  }
  if (tab === 'mine') {
    conditions.push('c.user_id = @me');
  } else if (tab === 'enrolled') {
    conditions.push(
      'c.id IN (SELECT course_id FROM enrollments WHERE user_id = @me)'
    );
  } else {
    conditions.push('(c.is_published = 1 OR c.user_id = @me OR @isAdmin = 1)');
    params.isAdmin = req.user.isAdmin ? 1 : 0;
  }
  if (search) {
    conditions.push('(LOWER(c.title) LIKE LOWER(@query) OR LOWER(c.summary) LIKE LOWER(@query) OR LOWER(c.description) LIKE LOWER(@query))');
    params.query = `%${search}%`;
  }
  if (category && COURSE_CATEGORIES.includes(category)) {
    conditions.push('c.category = @category');
    params.category = category;
  }
  sql += ` WHERE ${conditions.join(' AND ')} ORDER BY c.created_at DESC, c.id DESC LIMIT 100`;
  const rows = await db.prepare(sql).all(params);
  const certificates = await Promise.all(
    (
      await db
        .prepare('SELECT * FROM certificates WHERE user_id = ? ORDER BY id DESC LIMIT 20')
        .all(req.user.id)
    ).map(certificatePayload)
  );
  return res.json({
    courses: await Promise.all(rows.map((row) => publicCourse(row, req.user))),
    categories: COURSE_CATEGORIES,
    levels: COURSE_LEVELS,
    canTeach: canTeach(req.user),
    certificates
  });
});

app.get('/api/courses/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const row = await db.prepare(`${courseSelect()} WHERE c.id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'Course not found.' });
  if (isBlockedTrainerContent(row.instructor_is_blocked, req.user)) {
    return res.status(404).json({ error: 'Course not found.' });
  }
  const course = await publicCourse(row, req.user);
  if (!course.isPublished && !course.canManage && !course.enrolled) {
    return res.status(404).json({ error: 'Course not found.' });
  }
  // Protected lesson content is available to course owners, administrators and
  // enrolled students only. A paid membership without enrolment is not enough.
  const canViewProtected = Boolean(course.canManage || course.enrolled);
  const lessonRows = await db
    .prepare('SELECT * FROM lessons WHERE course_id = ? ORDER BY position, id')
    .all(id);
  const lessons = await Promise.all(
    lessonRows.map((lesson) => publicLesson(lesson, req.user, canViewProtected))
  );

  const certificate = await db
    .prepare('SELECT * FROM certificates WHERE user_id = ? AND course_id = ?')
    .get(req.user.id, id);
  return res.json({
    course,
    lessons,
    certificate: certificate ? await certificatePayload(certificate) : null,
    canTeach: canTeach(req.user)
  });
});

app.post('/api/courses', requireAuth, async (req, res) => {
  if (!canTeach(req.user)) {
    return res.status(403).json({ error: 'Only trainers and administrators can create courses.' });
  }
  const title = optionalText(req.body?.title, 140);
  const summary = optionalText(req.body?.summary, 300);
  const description = optionalText(req.body?.description, 5000);
  const category = optionalText(req.body?.category, 60);
  const level = optionalText(req.body?.level, 20) || 'Beginner';
  const price = Number.parseInt(req.body?.price, 10) || 0;
  if (title.length < 3) return res.status(400).json({ error: 'Enter a course title.' });
  if (!COURSE_CATEGORIES.includes(category)) {
    return res.status(400).json({ error: 'Choose a course category.' });
  }
  if (!COURSE_LEVELS.includes(level)) return res.status(400).json({ error: 'Choose a course level.' });
  if (price < 0) return res.status(400).json({ error: 'Enter a valid price.' });

  const result = await db
    .prepare(
      `INSERT INTO courses (user_id, title, summary, description, category, level, price)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(req.user.id, title, summary || null, description || null, category, level, price);
  const row = await db.prepare(`${courseSelect()} WHERE c.id = ?`).get(result.lastInsertRowid);
  return res.status(201).json({ ok: true, course: await publicCourse(row, req.user) });
});

app.patch('/api/courses/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const existing = await db.prepare('SELECT * FROM courses WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Course not found.' });
  if (existing.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Only the course trainer can edit this course.' });
  }
  const value = (key, current, max) =>
    req.body[key] !== undefined ? optionalText(req.body[key], max) : current;
  const title = value('title', existing.title, 140);
  const summary = value('summary', existing.summary, 300);
  const description = value('description', existing.description, 5000);
  const category = value('category', existing.category, 60);
  const level = value('level', existing.level, 20);
  const price = req.body.price === undefined ? existing.price : Number.parseInt(req.body.price, 10) || 0;
  const isPublished = req.body.isPublished === undefined ? existing.is_published : req.body.isPublished ? 1 : 0;
  if (title.length < 3) return res.status(400).json({ error: 'Enter a course title.' });
  if (!COURSE_CATEGORIES.includes(category)) {
    return res.status(400).json({ error: 'Choose a course category.' });
  }
  if (!COURSE_LEVELS.includes(level)) return res.status(400).json({ error: 'Choose a course level.' });
  if (price < 0) return res.status(400).json({ error: 'Enter a valid price.' });

  await db.prepare(
    `UPDATE courses SET title = ?, summary = ?, description = ?, category = ?, level = ?,
       price = ?, is_published = ?, updated_at = ? WHERE id = ?`
  ).run(
    title,
    summary || null,
    description || null,
    category,
    level,
    price,
    isPublished,
    new Date().toISOString(),
    id
  );
  const row = await db.prepare(`${courseSelect()} WHERE c.id = ?`).get(id);
  return res.json({ ok: true, course: await publicCourse(row, req.user) });
});

app.post('/api/courses/:id/lessons', requireAuth, async (req, res) => {
  const courseId = Number.parseInt(req.params.id, 10);
  const course = await db.prepare('SELECT * FROM courses WHERE id = ?').get(courseId);
  if (!course) return res.status(404).json({ error: 'Course not found.' });
  if (course.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Only the course trainer can add lessons.' });
  }
  const title = optionalText(req.body?.title, 160);
  const kind = optionalText(req.body?.kind, 20) || 'text';
  const content = optionalText(req.body?.content, 5000);
  const videoUrl = normalizeHttpUrl(req.body?.videoUrl);
  if (title.length < 2) return res.status(400).json({ error: 'Enter a lesson title.' });
  if (!LESSON_KINDS.includes(kind)) return res.status(400).json({ error: 'Choose a valid lesson type.' });
  if (kind === 'video' && !videoUrl && !req.body?.attachment?.dataUrl) {
    return res.status(400).json({ error: 'Add a video link or upload a video file.' });
  }

  let material = null;
  if (req.body?.attachment?.dataUrl) {
    try {
      material = await saveAttachmentDataUrl(req.body.attachment.dataUrl, {
        name: req.body.attachment.name
      });
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message });
    }
  }

  try {
    const lesson = await db.transaction(async (tx) => {
      const lockSql =
        db.dialect === 'postgres'
          ? 'SELECT * FROM courses WHERE id = ? FOR UPDATE'
          : 'SELECT * FROM courses WHERE id = ?';
      const lockedCourse = await tx.prepare(lockSql).get(courseId);
      if (!lockedCourse) throw Object.assign(new Error('Course not found.'), { status: 404 });
      if (lockedCourse.user_id !== req.user.id && !req.user.isAdmin) {
        throw Object.assign(new Error('Only the course trainer can add lessons.'), { status: 403 });
      }
      const position =
        (await tx.prepare('SELECT COALESCE(MAX(position), 0) AS value FROM lessons WHERE course_id = ?').get(courseId)).value + 1;
      const result = await tx
        .prepare(
          `INSERT INTO lessons (course_id, title, kind, content, video_url, material_path, material_name, position)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          courseId,
          title,
          kind,
          content || null,
          videoUrl || null,
          material ? material.path : null,
          material ? material.name : null,
          position
        );
      return await tx.prepare('SELECT * FROM lessons WHERE id = ?').get(result.lastInsertRowid);
    });
    return res.status(201).json({ ok: true, lesson: await publicLesson(lesson, req.user, true) });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Could not add the lesson.' });
  }
});

app.patch('/api/lessons/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const lesson = await db
    .prepare(
      `SELECT l.*, c.user_id AS course_owner FROM lessons l
       JOIN courses c ON c.id = l.course_id WHERE l.id = ?`
    )
    .get(id);
  if (!lesson) return res.status(404).json({ error: 'Lesson not found.' });
  if (lesson.course_owner !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Only the course trainer can edit lessons.' });
  }
  // Only content fields can change. course_id, position, created_at and id are ignored.
  const title = req.body?.title === undefined ? lesson.title : optionalText(req.body.title, 160);
  const kind = req.body?.kind === undefined ? lesson.kind : optionalText(req.body.kind, 20);
  const content =
    req.body?.content === undefined ? lesson.content : optionalText(req.body.content, 5000);
  const videoUrl =
    req.body?.videoUrl === undefined ? lesson.video_url : normalizeHttpUrl(req.body.videoUrl);
  if (title.length < 2) return res.status(400).json({ error: 'Enter a lesson title.' });
  if (!LESSON_KINDS.includes(kind)) return res.status(400).json({ error: 'Choose a valid lesson type.' });
  if (req.body?.videoUrl && !videoUrl) {
    return res.status(400).json({ error: 'Enter a valid http:// or https:// video link.' });
  }

  let materialPath = lesson.material_path;
  let materialName = lesson.material_name;
  if (req.body?.attachment?.dataUrl) {
    try {
      const material = await saveAttachmentDataUrl(req.body.attachment.dataUrl, {
        name: req.body.attachment.name
      });
      materialPath = material.path;
      materialName = material.name;
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message });
    }
  }
  if (kind === 'video' && !videoUrl && !materialPath) {
    return res.status(400).json({ error: 'Add a video link or upload a video file.' });
  }

  await db
    .prepare(
      `UPDATE lessons SET title = ?, kind = ?, content = ?, video_url = ?,
         material_path = ?, material_name = ? WHERE id = ?`
    )
    .run(
      title,
      kind,
      content || null,
      videoUrl || null,
      materialPath || null,
      materialName || null,
      id
    );
  const row = await db.prepare('SELECT * FROM lessons WHERE id = ?').get(id);
  return res.json({ ok: true, lesson: await publicLesson(row, req.user, true) });
});

app.delete('/api/lessons/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const existing = await db
    .prepare(
      `SELECT l.course_id, c.user_id AS course_owner FROM lessons l
       JOIN courses c ON c.id = l.course_id WHERE l.id = ?`
    )
    .get(id);
  if (!existing) return res.status(404).json({ error: 'Lesson not found.' });
  if (existing.course_owner !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Only the course trainer can remove lessons.' });
  }
  try {
    await db.transaction(async (tx) => {
      const lockSql =
        db.dialect === 'postgres'
          ? 'SELECT * FROM courses WHERE id = ? FOR UPDATE'
          : 'SELECT * FROM courses WHERE id = ?';
      const lockedCourse = await tx.prepare(lockSql).get(existing.course_id);
      if (!lockedCourse) throw Object.assign(new Error('Course not found.'), { status: 404 });
      if (lockedCourse.user_id !== req.user.id && !req.user.isAdmin) {
        throw Object.assign(new Error('Only the course trainer can remove lessons.'), { status: 403 });
      }
      const lesson = await tx
        .prepare('SELECT id FROM lessons WHERE id = ? AND course_id = ?')
        .get(id, existing.course_id);
      if (!lesson) throw Object.assign(new Error('Lesson not found.'), { status: 404 });
      await tx.prepare('DELETE FROM lessons WHERE id = ? AND course_id = ?').run(id, existing.course_id);
    });
    return res.json({ ok: true });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Could not remove the lesson.' });
  }
});

app.patch('/api/courses/:id/lessons/order', requireAuth, async (req, res) => {
  const courseId = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(courseId) || courseId <= 0) {
    return res.status(400).json({ error: 'Enter a valid course.' });
  }
  if (!Array.isArray(req.body?.lessonIds)) {
    return res.status(400).json({ error: 'lessonIds must be a list.' });
  }
  if (req.body.lessonIds.some((value) => typeof value !== 'number' && typeof value !== 'string')) {
    return res.status(400).json({ error: 'lessonIds must contain positive integers.' });
  }
  const lessonIds = req.body.lessonIds.map((value) => Number(value));
  if (lessonIds.some((id) => !Number.isInteger(id) || id <= 0)) {
    return res.status(400).json({ error: 'lessonIds must contain positive integers.' });
  }
  if (new Set(lessonIds).size !== lessonIds.length) {
    return res.status(400).json({ error: 'lessonIds must not contain duplicates.' });
  }

  try {
    await db.transaction(async (tx) => {
      const lockSql =
        db.dialect === 'postgres'
          ? 'SELECT * FROM courses WHERE id = ? FOR UPDATE'
          : 'SELECT * FROM courses WHERE id = ?';
      const course = await tx.prepare(lockSql).get(courseId);
      if (!course) throw Object.assign(new Error('Course not found.'), { status: 404 });
      if (course.user_id !== req.user.id && !req.user.isAdmin) {
        throw Object.assign(new Error('Only the course trainer can reorder lessons.'), { status: 403 });
      }
      const rows = await tx
        .prepare('SELECT id FROM lessons WHERE course_id = ?')
        .all(courseId);
      const currentIds = rows.map((row) => row.id);
      if (lessonIds.length !== currentIds.length || lessonIds.some((id) => !currentIds.includes(id))) {
        throw Object.assign(new Error('The lesson list is out of date.'), { status: 409 });
      }
      for (let index = 0; index < lessonIds.length; index += 1) {
        await tx
          .prepare('UPDATE lessons SET position = ? WHERE id = ? AND course_id = ?')
          .run(index + 1, lessonIds[index], courseId);
      }
    });
    return res.json({ ok: true });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Could not reorder lessons.' });
  }
});

app.post('/api/courses/:id/enroll', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const courseRow = await db
    .prepare(`${courseSelect()} WHERE c.id = ?`)
    .get(id);
  if (!courseRow) return res.status(404).json({ error: 'Course not found.' });
  if (isBlockedTrainerContent(courseRow.instructor_is_blocked, req.user)) {
    return res.status(404).json({ error: 'Course not found.' });
  }
  if (!courseRow.is_published && courseRow.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(404).json({ error: 'Course not found.' });
  }
  const course = await publicCourse(courseRow, req.user);
  const entitled = await hasCourseEntitlement(req.user, courseRow);
  if (Number(courseRow.price || 0) > 0 && !course.canManage && !entitled) {
    return res
      .status(403)
      .json({ error: 'A paid membership is required to enrol in this course.' });
  }
  const inserted = await db
    .prepare('INSERT INTO enrollments (course_id, user_id) VALUES (?, ?) ON CONFLICT (course_id, user_id) DO NOTHING')
    .run(id, req.user.id);
  if (!inserted.changes) {
    return res.status(409).json({ error: 'You are already enrolled in this course.' });
  }
  return res.json({ ok: true, enrolled: true });
});

app.post('/api/lessons/:id/complete', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const lesson = await db
    .prepare(
      `SELECT l.*, u.is_blocked AS owner_is_blocked
       FROM lessons l
       JOIN courses c ON c.id = l.course_id
       JOIN users u ON u.id = c.user_id
       WHERE l.id = ?`
    )
    .get(id);
  if (!lesson || isBlockedTrainerContent(lesson.owner_is_blocked, req.user)) {
    return res.status(404).json({ error: 'Lesson not found.' });
  }
  const enrolled = await db
    .prepare('SELECT 1 FROM enrollments WHERE course_id = ? AND user_id = ?')
    .get(lesson.course_id, req.user.id);
  if (!enrolled) {
    return res.status(400).json({ error: 'Enrol in the course before marking lessons complete.' });
  }
  await db.prepare(
    'INSERT INTO lesson_completions (lesson_id, user_id) VALUES (?, ?) ON CONFLICT (lesson_id, user_id) DO NOTHING'
  ).run(id, req.user.id);
  const certificate = await issueCertificateIfComplete(req.user.id, lesson.course_id);
  if (certificate) {
    createNotificationSafe(req.user.id, {
      type: 'certificate',
      title: 'Course completed — certificate issued',
      body: `Your certificate code is ${certificate.code}.`,
      link: `/certificate/${certificate.code}`
    });
  }
  return res.json({
    ok: true,
    completed: true,
    certificate: certificate ? await certificatePayload(certificate) : null
  });
});

app.get('/api/certificates/mine', requireAuth, async (req, res) => {
  const rows = await db
    .prepare('SELECT * FROM certificates WHERE user_id = ? ORDER BY id DESC LIMIT 50')
    .all(req.user.id);
  return res.json({ certificates: await Promise.all(rows.map(certificatePayload)) });
});

app.get('/api/certificates/:code', requireAuth, async (req, res) => {
  const code = optionalText(req.params.code, 40).toUpperCase();
  const row = await db.prepare('SELECT * FROM certificates WHERE code = ?').get(code);
  if (!row) return res.status(404).json({ error: 'Certificate not found.' });
  if (!req.user.isAdmin && Number(row.user_id) !== Number(req.user.id)) {
    return res.status(404).json({ error: 'Certificate not found.' });
  }
  return res.json({ certificate: await certificatePayload(row) });
});

app.get('/api/certificates/:code/pdf', requireAuth, async (req, res) => {
  const code = optionalText(req.params.code, 40).toUpperCase();
  const row = await db.prepare('SELECT * FROM certificates WHERE code = ?').get(code);
  if (!row) return res.status(404).json({ error: 'Certificate not found.' });
  if (!req.user.isAdmin && Number(row.user_id) !== Number(req.user.id)) {
    return res.status(404).json({ error: 'Certificate not found.' });
  }

  const certificate = await certificatePayload(row);
  const issuedDate = certificate.issuedAt
    ? new Date(certificate.issuedAt).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'long',
        year: 'numeric'
      })
    : '';

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="certificate-${certificate.code}.pdf"`
  );

  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 48, compress: false });
  doc.pipe(res);

  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;
  doc.rect(36, 36, pageWidth - 72, pageHeight - 72).lineWidth(2).stroke('#1e3a8a');
  doc.rect(48, 48, pageWidth - 96, pageHeight - 96).lineWidth(0.5).stroke('#93c5fd');

  doc.fontSize(18).fillColor('#1e3a8a').text('Optical Community', 0, 86, { align: 'center' });
  doc.fontSize(30).fillColor('#111827').text('Certificate of Completion', 0, 126, { align: 'center' });
  doc.fontSize(13).fillColor('#4b5563').text('This certifies that', 0, 182, { align: 'center' });

  doc.fontSize(28).fillColor('#111827').text(certificate.recipientName, 0, 214, { align: 'center' });
  if (certificate.recipientRole) {
    doc.fontSize(13).fillColor('#4b5563').text(certificate.recipientRole, 0, 252, { align: 'center' });
  }

  doc.fontSize(14).fillColor('#111827').text(`has successfully completed the course`, 0, 292, { align: 'center' });
  doc.fontSize(20).fillColor('#1e3a8a').text(certificate.courseTitle, 0, 322, { align: 'center' });

  if (certificate.category) {
    doc.fontSize(12).fillColor('#4b5563').text(`Category: ${certificate.category}`, 0, 362, { align: 'center' });
  }
  doc.fontSize(12).fillColor('#4b5563').text(`Issued: ${issuedDate}`, 0, 384, { align: 'center' });
  doc.fontSize(12).fillColor('#4b5563').text(`Certificate code: ${certificate.code}`, 0, 406, { align: 'center' });

  doc.fontSize(10).fillColor('#6b7280').text(
    'Only the certificate owner and administrators can verify this certificate using the code above.',
    0,
    pageHeight - 92,
    { align: 'center' }
  );

  doc.end();
});

// ---------------------------------------------------------------------------
// Live classes
// ---------------------------------------------------------------------------

function liveClassSelect() {
  return `SELECT lc.*, u.name AS trainer_name, u.role AS trainer_role,
      u.profile_picture AS trainer_picture, u.is_blocked AS trainer_is_blocked,
      c.title AS course_title,
      (SELECT COUNT(*) FROM live_class_attendance a WHERE a.class_id = lc.id) AS attendee_count,
      (SELECT COUNT(*) FROM live_class_questions q WHERE q.class_id = lc.id AND q.answer IS NULL) AS open_question_count
    FROM live_classes lc
    JOIN users u ON u.id = lc.trainer_id
    LEFT JOIN courses c ON c.id = lc.course_id`;
}

async function liveClassForInteraction(id, viewer) {
  const row = await db
    .prepare(
      `SELECT lc.*, u.is_blocked AS trainer_is_blocked
       FROM live_classes lc
       JOIN users u ON u.id = lc.trainer_id
       WHERE lc.id = ?`
    )
    .get(id);
  if (!row || isBlockedTrainerContent(row.trainer_is_blocked, viewer)) return null;
  return row;
}

function publicLiveClass(row, viewer) {
  const startsAt = Date.parse(row.scheduled_at);
  const endsAt = startsAt + Number(row.duration_minutes || 60) * 60000;
  const now = Date.now();
  const isOwner = Boolean(viewer && viewer.id === row.trainer_id);
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    scheduledAt: row.scheduled_at,
    durationMinutes: Number(row.duration_minutes || 60),
    // Meeting URLs are returned only by the join endpoint after authorization.
    meetingUrl: '',
    recordingUrl: row.recording_url || '',
    status: row.status,
    courseId: row.course_id || null,
    courseTitle: row.course_title || '',
    isLive: row.status === 'live' || (row.status === 'scheduled' && now >= startsAt && now <= endsAt),
    isUpcoming: row.status === 'scheduled' && now < endsAt,
    attendeeCount: Number(row.attendee_count || 0),
    openQuestions: Number(row.open_question_count || 0),
    isOwner,
    canManage: Boolean(viewer && (isOwner || viewer.isAdmin)),
    createdAt: row.created_at,
    trainer: {
      id: row.trainer_id,
      name: row.trainer_name,
      role: row.trainer_role,
      roleLabel: roleLabel(row.trainer_role),
      profilePicture: row.trainer_picture || ''
    }
  };
}

app.get('/api/live-classes', requireAuth, async (req, res) => {
  const tab = optionalText(req.query.tab, 20);
  const params = {};
  let sql = liveClassSelect();
  const conditions = [];
  if (!req.user.isAdmin) {
    conditions.push('u.is_blocked = 0');
  }
  if (tab === 'mine') {
    conditions.push('lc.trainer_id = @me');
    params.me = req.user.id;
  } else if (tab === 'past') {
    conditions.push("(lc.status IN ('ended','cancelled') OR lc.scheduled_at < @cutoff)");
    params.cutoff = sqliteDateTime(-24 * 60 * 60 * 1000);
  } else {
    conditions.push("lc.status IN ('scheduled','live')");
  }
  sql += ` WHERE ${conditions.join(' AND ')} ORDER BY lc.scheduled_at ${tab === 'past' ? 'DESC' : 'ASC'} LIMIT 100`;
  const rows = await db.prepare(sql).all(params);
  return res.json({ classes: rows.map((row) => publicLiveClass(row, req.user)), canTeach: canTeach(req.user) });
});

app.post('/api/live-classes', requireAuth, async (req, res) => {
  if (!canTeach(req.user)) {
    return res.status(403).json({ error: 'Only trainers and administrators can schedule live classes.' });
  }
  const title = optionalText(req.body?.title, 140);
  const description = optionalText(req.body?.description, 3000);
  const scheduledAtRaw = optionalText(req.body?.scheduledAt, 40);
  const scheduledAt = Date.parse(scheduledAtRaw);
  const duration = Number.parseInt(req.body?.durationMinutes, 10) || 60;
  const courseId = Number.parseInt(req.body?.courseId, 10);
  let meetingUrl = normalizeHttpUrl(req.body?.meetingUrl);
  if (title.length < 3) return res.status(400).json({ error: 'Enter a class title.' });
  if (!Number.isFinite(scheduledAt)) {
    return res.status(400).json({ error: 'Choose a valid date and time for the class.' });
  }
  if (scheduledAt <= Date.now()) {
    return res.status(400).json({ error: 'Choose a future date and time for the class.' });
  }
  if (duration < 15 || duration > 480) {
    return res.status(400).json({ error: 'Choose a duration between 15 and 480 minutes.' });
  }
  let course = null;
  if (Number.isFinite(courseId)) {
    course = await db.prepare('SELECT * FROM courses WHERE id = ?').get(courseId);
    if (!course) return res.status(400).json({ error: 'Choose a valid course.' });
    if (course.user_id !== req.user.id && !req.user.isAdmin) {
      return res.status(403).json({ error: 'Only the course trainer can link this course.' });
    }
  }
  if (req.body?.meetingUrl && !meetingUrl) {
    return res.status(400).json({ error: 'Enter a valid http:// or https:// meeting link.' });
  }
  if (!meetingUrl) {
    meetingUrl = `https://meet.jit.si/OpticalCommunity${crypto.randomBytes(4).toString('hex')}`;
  }

  const result = await db
    .prepare(
      `INSERT INTO live_classes (trainer_id, course_id, title, description, scheduled_at, duration_minutes, meeting_url)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      req.user.id,
      course ? course.id : null,
      title,
      description || null,
      new Date(scheduledAt).toISOString(),
      duration,
      meetingUrl
    );
  const row = await db.prepare(`${liveClassSelect()} WHERE lc.id = ?`).get(result.lastInsertRowid);
  return res.status(201).json({ ok: true, liveClass: publicLiveClass(row, req.user) });
});

app.get('/api/live-classes/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const row = await db.prepare(`${liveClassSelect()} WHERE lc.id = ?`).get(id);
  if (!row || isBlockedTrainerContent(row.trainer_is_blocked, req.user)) {
    return res.status(404).json({ error: 'Live class not found.' });
  }
  const liveClass = publicLiveClass(row, req.user);
  const questions = (
    await db
      .prepare(
        `SELECT q.*, u.name AS asker_name, u.role AS asker_role, u.profile_picture AS asker_picture
         FROM live_class_questions q JOIN users u ON u.id = q.user_id
         WHERE q.class_id = ? ORDER BY q.id DESC LIMIT 100`
      )
      .all(id)
  ).map((question) => ({
      id: question.id,
      question: question.question,
      answer: question.answer || '',
      createdAt: question.created_at,
      answeredAt: question.answered_at,
      canAnswer: liveClass.canManage,
      asker: {
        id: question.user_id,
        name: question.asker_name,
        role: question.asker_role,
        roleLabel: roleLabel(question.asker_role),
        profilePicture: question.asker_picture || ''
      }
    }));
  const chat = (
    await db
      .prepare(
        `SELECT msg.*, u.name AS author_name, u.role AS author_role, u.profile_picture AS author_picture
         FROM live_class_messages msg JOIN users u ON u.id = msg.user_id
         WHERE msg.class_id = ? ORDER BY msg.id ASC LIMIT 200`
      )
      .all(id)
  ).map((message) => ({
      id: message.id,
      body: message.body,
      createdAt: message.created_at,
      mine: message.user_id === req.user.id,
      author: {
        id: message.user_id,
        name: message.author_name,
        roleLabel: roleLabel(message.author_role),
        profilePicture: message.author_picture || ''
      }
    }));
  const attending = Boolean(
    await db.prepare('SELECT 1 FROM live_class_attendance WHERE class_id = ? AND user_id = ?').get(id, req.user.id)
  );
  return res.json({
    liveClass,
    questions,
    chat,
    attending,
    canTeach: canTeach(req.user)
  });
});

app.patch('/api/live-classes/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const existing = await db.prepare('SELECT * FROM live_classes WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Live class not found.' });
  if (existing.trainer_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Only the trainer can manage this class.' });
  }
  const status = req.body?.status === undefined ? existing.status : optionalText(req.body.status, 20);
  if (!LIVE_STATUSES.includes(status)) return res.status(400).json({ error: 'Choose a valid class status.' });
  if (!canTransitionLiveClass(existing.status, status)) {
    return res.status(400).json({ error: 'Invalid live class status transition.' });
  }
  const recordingUrl =
    req.body?.recordingUrl === undefined ? existing.recording_url : normalizeHttpUrl(req.body.recordingUrl);
  if (req.body?.recordingUrl && !recordingUrl) {
    return res.status(400).json({ error: 'Enter a valid http:// or https:// recording link.' });
  }
  // Content edits apply to scheduled classes only. Status moves keep the existing rules.
  const hasEdits = ['title', 'description', 'scheduledAt', 'meetingUrl'].some(
    (key) => req.body?.[key] !== undefined
  );
  let title = existing.title;
  let description = existing.description;
  let scheduledAt = existing.scheduled_at;
  let meetingUrl = existing.meeting_url;
  if (hasEdits) {
    if (existing.status !== 'scheduled') {
      return res.status(400).json({ error: 'Only scheduled live classes can be edited.' });
    }
    if (req.body?.title !== undefined) title = optionalText(req.body.title, 140);
    if (req.body?.description !== undefined) {
      description = optionalText(req.body.description, 3000) || null;
    }
    if (req.body?.meetingUrl !== undefined) {
      const requestedUrl = optionalText(req.body.meetingUrl, 500);
      if (requestedUrl) {
        meetingUrl = normalizeHttpUrl(requestedUrl);
        if (!meetingUrl) {
          return res.status(400).json({ error: 'Enter a valid http:// or https:// meeting link.' });
        }
      }
    }
    if (req.body?.scheduledAt !== undefined) {
      const parsedDate = Date.parse(optionalText(req.body.scheduledAt, 40));
      if (!Number.isFinite(parsedDate)) {
        return res.status(400).json({ error: 'Choose a valid date and time for the class.' });
      }
      if (parsedDate <= Date.now()) {
        return res.status(400).json({ error: 'Choose a future date and time for the class.' });
      }
      scheduledAt = new Date(parsedDate).toISOString();
    }
    if (title.length < 3) return res.status(400).json({ error: 'Enter a class title.' });
  }
  await db
    .prepare(
      `UPDATE live_classes SET status = ?, recording_url = ?, title = ?, description = ?,
         scheduled_at = ?, meeting_url = ?, updated_at = ? WHERE id = ?`
    )
    .run(
      status,
      recordingUrl || null,
      title,
      description || null,
      scheduledAt,
      meetingUrl || null,
      new Date().toISOString(),
      id
    );
  const row = await db.prepare(`${liveClassSelect()} WHERE lc.id = ?`).get(id);
  return res.json({ ok: true, liveClass: publicLiveClass(row, req.user) });
});

app.post('/api/live-classes/:id/join', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const liveClass = await liveClassForInteraction(id, req.user);
  if (!liveClass) return res.status(404).json({ error: 'Live class not found.' });
  if (liveClass.status === 'cancelled') {
    return res.status(400).json({ error: 'This class was cancelled.' });
  }
  if (liveClass.status === 'ended') {
    return res.status(400).json({ error: 'This class has ended.' });
  }
  const isOwner = Number(liveClass.trainer_id) === Number(req.user.id);
  const isAdmin = Boolean(req.user.isAdmin);
  if (liveClass.course_id && !isOwner && !isAdmin) {
    const enrolled = await db
      .prepare('SELECT 1 FROM enrollments WHERE course_id = ? AND user_id = ?')
      .get(liveClass.course_id, req.user.id);
    if (!enrolled) {
      return res
        .status(403)
        .json({ error: 'Enrol in the linked course before joining this live class.' });
    }
  }
  await db.prepare('INSERT INTO live_class_attendance (class_id, user_id) VALUES (?, ?) ON CONFLICT (class_id, user_id) DO NOTHING').run(
    id,
    req.user.id
  );
  return res.json({ ok: true, meetingUrl: liveClass.meeting_url || '' });
});

app.post('/api/live-classes/:id/chat', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const liveClass = await liveClassForInteraction(id, req.user);
  if (!liveClass) return res.status(404).json({ error: 'Live class not found.' });
  if (liveClass.status === 'ended' || liveClass.status === 'cancelled') {
    return res.status(400).json({ error: 'This class has ended. The chat is closed.' });
  }
  const body = optionalText(req.body?.body, 1000);
  if (!body) return res.status(400).json({ error: 'Write a message first.' });
  await db.prepare('INSERT INTO live_class_messages (class_id, user_id, body) VALUES (?, ?, ?)').run(
    id,
    req.user.id,
    body
  );
  await db.prepare('INSERT INTO live_class_attendance (class_id, user_id) VALUES (?, ?) ON CONFLICT (class_id, user_id) DO NOTHING').run(
    id,
    req.user.id
  );
  return res.status(201).json({ ok: true });
});

app.post('/api/live-classes/:id/questions', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const liveClass = await liveClassForInteraction(id, req.user);
  if (!liveClass) return res.status(404).json({ error: 'Live class not found.' });
  if (liveClass.status === 'ended' || liveClass.status === 'cancelled') {
    return res.status(400).json({ error: 'This class has ended. Questions are closed.' });
  }
  const question = optionalText(req.body?.question, 1000);
  if (question.length < 5) return res.status(400).json({ error: 'Write your question in at least 5 characters.' });
  await db.prepare('INSERT INTO live_class_questions (class_id, user_id, question) VALUES (?, ?, ?)').run(
    id,
    req.user.id,
    question
  );
  createNotificationSafe(liveClass.trainer_id, {
    actorId: req.user.id,
    type: 'live_question',
    title: 'New question in your live class',
    body: question.slice(0, 160),
    link: `/live/${id}`
  });
  return res.status(201).json({ ok: true });
});

app.patch('/api/live-classes/:id/questions/:questionId', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const questionId = Number.parseInt(req.params.questionId, 10);
  const liveClass = await db.prepare('SELECT * FROM live_classes WHERE id = ?').get(id);
  if (!liveClass) return res.status(404).json({ error: 'Live class not found.' });
  if (liveClass.status === 'ended' || liveClass.status === 'cancelled') {
    return res.status(400).json({ error: 'This class has ended. Questions are closed.' });
  }
  if (liveClass.trainer_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Only the trainer can answer questions.' });
  }
  const question = await db
    .prepare('SELECT * FROM live_class_questions WHERE id = ? AND class_id = ?')
    .get(questionId, id);
  if (!question) return res.status(404).json({ error: 'Question not found.' });
  const answer = optionalText(req.body?.answer, 2000);
  if (!answer) return res.status(400).json({ error: 'Write an answer first.' });
  await db.prepare(
    'UPDATE live_class_questions SET answer = ?, answered_by = ?, answered_at = ? WHERE id = ?'
  ).run(answer, req.user.id, new Date().toISOString(), questionId);
  createNotificationSafe(question.user_id, {
    actorId: req.user.id,
    type: 'live_answer',
    title: 'Your question was answered',
    body: answer.slice(0, 160),
    link: `/live/${id}`
  });
  return res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Stories (24-hour photo/video)
// ---------------------------------------------------------------------------

const STORY_EXPIRY_MS = 24 * 60 * 60 * 1000;
const STORY_MEDIA_PREFIX = '/uploads/chat/';
const STORY_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/webm'
]);
// Cleanup is on by default in production. In other environments it stays
// opt-in so local and test runs do not delete data unless explicitly enabled.
const STORY_CLEANUP_ENABLED =
  process.env.STORY_CLEANUP_ENABLED === undefined
    ? IS_PRODUCTION
    : process.env.STORY_CLEANUP_ENABLED === 'true';
const STORY_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
let storyCleanupTimer = null;

function storyExpired(expiresAt) {
  if (!expiresAt) return true;
  const t = Date.parse(expiresAt);
  return !Number.isFinite(t) || t <= Date.now();
}

// One audience rule for story feeds, views, viewers and media downloads.
async function viewerCanSeeStory({ viewerId, viewerIsAdmin, authorId, authorIsPrivate, authorIsBlocked }) {
  if (authorIsBlocked) return false;
  if (viewerId === authorId || viewerIsAdmin) return true;
  if (!authorIsPrivate) return true;
  const connected = await db
    .prepare(
      "SELECT 1 FROM connections WHERE status = 'accepted' AND ((requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?))"
    )
    .get(viewerId, authorId, authorId, viewerId);
  return Boolean(connected);
}

// Remove a story media file only when no story, chat message or lesson material
// still points at it. Missing files are treated as already cleaned up.
async function removeStoryMediaIfUnused(mediaPath) {
  if (typeof mediaPath !== 'string' || !mediaPath.startsWith(STORY_MEDIA_PREFIX)) return false;
  const filename = mediaPath.slice(STORY_MEDIA_PREFIX.length);
  if (!/^[A-Za-z0-9._-]+$/.test(filename)) return false;
  const stillStory = await db.prepare('SELECT 1 AS used FROM stories WHERE media_path = ? LIMIT 1').get(mediaPath);
  if (stillStory) return false;
  const message = await db.prepare('SELECT 1 AS used FROM messages WHERE attachment_path = ? LIMIT 1').get(mediaPath);
  if (message) return false;
  const material = await db.prepare('SELECT 1 AS used FROM lessons WHERE material_path = ? LIMIT 1').get(mediaPath);
  if (material) return false;
  try {
    await storage.remove(`chat/${filename}`);
    return true;
  } catch {
    return false;
  }
}

let storyCleanupRunning = false;

// Deletes expired story rows and their unused media. Safe to run again: a
// second run finds no expired rows and ignores missing files.
async function cleanupExpiredStories(now = new Date()) {
  if (storyCleanupRunning) return { removed: 0 };
  storyCleanupRunning = true;
  let removed = 0;
  try {
    const rows = await db
      .prepare('SELECT id, media_path FROM stories WHERE expires_at <= ?')
      .all(now.toISOString());
    for (const row of rows) {
      try {
        await db.prepare('DELETE FROM stories WHERE id = ?').run(row.id);
        await removeStoryMediaIfUnused(row.media_path);
        removed += 1;
      } catch (error) {
        console.error(
          'Expired story cleanup failed for story',
          row.id,
          error && error.message ? error.message : error
        );
      }
    }
  } finally {
    storyCleanupRunning = false;
  }
  return { removed };
}

app.get('/api/stories', requireAuth, async (req, res) => {
  const now = new Date().toISOString();
  const rows = await db
    .prepare(
      `SELECT s.*, u.name AS author_name, u.profile_picture AS author_picture,
              u.is_private AS author_is_private, u.is_blocked AS author_is_blocked
       FROM stories s JOIN users u ON u.id = s.user_id
       WHERE u.is_blocked = 0 AND s.expires_at > ?
       ORDER BY s.created_at DESC LIMIT 200`
    )
    .all(now);
  const result = [];
  for (const row of rows) {
    const allowed = await viewerCanSeeStory({
      viewerId: req.user.id,
      viewerIsAdmin: Boolean(req.user.isAdmin),
      authorId: row.user_id,
      authorIsPrivate: Boolean(row.author_is_private),
      authorIsBlocked: Boolean(row.author_is_blocked)
    });
    if (!allowed) continue;
    const viewed = await db
      .prepare('SELECT 1 FROM story_views WHERE story_id = ? AND viewer_id = ?')
      .get(row.id, req.user.id);
    const rawViewCount = (
      await db.prepare('SELECT COUNT(*) AS c FROM story_views WHERE story_id = ?').get(row.id)
    ).c;
    const canSeeViewCount =
      req.user.id === row.user_id || Boolean(req.user.isAdmin);
    result.push({
      id: row.id,
      userId: row.user_id,
      authorName: row.author_name,
      authorPicture: row.author_picture || '',
      mediaPath: row.media_path,
      mediaType: row.media_type,
      caption: row.caption || '',
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      viewed: Boolean(viewed),
      viewCount: canSeeViewCount ? Number(rawViewCount || 0) : 0
    });
  }
  return res.json({ stories: result });
});

app.post('/api/stories', requireAuth, storyLimiter, async (req, res, next) => {
  try {
    const mediaInput = req.body?.media;
    if (typeof mediaInput !== 'string' || !mediaInput.startsWith('data:')) {
      return res.status(400).json({ error: 'Add a photo or short video.' });
    }
    // Check the declared type before saving so unsupported files never create
    // orphan files in storage.
    const mimeMatch = /^data:([^;,]+);base64,/i.exec(mediaInput);
    const declaredMime = mimeMatch ? mimeMatch[1].toLowerCase() : '';
    if (!STORY_MIMES.has(declaredMime)) {
      return res.status(400).json({
        error: 'Stories support JPEG, PNG and WebP images, and MP4 and WebM videos only.'
      });
    }
    const attachment = await saveAttachmentDataUrl(mediaInput, { name: req.body?.name || '' });
    if (attachment.type !== 'image' && attachment.type !== 'video') {
      await removeStoryMediaIfUnused(attachment.path);
      return res.status(400).json({ error: 'Stories support photos and short videos only.' });
    }
    const caption = optionalText(req.body?.caption, 300);
    const now = new Date();
    const expires = new Date(now.getTime() + STORY_EXPIRY_MS).toISOString();
    const result = await db
      .prepare(
        'INSERT INTO stories (user_id, media_path, media_type, caption, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(req.user.id, attachment.path, attachment.type, caption, now.toISOString(), expires);
    return res.status(201).json({
      ok: true,
      story: {
        id: result.lastInsertRowid,
        userId: req.user.id,
        mediaPath: attachment.path,
        mediaType: attachment.type,
        caption,
        createdAt: now.toISOString(),
        expiresAt: expires
      }
    });
  } catch (error) {
    if (error && Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ error: error.message });
    }
    return next(error);
  }
});

app.delete('/api/stories/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(404).json({ error: 'Story not found.' });
  const row = await db.prepare('SELECT * FROM stories WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Story not found.' });
  if (row.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'You can only delete your own stories.' });
  }
  await db.prepare('DELETE FROM stories WHERE id = ?').run(id);
  await removeStoryMediaIfUnused(row.media_path);
  return res.json({ ok: true });
});

app.post('/api/stories/:id/view', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(404).json({ error: 'Story not found.' });
  const row = await db
    .prepare(
      `SELECT s.id, s.user_id, s.expires_at, u.is_private, u.is_blocked
       FROM stories s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
    )
    .get(id);
  if (!row || storyExpired(row.expires_at)) return res.status(404).json({ error: 'Story not found.' });
  const allowed = await viewerCanSeeStory({
    viewerId: req.user.id,
    viewerIsAdmin: Boolean(req.user.isAdmin),
    authorId: row.user_id,
    authorIsPrivate: Boolean(row.is_private),
    authorIsBlocked: Boolean(row.is_blocked)
  });
  if (!allowed) return res.status(404).json({ error: 'Story not found.' });
  if (row.user_id === req.user.id) return res.json({ ok: true });
  await db
    .prepare(
      'INSERT INTO story_views (story_id, viewer_id) VALUES (?, ?) ON CONFLICT(story_id, viewer_id) DO NOTHING'
    )
    .run(id, req.user.id);
  return res.json({ ok: true });
});

app.get('/api/stories/:id/viewers', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(404).json({ error: 'Story not found.' });
  const row = await db.prepare('SELECT user_id, expires_at FROM stories WHERE id = ?').get(id);
  if (!row || storyExpired(row.expires_at)) return res.status(404).json({ error: 'Story not found.' });
  if (row.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Only the owner can see viewers.' });
  }
  const viewers = await db
    .prepare(
      `SELECT u.id, u.name, u.profile_picture, sv.viewed_at
       FROM story_views sv JOIN users u ON u.id = sv.viewer_id
       WHERE sv.story_id = ? ORDER BY sv.viewed_at DESC`
    )
    .all(id);
  return res.json({
    viewers: viewers.map((v) => ({
      id: v.id,
      name: v.name,
      profilePicture: v.profile_picture || '',
      viewedAt: v.viewed_at
    }))
  });
});

// ---------------------------------------------------------------------------
// Subscriptions and payments
// ---------------------------------------------------------------------------

async function subscriptionFor(userId) {
  const row = await db.prepare('SELECT * FROM subscriptions WHERE user_id = ?').get(userId);
  if (!row) {
    return {
      plan: 'free',
      planName: SUBSCRIPTION_PLANS.free.name,
      status: 'active',
      startedAt: null,
      expiresAt: null
    };
  }
  const plan = SUBSCRIPTION_PLANS[row.plan] || SUBSCRIPTION_PLANS.free;
  return {
    plan: row.plan,
    planName: plan.name,
    status: row.status,
    startedAt: row.started_at,
    expiresAt: row.expires_at
  };
}

function isActivePaidSubscription(subscription, now = Date.now()) {
  if (!subscription || subscription.status !== 'active') return false;
  const plan = SUBSCRIPTION_PLANS[subscription.plan];
  if (!plan || Number(plan.amount) <= 0) return false;
  if (!subscription.expires_at) return true;
  const expires = Date.parse(subscription.expires_at);
  return Number.isFinite(expires) && expires > now;
}

function publicPayment(row) {
  return {
    id: row.id,
    plan: row.plan,
    planName: (SUBSCRIPTION_PLANS[row.plan] || {}).name || row.plan,
    amount: Number(row.amount || 0),
    currency: row.currency,
    status: row.status,
    reference: row.reference || '',
    note: row.note || '',
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at || null,
    userName: row.user_name || '',
    userEmail: row.user_email || ''
  };
}

app.get('/api/plans', requireAuth, async (req, res) => {
  return res.json({
    plans: Object.values(SUBSCRIPTION_PLANS),
    currency: PLAN_CURRENCY,
    subscription: await subscriptionFor(req.user.id)
  });
});

app.get('/api/subscription', requireAuth, async (req, res) => {
  const payments = (
    await db
      .prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY id DESC LIMIT 20')
      .all(req.user.id)
  ).map(publicPayment);
  return res.json({
    subscription: await subscriptionFor(req.user.id),
    payments,
    plans: Object.values(SUBSCRIPTION_PLANS),
    currency: PLAN_CURRENCY
  });
});

app.post('/api/subscription/subscribe', requireAuth, async (req, res) => {
  const planId = optionalText(req.body?.plan, 20);
  const plan = SUBSCRIPTION_PLANS[planId];
  if (!plan) return res.status(400).json({ error: 'Choose a valid plan.' });
  const reference = optionalText(req.body?.reference, 120);
  const now = new Date().toISOString();

  if (plan.id === 'free') {
    await db.prepare(
      `INSERT INTO subscriptions (user_id, plan, status, started_at, updated_at)
       VALUES (?, 'free', 'active', ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET plan = 'free', status = 'active', updated_at = excluded.updated_at`
    ).run(req.user.id, now, now);
    return res.json({ ok: true, subscription: await subscriptionFor(req.user.id) });
  }

  const result = await db
    .prepare(
      `INSERT INTO payments (user_id, plan, amount, currency, status, reference, note)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`
    )
    .run(
      req.user.id,
      plan.id,
      plan.amount,
      PLAN_CURRENCY,
      reference || null,
      'Awaiting administrator confirmation.'
    );
  await db.prepare(
    `INSERT INTO subscriptions (user_id, plan, status, updated_at)
     VALUES (?, ?, 'pending', ?)
     ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, status = 'pending', updated_at = excluded.updated_at`
  ).run(req.user.id, plan.id, now);
  notifyAdmins({
    actorId: req.user.id,
    type: 'payment',
    title: 'New subscription payment pending',
    body: `${req.user.name} requested the ${plan.name} plan.`,
    link: '/admin?tab=payments'
  });
  return res.status(201).json({
    ok: true,
    message: 'Your payment request was recorded. An administrator will confirm it.',
    paymentId: result.lastInsertRowid,
    subscription: await subscriptionFor(req.user.id)
  });
});

// ---------------------------------------------------------------------------
// Admin API - every route is protected on the server, not just in the UI.
// ---------------------------------------------------------------------------

app.use('/api/admin', adminLimiter);
app.get('/api/admin/stats', requireAdmin, async (req, res) => {
  const count = async (sql, ...params) => (await db.prepare(sql).get(...params)).count;
  const nowMs = Date.now();
  const stats = {
    users: await count('SELECT COUNT(*) AS count FROM users'),
    activeUsers: await count('SELECT COUNT(*) AS count FROM users WHERE is_blocked = 0'),
    blockedUsers: await count('SELECT COUNT(*) AS count FROM users WHERE is_blocked = 1'),
    admins: await count('SELECT COUNT(*) AS count FROM users WHERE is_admin = 1'),
    posts: await count('SELECT COUNT(*) AS count FROM posts'),
    comments: await count('SELECT COUNT(*) AS count FROM post_comments'),
    jobs: await count('SELECT COUNT(*) AS count FROM jobs'),
    activeJobs: await count(
      `SELECT COUNT(*) AS count
       FROM jobs j
       JOIN users u ON u.id = j.user_id
       WHERE j.status = 'active'
         AND (j.deadline IS NULL OR j.deadline = '' OR j.deadline >= ?)
         AND u.is_blocked = 0
         AND (u.is_admin = 1 OR u.role IN (${Array.from(JOB_ELIGIBLE_ROLES).map(() => '?').join(', ')}))
         AND (u.is_admin = 1 OR NOT EXISTS (
           SELECT 1 FROM job_permissions jp
           WHERE jp.user_id = j.user_id
             AND jp.status IN (${HIDDEN_JOB_PERMISSION_STATUSES.map(() => '?').join(', ')})
         ))`,
      todayIso(),
      ...Array.from(JOB_ELIGIBLE_ROLES),
      ...HIDDEN_JOB_PERMISSION_STATUSES
    ),
    companies: await count("SELECT COUNT(*) AS count FROM users WHERE role = 'company'"),
    recruiters: await count("SELECT COUNT(*) AS count FROM users WHERE role = 'recruiter'"),
    trainingInstitutes: await count("SELECT COUNT(*) AS count FROM users WHERE role = 'trainer'"),
    pendingPermissions: await count(
      `SELECT COUNT(*) AS count
       FROM job_permissions jp
       JOIN users u ON u.id = jp.user_id
       WHERE jp.status = 'pending'
         AND u.role IN (${Array.from(ORG_ROLES)
           .map(() => '?')
           .join(', ')})`,
      ...Array.from(ORG_ROLES)
    ),
    pendingJobs: await count("SELECT COUNT(*) AS count FROM jobs WHERE status = 'pending'"),
    approvedPublishers: await count(
      `SELECT COUNT(*) AS count
       FROM job_permissions jp
       JOIN users u ON u.id = jp.user_id
       WHERE jp.status = 'approved'
         AND u.is_blocked = 0
         AND u.is_admin = 0
         AND u.role IN (${Array.from(ORG_ROLES)
           .map(() => '?')
           .join(', ')})`,
      ...Array.from(ORG_ROLES)
    ),
    openReports: await count("SELECT COUNT(*) AS count FROM reports WHERE status = 'open'"),
    connections: await count("SELECT COUNT(*) AS count FROM connections WHERE status = 'accepted'"),
    newUsers7d: await count(
      'SELECT COUNT(*) AS count FROM users WHERE created_at >= ?',
      sqliteDateTime(-7 * 24 * 60 * 60 * 1000)
    ),
    posts7d: await count(
      'SELECT COUNT(*) AS count FROM posts WHERE created_at >= ?',
      sqliteDateTime(-7 * 24 * 60 * 60 * 1000)
    ),
    applications: await count('SELECT COUNT(*) AS count FROM job_applications'),
    conversations: await count('SELECT COUNT(*) AS count FROM conversations'),
    messages: await count('SELECT COUNT(*) AS count FROM messages'),
    courses: await count('SELECT COUNT(*) AS count FROM courses'),
    publishedCourses: await count('SELECT COUNT(*) AS count FROM courses WHERE is_published = 1'),
    enrollments: await count('SELECT COUNT(*) AS count FROM enrollments'),
    certificates: await count('SELECT COUNT(*) AS count FROM certificates'),
    liveClasses: await count('SELECT COUNT(*) AS count FROM live_classes'),
    upcomingClasses: await count(
      "SELECT COUNT(*) AS count FROM live_classes WHERE status IN ('scheduled','live')"
    ),
    activeSubscriptions: (
      await db
        .prepare(
          "SELECT plan, status, expires_at FROM subscriptions WHERE status = 'active' AND plan <> 'free'"
        )
        .all()
    ).filter((row) => isActivePaidSubscription(row, nowMs)).length,
    pendingPayments: await count("SELECT COUNT(*) AS count FROM payments WHERE status = 'pending'"),
    revenue: (await db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE status = 'paid'").get()).total
  };
  const roles = (await db
    .prepare('SELECT role, COUNT(*) AS count FROM users GROUP BY role ORDER BY count DESC')
    .all()
  ).map((row) => ({ role: row.role, label: roleLabel(row.role), count: row.count }));
  stats.pendingApprovals =
    Number(stats.pendingPermissions || 0) + Number(stats.pendingJobs || 0) + Number(stats.openReports || 0);

  // Monthly series for the dashboard charts (last 6 months).
  const monthLabels = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    monthLabels.push(d.toISOString().slice(0, 7));
  }
  const monthNames = monthLabels.map((m) => {
    const d = new Date(m + '-01T00:00:00Z');
    return d.toLocaleString('en-US', { month: 'short' });
  });
  const usersByMonth = new Map(monthLabels.map((m) => [m, 0]));
  const allUsers = await db.prepare('SELECT created_at FROM users').all();
  for (const row of allUsers) {
    const m = String(row.created_at || '').slice(0, 7);
    if (usersByMonth.has(m)) usersByMonth.set(m, usersByMonth.get(m) + 1);
  }
  const paymentsByMonth = new Map(monthLabels.map((m) => [m, 0]));
  const allPayments = await db.prepare("SELECT amount, status, created_at FROM payments WHERE status = 'paid'").all();
  for (const row of allPayments) {
    const m = String(row.created_at || '').slice(0, 7);
    if (paymentsByMonth.has(m)) paymentsByMonth.set(m, paymentsByMonth.get(m) + Number(row.amount || 0));
  }
  const signups = monthLabels.map((m, i) => ({ month: monthNames[i], value: usersByMonth.get(m) }));
  const revenueSeries = monthLabels.map((m, i) => ({ month: monthNames[i], value: paymentsByMonth.get(m) }));

  const recentActions = await db
    .prepare(
      `SELECT a.*, u.name AS admin_name FROM admin_actions a
       LEFT JOIN users u ON u.id = a.admin_id
       ORDER BY a.id DESC LIMIT 8`
    )
    .all();
  return res.json({ stats, roles, recentActions, signups, revenueSeries });
});

app.get('/api/admin/activity', requireAdmin, async (req, res) => {
  const limit = positiveInt(req.query.limit, 50, 100);
  const before = Number.parseInt(req.query.before, 10);
  const action = optionalText(req.query.action, 40);
  const targetType = optionalText(req.query.targetType, 20);
  const userId = Number.parseInt(req.query.userId, 10);
  if (action && !ACTIVITY_ACTIONS.has(action)) {
    return res.status(400).json({ error: 'Unknown activity action.' });
  }
  if (targetType && !ACTIVITY_TARGET_TYPES.has(targetType)) {
    return res.status(400).json({ error: 'Unknown activity target type.' });
  }

  const params = [];
  let sql = activitySelect();
  sql += ' LEFT JOIN users u ON u.id = a.user_id WHERE 1 = 1';
  if (action) {
    sql += ' AND a.action = ?';
    params.push(action);
  }
  if (targetType) {
    sql += ' AND a.target_type = ?';
    params.push(targetType);
  }
  if (Number.isFinite(userId) && userId > 0) {
    sql += ' AND a.user_id = ?';
    params.push(userId);
  }
  if (Number.isFinite(before) && before > 0) {
    sql += ' AND a.id < ?';
    params.push(before);
  }
  sql += ' ORDER BY a.id DESC LIMIT ?';
  params.push(limit);

  const rows = await db.prepare(sql).all(...params);
  const users = new Map();
  for (const row of rows) {
    if (row.user_id !== null && !users.has(row.user_id)) {
      const user = await db
        .prepare('SELECT id, name, role, email FROM users WHERE id = ?')
        .get(row.user_id);
      users.set(row.user_id, user || null);
    }
  }
  return res.json({
    events: rows.map((row) => {
      const user = row.user_id === null ? null : users.get(row.user_id);
      return {
        ...publicActivity(row),
        user: user
          ? { id: user.id, name: user.name, role: user.role, roleLabel: roleLabel(user.role) }
          : null
      };
    }),
    nextBefore: rows.length === limit ? rows[rows.length - 1].id : null
  });
});

app.get('/api/admin/organizations', requireAdmin, async (req, res) => {
  const search = optionalText(req.query.search, 120);
  const role = optionalText(req.query.role, 40);
  const params = { today: todayIso() };
  // Organization Management lists every role that can request job publishing.
  // The roles come from ORG_ROLES so both the list and the filter stay in step.
  const orgRoles = Array.from(ORG_ROLES);
  const rolePlaceholders = orgRoles
    .map((orgRole, index) => {
      const key = `orgRole${index}`;
      params[key] = orgRole;
      return `@${key}`;
    })
    .join(', ');
  let sql = `SELECT u.id, u.name, u.email, u.phone, u.role, u.organization_name,
      u.company_size, u.founded, u.website, u.location, u.profile_picture,
      u.is_blocked, u.is_admin, u.created_at,
      jp.status AS permission_status, jp.job_limit, jp.note,
      jp.requested_at, jp.reviewed_at,
      (SELECT COUNT(*) FROM jobs j WHERE j.user_id = u.id) AS total_jobs,
      (SELECT COUNT(*) FROM jobs j WHERE j.user_id = u.id AND j.status = 'active'
        AND (j.deadline IS NULL OR j.deadline = '' OR j.deadline >= @today)) AS active_jobs,
      (SELECT COUNT(*) FROM courses c WHERE c.user_id = u.id) AS course_count
    FROM users u
    LEFT JOIN job_permissions jp ON jp.user_id = u.id
    WHERE u.role IN (${rolePlaceholders})`;
  if (ORG_ROLES.has(role)) {
    sql += ' AND u.role = @role';
    params.role = role;
  }
  if (search) {
    sql += ` AND (LOWER(u.name) LIKE LOWER(@query) OR LOWER(u.email) LIKE LOWER(@query)
      OR LOWER(u.organization_name) LIKE LOWER(@query))`;
    params.query = `%${search}%`;
  }
  sql += ' ORDER BY u.created_at DESC, u.id DESC LIMIT 300';
  let countSql = `SELECT COUNT(*) AS count
    FROM users u
    LEFT JOIN job_permissions jp ON jp.user_id = u.id
    WHERE u.role IN (${rolePlaceholders})`;
  if (ORG_ROLES.has(role)) {
    countSql += ' AND u.role = @role';
  }
  if (search) {
    countSql += ` AND (LOWER(u.name) LIKE LOWER(@query) OR LOWER(u.email) LIKE LOWER(@query)
      OR LOWER(u.organization_name) LIKE LOWER(@query))`;
  }
  const total = Number((await db.prepare(countSql).get(params)).count || 0);
  const organizations = (await db.prepare(sql).all(params)).map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    phone: decryptValue(row.phone) || '',
    role: row.role,
    roleLabel: roleLabel(row.role),
    organizationName: row.organization_name || '',
    companySize: row.company_size || '',
    founded: row.founded || '',
    website: row.website || '',
    location: row.location || '',
    profilePicture: row.profile_picture || '',
    isBlocked: Boolean(row.is_blocked),
    isAdmin: Boolean(row.is_admin),
    permissionStatus: row.permission_status || 'none',
    jobLimit: row.job_limit,
    note: row.note || '',
    requestedAt: row.requested_at || null,
    reviewedAt: row.reviewed_at || null,
    totalJobs: Number(row.total_jobs || 0),
    activeJobs: Number(row.active_jobs || 0),
    courseCount: Number(row.course_count || 0),
    createdAt: row.created_at
  }));
  return res.json({ organizations, total, truncated: total > 300 });
});

app.get('/api/admin/users', requireAdmin, async (req, res) => {
  const search = optionalText(req.query.search, 120);
  const role = optionalText(req.query.role, 40);
  const status = optionalText(req.query.status, 20);
  const params = {};
  let sql = `SELECT u.id, u.name, u.email, u.phone, u.role, u.is_admin, u.is_blocked,
      u.blocked_reason, u.created_at, u.organization_name, u.profile_picture,
      u.verified_profession, u.trainer_approved,
      jp.status AS permission_status, jp.job_limit,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id) AS post_count,
      (SELECT COUNT(*) FROM jobs j WHERE j.user_id = u.id) AS job_count
    FROM users u
    LEFT JOIN job_permissions jp ON jp.user_id = u.id
    WHERE 1 = 1`;
  if (search) {
    sql += ' AND (LOWER(u.name) LIKE LOWER(@query) OR LOWER(u.email) LIKE LOWER(@query) OR LOWER(u.organization_name) LIKE LOWER(@query))';
    params.query = `%${search}%`;
  }
  if (role && ALLOWED_ROLES.has(role)) {
    sql += ' AND u.role = @role';
    params.role = role;
  }
  if (status === 'blocked') sql += ' AND u.is_blocked = 1';
  else if (status === 'active') sql += ' AND u.is_blocked = 0';
  else if (status === 'admin') sql += ' AND u.is_admin = 1';
  sql += ' ORDER BY u.created_at DESC, u.id DESC LIMIT 500';
  const users = (await db.prepare(sql).all(params)).map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    phone: decryptValue(row.phone) || '',
    role: row.role,
    roleLabel: roleLabel(row.role),
    organizationName: row.organization_name || '',
    profilePicture: row.profile_picture || '',
    isAdmin: Boolean(row.is_admin),
    isBlocked: Boolean(row.is_blocked),
    verifiedProfession: row.verified_profession || '',
    verifiedProfessionLabel: row.verified_profession
      ? REGISTRATION.professionLabel(row.verified_profession)
      : '',
    trainerApproved: Boolean(row.trainer_approved),
    blockedReason: decryptValue(row.blocked_reason) || '',
    createdAt: row.created_at,
    permissionStatus: row.permission_status || 'none',
    jobLimit: row.job_limit,
    postCount: Number(row.post_count || 0),
    jobCount: Number(row.job_count || 0)
  }));
  return res.json({ users });
});

app.post('/api/admin/credentials', requireAdmin, async (req, res, next) => {
  try {
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const rawEmail = req.body?.email;
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const confirmPassword =
      typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';
    const fields = {};

    if (!currentPassword) fields.currentPassword = 'Enter your current password.';
    const email = normalizeEmail(rawEmail);
    if (!email) fields.email = 'Enter the administrator email address.';
    else if (email.length > 254 || !EMAIL_RE.test(email)) fields.email = 'Enter a valid email address.';

    if (newPassword) {
      if (newPassword.length < 8) fields.newPassword = 'Use at least 8 characters.';
      else if (Buffer.byteLength(newPassword, 'utf8') > 72) {
        fields.newPassword = 'Password is too long (maximum 72 bytes).';
      }
      if (newPassword !== confirmPassword) fields.confirmPassword = 'Passwords do not match.';
    }

    if (Object.keys(fields).length > 0) {
      return res.status(400).json({ error: 'Please correct the highlighted fields.', fields });
    }

    const account = await db
      .prepare('SELECT id, email, password_hash FROM users WHERE id = ?')
      .get(req.user.id);
    if (!account) return res.status(404).json({ error: 'Admin account not found.' });

    const matches = await bcrypt.compare(currentPassword, account.password_hash);
    if (!matches) {
      return res.status(400).json({
        error: 'Current password is incorrect.',
        fields: { currentPassword: 'Current password is incorrect.' }
      });
    }

    const duplicate = await db
      .prepare('SELECT id FROM users WHERE email = ? AND id != ?')
      .get(email, req.user.id);
    if (duplicate) {
      return res.status(409).json({
        error: 'That email address is already in use.',
        fields: { email: 'That email address is already in use.' }
      });
    }

    const updates = [];
    const values = [];
    if (email !== account.email) {
      updates.push('email = ?');
      values.push(email);
    }
    if (newPassword) {
      updates.push('password_hash = ?');
      values.push(await bcrypt.hash(newPassword, BCRYPT_ROUNDS));
    }
    if (updates.length === 0) {
      return res.status(400).json({ error: 'Enter a new email address or a new password.' });
    }
    updates.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(req.user.id);
    await db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);

    if (newPassword) {
      await db
        .prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?')
        .run(req.user.id, req.sessionId);
      realtime.closeUser(req.user.id, req.sessionId);
    }

    await logAdminAction(
      req,
      'admin.credentials',
      'user',
      req.user.id,
      'Updated administrator email and/or password'
    );

    const updated = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    return res.json({ ok: true, user: publicUser(updated) });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/admin/users/:id', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const action = optionalText(req.body?.action, 30);
  const target = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (id === req.user.id && ['block', 'suspend', 'revoke_admin'].includes(action)) {
    return res.status(400).json({ error: 'You cannot apply this action to your own admin account.' });
  }
  // Blocking or suspending another administrator could leave the application
  // with no usable admin account, so admin rights must be revoked first.
  if (target.is_admin && ['block', 'suspend'].includes(action)) {
    return res.status(400).json({ error: 'Revoke admin access before blocking this account.' });
  }

    const reason = optionalText(req.body?.reason, 300);
  const sideEffectFailures = [];
  const runSideEffect = async (name, fn) => {
    try {
      await fn();
    } catch (error) {
      console.error(
        `Admin user ${action || 'unknown'}: ${name} side effect failed:`,
        error && error.message ? error.message : error
      );
      sideEffectFailures.push(name);
    }
  };

  if (action === 'block' || action === 'suspend') {
    const requestedReason =
      reason ||
      (action === 'suspend'
        ? 'Account suspended by an administrator.'
        : 'Blocked by an administrator.');
    let isNoOp = false;
    // Re-check the current state inside the transaction so two concurrent
    // identical requests cannot both pass the check and both update state.
    try {
      await db.transaction(async (tx) => {
        const userLockSql =
          db.dialect === 'postgres'
            ? 'SELECT * FROM users WHERE id = ? FOR UPDATE'
            : 'SELECT * FROM users WHERE id = ?';
        const currentTarget = await tx.prepare(userLockSql).get(id);
        if (!currentTarget) throw new Error('User not found.');
        const storedReason = decryptValue(currentTarget.blocked_reason || '');
        const lastModeration = await tx.prepare(
          `SELECT action FROM admin_actions
           WHERE target_type = 'user' AND target_id = ?
             AND action IN ('user.block', 'user.suspend', 'user.unblock')
           ORDER BY id DESC LIMIT 1`
        ).get(id);
        const lastModerationAction = lastModeration ? lastModeration.action : null;
        const blockedByBlock =
          Boolean(currentTarget.is_blocked) && lastModerationAction === 'user.block';
        const blockedBySuspend =
          Boolean(currentTarget.is_blocked) && lastModerationAction === 'user.suspend';
        isNoOp =
          action === 'block'
            ? blockedByBlock && requestedReason === storedReason
            : blockedBySuspend && requestedReason === storedReason;
        if (isNoOp) return;
        await tx.prepare('UPDATE users SET is_blocked = 1, blocked_reason = ?, updated_at = ? WHERE id = ?').run(
          encryptValue(requestedReason),
          new Date().toISOString(),
          id
        );
        await logAdminAction(req, `user.${action}`, 'user', id, reason || `User ${action}ed`, tx);
      });
    } catch (error) {
      console.error(
        `Admin user ${action || 'unknown'}: state or audit transaction failed:`,
        error && error.message ? error.message : error
      );
      return res.status(500).json({ error: 'Could not update this account.' });
    }
    if (isNoOp) {
      const unchanged = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return res.json({
        ok: true,
        user: {
          id: unchanged.id,
          name: unchanged.name,
          isAdmin: Boolean(unchanged.is_admin),
          isBlocked: Boolean(unchanged.is_blocked),
          verifiedProfession: unchanged.verified_profession || '',
          verifiedProfessionLabel: unchanged.verified_profession
            ? REGISTRATION.professionLabel(unchanged.verified_profession)
            : '',
          trainerApproved: Boolean(unchanged.trainer_approved)
        },
        changed: false
      });
    }
    await runSideEffect('session_deletion', async () => {
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    });
    await runSideEffect('realtime_close', () => {
      realtime.closeUser(id);
    });
    await runSideEffect('notification', async () => {
      await createNotification(id, {
        actorId: req.user.id,
        type: 'moderation',
        title: action === 'suspend' ? 'Your account was suspended' : 'Your account was blocked',
        body: reason || 'Please contact the Optical Community administrator for more information.',
        link: '/'
      });
    });
    const updated = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    const response = {
      ok: true,
      user: {
        id: updated.id,
        name: updated.name,
        isAdmin: Boolean(updated.is_admin),
        isBlocked: Boolean(updated.is_blocked),
        verifiedProfession: updated.verified_profession || '',
        verifiedProfessionLabel: updated.verified_profession
          ? REGISTRATION.professionLabel(updated.verified_profession)
          : '',
        trainerApproved: Boolean(updated.trainer_approved)
      }
    };
    if (sideEffectFailures.length > 0) {
      response.partial = true;
      response.failedSideEffects = sideEffectFailures;
    }
    return res.json(response);
  } else if (action === 'unblock') {
    if (!target.is_blocked) {
      const unchanged = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return res.json({
        ok: true,
        user: {
          id: unchanged.id,
          name: unchanged.name,
          isAdmin: Boolean(unchanged.is_admin),
          isBlocked: Boolean(unchanged.is_blocked),
          verifiedProfession: unchanged.verified_profession || '',
          verifiedProfessionLabel: unchanged.verified_profession
            ? REGISTRATION.professionLabel(unchanged.verified_profession)
            : '',
          trainerApproved: Boolean(unchanged.trainer_approved)
        },
        changed: false
      });
    }
    await db.prepare('UPDATE users SET is_blocked = 0, blocked_reason = NULL, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      id
    );
    await runSideEffect('audit', async () => {
      await logAdminAction(req, 'user.unblock', 'user', id, 'Account restored');
    });
    await runSideEffect('notification', async () => {
      await createNotification(id, {
        actorId: req.user.id,
        type: 'moderation',
        title: 'Your account was restored',
        body: 'You can sign in to Optical Community again.',
        link: '/login'
      });
    });
  } else if (action === 'grant_admin') {
    if (target.is_admin) {
      const unchanged = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return res.json({
        ok: true,
        user: {
          id: unchanged.id,
          name: unchanged.name,
          isAdmin: Boolean(unchanged.is_admin),
          isBlocked: Boolean(unchanged.is_blocked),
          verifiedProfession: unchanged.verified_profession || '',
          verifiedProfessionLabel: unchanged.verified_profession
            ? REGISTRATION.professionLabel(unchanged.verified_profession)
            : '',
          trainerApproved: Boolean(unchanged.trainer_approved)
        },
        changed: false
      });
    }
    await db.prepare('UPDATE users SET is_admin = 1, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      id
    );
    await runSideEffect('session_deletion', async () => {
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    });
    await runSideEffect('realtime_close', () => {
      realtime.closeUser(id);
    });
    await runSideEffect('audit', async () => {
      await logAdminAction(req, 'user.grant_admin', 'user', id, `${target.name} granted admin access`);
    });
    await runSideEffect('notification', async () => {
      await createNotification(id, {
        actorId: req.user.id,
        type: 'admin',
        title: 'You now have administrator access',
        body: 'The Admin Dashboard is available in your account menu.',
        link: '/admin'
      });
    });
  } else if (action === 'revoke_admin') {
    if (!target.is_admin) {
      const unchanged = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return res.json({
        ok: true,
        user: {
          id: unchanged.id,
          name: unchanged.name,
          isAdmin: Boolean(unchanged.is_admin),
          isBlocked: Boolean(unchanged.is_blocked),
          verifiedProfession: unchanged.verified_profession || '',
          verifiedProfessionLabel: unchanged.verified_profession
            ? REGISTRATION.professionLabel(unchanged.verified_profession)
            : '',
          trainerApproved: Boolean(unchanged.trainer_approved)
        },
        changed: false
      });
    }
    await db.prepare('UPDATE users SET is_admin = 0, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      id
    );
    await runSideEffect('session_deletion', async () => {
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    });
    await runSideEffect('realtime_close', () => {
      realtime.closeUser(id);
    });
    await runSideEffect('audit', async () => {
      await logAdminAction(req, 'user.revoke_admin', 'user', id, `${target.name} lost admin access`);
    });
  } else if (action === 'verify_profession') {
    // The administrator can verify the declared profession or name a
    // different one. Membership of the profession list is checked again here.
    const profession = optionalText(req.body?.profession, 40) || target.eyeconnect_profession || '';
    if (!REGISTRATION.PROFESSION_BY_ID.has(profession)) {
      return res.status(400).json({
        error: 'Choose a valid profession to verify, or ask the member to set their profession first.'
      });
    }
    if (target.verified_profession === profession) {
      const unchanged = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return res.json({
        ok: true,
        user: {
          id: unchanged.id,
          name: unchanged.name,
          isAdmin: Boolean(unchanged.is_admin),
          isBlocked: Boolean(unchanged.is_blocked),
          verifiedProfession: unchanged.verified_profession || '',
          verifiedProfessionLabel: unchanged.verified_profession
            ? REGISTRATION.professionLabel(unchanged.verified_profession)
            : '',
          trainerApproved: Boolean(unchanged.trainer_approved)
        },
        changed: false
      });
    }
    const now = new Date().toISOString();
    await db.prepare(
      `UPDATE users SET verified_profession = ?, verified_profession_at = ?,
         verified_profession_by = ?, updated_at = ? WHERE id = ?`
    ).run(profession, now, req.user.id, now, id);
    await runSideEffect('audit', async () => {
      await logAdminAction(req, 'user.verify_profession', 'user', id, `${target.name}: ${profession}`);
    });
    await runSideEffect('notification', async () => {
      await createNotification(id, {
        actorId: req.user.id,
        type: 'verification',
        title: 'Your profession is verified',
        body: 'Your verified profession now counts for restricted job applications.',
        link: '/settings'
      });
    });
  } else if (action === 'unverify_profession') {
    if (!target.verified_profession) {
      const unchanged = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return res.json({
        ok: true,
        user: {
          id: unchanged.id,
          name: unchanged.name,
          isAdmin: Boolean(unchanged.is_admin),
          isBlocked: Boolean(unchanged.is_blocked),
          verifiedProfession: unchanged.verified_profession || '',
          verifiedProfessionLabel: unchanged.verified_profession
            ? REGISTRATION.professionLabel(unchanged.verified_profession)
            : '',
          trainerApproved: Boolean(unchanged.trainer_approved)
        },
        changed: false
      });
    }
    await db.prepare(
      `UPDATE users SET verified_profession = NULL, verified_profession_at = NULL,
         verified_profession_by = NULL, updated_at = ? WHERE id = ?`
    ).run(new Date().toISOString(), id);
    await runSideEffect('audit', async () => {
      await logAdminAction(req, 'user.unverify_profession', 'user', id, `${target.name}: verification removed`);
    });
  } else if (action === 'approve_trainer') {
    if (!TRAINER_ROLES.has(target.role)) {
      return res.status(400).json({ error: 'Only trainer or recruiter accounts can receive course and live-class approval.' });
    }
    if (target.trainer_approved) {
      const unchanged = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return res.json({
        ok: true,
        user: {
          id: unchanged.id,
          name: unchanged.name,
          isAdmin: Boolean(unchanged.is_admin),
          isBlocked: Boolean(unchanged.is_blocked),
          verifiedProfession: unchanged.verified_profession || '',
          verifiedProfessionLabel: unchanged.verified_profession
            ? REGISTRATION.professionLabel(unchanged.verified_profession)
            : '',
          trainerApproved: Boolean(unchanged.trainer_approved)
        },
        changed: false
      });
    }
    const now = new Date().toISOString();
    await db.prepare(
      `UPDATE users SET trainer_approved = 1, trainer_approved_at = ?,
         trainer_approved_by = ?, updated_at = ? WHERE id = ?`
    ).run(now, req.user.id, now, id);
    await runSideEffect('audit', async () => {
      await logAdminAction(req, 'user.approve_trainer', 'user', id, `${target.name}: trainer approved`);
    });
    await runSideEffect('notification', async () => {
      await createNotification(id, {
        actorId: req.user.id,
        type: 'verification',
        title: 'Your trainer access is approved',
        body: 'You can now create courses and live classes.',
        link: '/learning'
      });
    });
  } else if (action === 'revoke_trainer') {
    if (!target.trainer_approved) {
      const unchanged = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return res.json({
        ok: true,
        user: {
          id: unchanged.id,
          name: unchanged.name,
          isAdmin: Boolean(unchanged.is_admin),
          isBlocked: Boolean(unchanged.is_blocked),
          verifiedProfession: unchanged.verified_profession || '',
          verifiedProfessionLabel: unchanged.verified_profession
            ? REGISTRATION.professionLabel(unchanged.verified_profession)
            : '',
          trainerApproved: Boolean(unchanged.trainer_approved)
        },
        changed: false
      });
    }
    await db.prepare(
      `UPDATE users SET trainer_approved = 0, trainer_approved_at = NULL,
         trainer_approved_by = NULL, updated_at = ? WHERE id = ?`
    ).run(new Date().toISOString(), id);
    await runSideEffect('audit', async () => {
      await logAdminAction(req, 'user.revoke_trainer', 'user', id, `${target.name}: trainer approval removed`);
    });
  } else {
    return res.status(400).json({ error: 'Choose a valid admin action.' });
  }

  const updated = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  const response = {
    ok: true,
    user: {
      id: updated.id,
      name: updated.name,
      isAdmin: Boolean(updated.is_admin),
      isBlocked: Boolean(updated.is_blocked),
      verifiedProfession: updated.verified_profession || '',
      verifiedProfessionLabel: updated.verified_profession
        ? REGISTRATION.professionLabel(updated.verified_profession)
        : '',
      trainerApproved: Boolean(updated.trainer_approved)
    }
  };
  if (sideEffectFailures.length > 0) {
    response.partial = true;
    response.failedSideEffects = sideEffectFailures;
  }
  return res.json(response);
});

app.get('/api/admin/job-permissions', requireAdmin, async (req, res) => {
  const status = optionalText(req.query.status, 20);
  const params = { today: todayIso() };
  let sql = `SELECT jp.*, u.name, u.email, u.role, u.organization_name, u.is_blocked,
      (SELECT COUNT(*) FROM jobs j WHERE j.user_id = u.id AND j.status = 'active'
        AND (j.deadline IS NULL OR j.deadline = '' OR j.deadline >= @today)) AS active_count,
      reviewer.name AS reviewer_name
    FROM job_permissions jp
    JOIN users u ON u.id = jp.user_id
    LEFT JOIN users reviewer ON reviewer.id = jp.reviewed_by
    WHERE 1 = 1`;
  if (['pending', 'approved', 'rejected', 'revoked', 'suspended'].includes(status)) {
    sql += ' AND jp.status = @status';
    params.status = status;
  }
  sql += ' ORDER BY jp.requested_at DESC, jp.id DESC LIMIT 300';
  const requests = (await db.prepare(sql).all(params)).map((row) => ({
    userId: row.user_id,
    name: row.name,
    email: row.email,
    role: row.role,
    roleLabel: roleLabel(row.role),
    organizationName: row.organization_name || '',
    status: row.status,
    jobLimit: row.job_limit,
    note: row.note || '',
    requestedAt: row.requested_at,
    reviewedAt: row.reviewed_at,
    reviewerName: row.reviewer_name || '',
    activeCount: Number(row.active_count || 0),
    isBlocked: Boolean(row.is_blocked)
  }));
  return res.json({ requests });
});

app.patch('/api/admin/job-permissions/:userId', requireAdmin, async (req, res) => {
  const userId = Number.parseInt(req.params.userId, 10);
  const action = optionalText(req.body?.action, 20);
  const target = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (!JOB_ELIGIBLE_ROLES.has(target.role) && !target.is_admin) {
    return res.status(400).json({
      error: 'Only Optical Companies, Trainers, Recruiters and Optical Shop Owners can be approved to publish jobs.'
    });
  }
  const statusMap = {
    approve: 'approved',
    reject: 'rejected',
    revoke: 'revoked',
    suspend: 'suspended'
  };
  const status = statusMap[action];
  if (!status) return res.status(400).json({ error: 'Choose a valid permission decision.' });
  if (target.is_blocked && action === 'approve') {
    return res.status(400).json({ error: 'Unblock this account before approving job publishing.' });
  }

  const sideEffectFailures = [];
  const runSideEffect = async (name, fn) => {
    try {
      await fn();
    } catch (error) {
      console.error(
        `Admin job permission ${action || 'unknown'}: ${name} side effect failed:`,
        error && error.message ? error.message : error
      );
      sideEffectFailures.push(name);
    }
  };

  const jobLimitProvided = req.body?.jobLimit !== undefined;
  let parsedJobLimit = null;
  if (jobLimitProvided) {
    const raw = req.body.jobLimit;
    if (raw === null || raw === '') {
      parsedJobLimit = null;
    } else {
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return res.status(400).json({ error: 'The job limit must be zero or a positive number.' });
      }
      parsedJobLimit = parsed;
    }
  }

  const existing = await getJobPermission(userId);
  let currentExisting = existing;
  let transitionError = null;
  let isNoOp = false;
  let jobLimit = existing ? existing.job_limit : null;
  const now = new Date().toISOString();
  const label = status === 'approved' ? 'approved' : status === 'rejected' ? 'not approved' : status;
  // Re-check the current permission inside the transaction so two concurrent
  // identical requests cannot both pass the checks and both update state.
  try {
    await db.transaction(async (tx) => {
      const userLockSql =
        db.dialect === 'postgres'
          ? 'SELECT * FROM users WHERE id = ? FOR UPDATE'
          : 'SELECT * FROM users WHERE id = ?';
      const currentUser = await tx.prepare(userLockSql).get(userId);
      if (!currentUser) {
        transitionError = { status: 404, error: 'User not found.' };
        return;
      }
      currentExisting = await tx.prepare('SELECT * FROM job_permissions WHERE user_id = ?').get(userId);
      const currentStatus = currentExisting ? currentExisting.status : 'none';
      const transitions = JOB_PERMISSION_TRANSITIONS[currentStatus] || [];
      if (!transitions.includes(action)) {
        transitionError = {
          status: 400,
          error:
            currentStatus === 'none'
              ? 'This account has no job publishing record to update.'
              : `A job publishing permission that is ${currentStatus} cannot be changed to ${status}.`
        };
        return;
      }
      let hasPriorApproval = currentStatus === 'approved';
      if (!hasPriorApproval && currentExisting) {
        const priorApproval = await tx
          .prepare(
            `SELECT 1 FROM admin_actions
             WHERE action = 'job_permission.approve' AND target_type = 'user' AND target_id = ?
             LIMIT 1`
          )
          .get(userId);
        hasPriorApproval = Boolean(priorApproval) || currentExisting.job_limit !== null;
      }
      if (action === 'approve' && jobLimitProvided) {
        jobLimit = parsedJobLimit;
      } else if (action === 'approve' && !hasPriorApproval) {
        // Approving a first-time publisher without an explicit limit applies the
        // default. Reapprovals preserve the stored limit, including NULL unlimited.
        jobLimit = 5;
      } else {
        jobLimit = currentExisting ? currentExisting.job_limit : null;
      }

      // Repeating an approval with the same effective limit is a no-op.
      if (
        action === 'approve' &&
        currentStatus === 'approved' &&
        jobLimit === (currentExisting ? currentExisting.job_limit : null)
      ) {
        isNoOp = true;
        return;
      }

      if (currentExisting) {
        await tx.prepare(
          `UPDATE job_permissions SET status = ?, job_limit = ?, reviewed_at = ?, reviewed_by = ?
           WHERE user_id = ?`
        ).run(status, jobLimit, now, req.user.id, userId);
      } else {
        await tx.prepare(
          `INSERT INTO job_permissions (user_id, status, job_limit, reviewed_at, reviewed_by)
           VALUES (?, ?, ?, ?, ?)`
        ).run(userId, status, jobLimit, now, req.user.id);
      }
      await logAdminAction(req, `job_permission.${action}`, 'user', userId, `${target.name}: ${label}`, tx);
    });
  } catch (error) {
    console.error(
      `Admin job permission ${action || 'unknown'}: state or audit transaction failed:`,
      error && error.message ? error.message : error
    );
    return res.status(500).json({ error: 'Could not update this permission.' });
  }
  if (transitionError) {
    return res.status(transitionError.status).json({ error: transitionError.error });
  }
  if (isNoOp) {
    return res.json({ ok: true, permission: await permissionPayload(userId), status, changed: false });
  }

  if (status === 'revoked' || status === 'suspended' || status === 'rejected') {
    // Close live posts and withdraw anything still awaiting review so a member
    // without approved permission cannot keep or publish a visible job. The
    // application records stay in place.
    await runSideEffect('job_closure', async () => {
      await db.prepare(
        `UPDATE jobs SET status = 'closed', updated_at = ?
         WHERE user_id = ? AND status IN ('active','pending')`
      ).run(now, userId);
    });
  }

  await runSideEffect('notification', async () => {
    await createNotification(userId, {
      actorId: req.user.id,
      type: 'job_decision',
      title: `Your job publishing access was ${label}`,
      body:
        status === 'approved'
          ? `You can now publish jobs. ${jobLimit === null ? 'Your account has unlimited active job posts.' : `Your active job limit is ${jobLimit}.`}`
          : 'Contact the platform administrator if you need more information.',
      link: '/jobs'
    });
  });

  const response = { ok: true, permission: await permissionPayload(userId), status };
  if (sideEffectFailures.length > 0) {
    response.partial = true;
    response.failedSideEffects = sideEffectFailures;
  }
  return res.json(response);
});

app.get('/api/admin/jobs', requireAdmin, async (req, res) => {
  const search = optionalText(req.query.search, 120);
  const status = optionalText(req.query.status, 20);
  const params = {};
  let sql = `${jobSelect()} WHERE 1 = 1`;
  if (['active', 'closed', 'removed', 'pending'].includes(status)) {
    sql += ' AND j.status = @status';
    params.status = status;
  }
  if (search) {
    sql += ' AND (LOWER(j.title) LIKE LOWER(@query) OR LOWER(j.company_name) LIKE LOWER(@query))';
    params.query = `%${search}%`;
  }
  sql += ' ORDER BY j.id DESC LIMIT 300';
  const rows = await db.prepare(sql).all(params);
  return res.json({ jobs: rows.map((row) => publicJob(row, req.user)) });
});

app.patch('/api/admin/jobs/:id', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const action = optionalText(req.body?.action, 20);
  const job = await db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!job) return res.status(404).json({ error: 'Job not found.' });
  const statusMap = {
    remove: 'removed',
    close: 'closed',
    restore: 'active',
    approve: 'active',
    reject: 'closed'
  };
  const status = statusMap[action];
  if (!status) return res.status(400).json({ error: 'Choose a valid job moderation action.' });

  await db.prepare('UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?').run(
    status,
    new Date().toISOString(),
    id
  );
  logAdminActionSafe(req, `job.${action}`, 'job', id, `${job.title}`);
  const titles = {
    remove: 'Your job post was removed',
    close: 'Your job post was closed',
    restore: 'Your job post was restored',
    approve: 'Your job post was approved and is now live',
    reject: 'Your job post was not approved'
  };
  createNotificationSafe(job.user_id, {
    actorId: req.user.id,
    type: 'job_decision',
    title: titles[action],
    body: `“${job.title}” was reviewed by a platform administrator.`,
    link: action === 'remove' || action === 'reject' ? '/jobs' : `/jobs/${id}`
  });
  const row = await db.prepare(`${jobSelect()} WHERE j.id = ?`).get(id);
  return res.json({ ok: true, job: publicJob(row, req.user) });
});

app.get('/api/admin/reports', requireAdmin, async (req, res) => {
  const status = optionalText(req.query.status, 20);
  const params = {};
  let sql = `SELECT r.*, u.name AS reporter_name, u.email AS reporter_email,
      reviewer.name AS reviewer_name
    FROM reports r
    JOIN users u ON u.id = r.reporter_id
    LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
    WHERE 1 = 1`;
  if (['open', 'reviewed', 'dismissed'].includes(status)) {
    sql += ' AND r.status = @status';
    params.status = status;
  }
  sql += ' ORDER BY r.id DESC LIMIT 200';
  const reports = (await db.prepare(sql).all(params)).map((row) => ({
    id: row.id,
    reporterId: row.reporter_id,
    reporterName: row.reporter_name,
    reporterEmail: row.reporter_email,
    targetType: row.target_type,
    targetId: row.target_id,
    reason: row.reason,
    status: row.status,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    reviewerName: row.reviewer_name || ''
  }));
  return res.json({ reports });
});

app.patch('/api/admin/reports/:id', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const action = optionalText(req.body?.action, 20);
  const report = await db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
  if (!report) return res.status(404).json({ error: 'Report not found.' });
  if (!['resolve', 'dismiss'].includes(action)) {
    return res.status(400).json({ error: 'Choose a valid report decision.' });
  }
  await db.prepare('UPDATE reports SET status = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?').run(
    action === 'resolve' ? 'reviewed' : 'dismissed',
    new Date().toISOString(),
    req.user.id,
    id
  );
  logAdminActionSafe(req, `report.${action}`, report.target_type, report.target_id, report.reason);
  createNotificationSafe(report.reporter_id, {
    actorId: req.user.id,
    type: 'report',
    title: 'Your report was reviewed',
    body: 'Thank you for helping keep Optical Community professional.',
    link: '/notifications'
  });
  return res.json({ ok: true });
});

app.get('/api/admin/actions', requireAdmin, async (req, res) => {
  const actions = (await db
    .prepare(
      `SELECT a.*, u.name AS admin_name FROM admin_actions a
       LEFT JOIN users u ON u.id = a.admin_id
       ORDER BY a.id DESC LIMIT 300`
    )
    .all()
  ).map((row) => ({
      id: row.id,
      adminId: row.admin_id,
      adminName: row.admin_name || 'System',
      action: row.action,
      targetType: row.target_type || '',
      targetId: row.target_id,
      details: row.details || '',
      createdAt: row.created_at
    }));
  return res.json({ actions });
});

// ---------------------------------------------------------------------------
// Admin learning, live class and billing management
// ---------------------------------------------------------------------------

app.get('/api/admin/courses', requireAdmin, async (req, res) => {
  const search = optionalText(req.query.search, 120);
  const params = {};
  let sql = courseSelect();
  if (search) {
    sql += ' WHERE LOWER(c.title) LIKE LOWER(@query) OR LOWER(c.category) LIKE LOWER(@query)';
    params.query = `%${search}%`;
  }
  sql += ' ORDER BY c.id DESC LIMIT 200';
  const rows = await db.prepare(sql).all(params);
  return res.json({ courses: await Promise.all(rows.map((row) => publicCourse(row, req.user))) });
});

app.patch('/api/admin/courses/:id', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const course = await db.prepare('SELECT * FROM courses WHERE id = ?').get(id);
  if (!course) return res.status(404).json({ error: 'Course not found.' });
  const action = optionalText(req.body?.action, 20);
  if (!['publish', 'unpublish'].includes(action)) {
    return res.status(400).json({ error: 'Choose a valid course action.' });
  }
  const published = action === 'publish' ? 1 : 0;
  await db.prepare('UPDATE courses SET is_published = ?, updated_at = ? WHERE id = ?').run(
    published,
    new Date().toISOString(),
    id
  );
  logAdminActionSafe(req, `course.${action}`, 'course', id, course.title);
  if (course.user_id !== req.user.id) {
    createNotificationSafe(course.user_id, {
      actorId: req.user.id,
      type: 'course_decision',
      title: action === 'publish' ? 'Your course was published' : 'Your course was unpublished',
      body: course.title,
      link: `/learning/${id}`
    });
  }
  const row = await db.prepare(`${courseSelect()} WHERE c.id = ?`).get(id);
  return res.json({ ok: true, course: await publicCourse(row, req.user) });
});

app.get('/api/admin/live-classes', requireAdmin, async (req, res) => {
  const rows = await db
    .prepare(`${liveClassSelect()} ORDER BY lc.scheduled_at DESC LIMIT 200`)
    .all();
  return res.json({ classes: rows.map((row) => publicLiveClass(row, req.user)) });
});

app.patch('/api/admin/live-classes/:id', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const liveClass = await db.prepare('SELECT * FROM live_classes WHERE id = ?').get(id);
  if (!liveClass) return res.status(404).json({ error: 'Live class not found.' });
  const action = optionalText(req.body?.action, 20);
  const statusMap = { end: 'ended', cancel: 'cancelled' };
  const status = statusMap[action];
  if (!status) return res.status(400).json({ error: 'Choose a valid class action.' });
  if (!canTransitionLiveClass(liveClass.status, status)) {
    return res.status(400).json({ error: 'Invalid live class status transition.' });
  }
  await db.prepare('UPDATE live_classes SET status = ?, updated_at = ? WHERE id = ?').run(
    status,
    new Date().toISOString(),
    id
  );
  logAdminActionSafe(req, `live_class.${action}`, 'live_class', id, liveClass.title);
  createNotificationSafe(liveClass.trainer_id, {
    actorId: req.user.id,
    type: 'live_decision',
    title: action === 'cancel' ? 'Your live class was cancelled' : 'Your live class was ended',
    body: liveClass.title,
    link: `/live/${id}`
  });
  const row = await db.prepare(`${liveClassSelect()} WHERE lc.id = ?`).get(id);
  return res.json({ ok: true, liveClass: publicLiveClass(row, req.user) });
});

app.get('/api/admin/payments', requireAdmin, async (req, res) => {
  const status = optionalText(req.query.status, 20);
  const params = {};
  let sql = `SELECT p.*, u.name AS user_name, u.email AS user_email
    FROM payments p JOIN users u ON u.id = p.user_id WHERE 1 = 1`;
  if (['pending', 'paid', 'refunded', 'failed'].includes(status)) {
    sql += ' AND p.status = @status';
    params.status = status;
  }
  sql += ' ORDER BY p.id DESC LIMIT 300';
  const payments = (await db.prepare(sql).all(params)).map(publicPayment);
  return res.json({ payments, currency: PLAN_CURRENCY });
});

app.patch('/api/admin/payments/:id', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const payment = await db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
  if (!payment) return res.status(404).json({ error: 'Payment not found.' });
  const action = optionalText(req.body?.action, 20);
  const statusMap = { mark_paid: 'paid', refund: 'refunded', fail: 'failed' };
  const status = statusMap[action];
  if (!status) return res.status(400).json({ error: 'Choose a valid payment action.' });

  const now = new Date();
  await db.prepare('UPDATE payments SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(
    status,
    req.user.id,
    now.toISOString(),
    id
  );

  if (status === 'paid') {
    const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await db.prepare(
      `INSERT INTO subscriptions (user_id, plan, status, started_at, expires_at, updated_at)
       VALUES (?, ?, 'active', ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, status = 'active',
         started_at = excluded.started_at, expires_at = excluded.expires_at, updated_at = excluded.updated_at`
    ).run(payment.user_id, payment.plan, now.toISOString(), expires, now.toISOString());
    createNotification(payment.user_id, {
      actorId: req.user.id,
      type: 'subscription',
      title: 'Your subscription is active',
      body: `${(SUBSCRIPTION_PLANS[payment.plan] || {}).name || payment.plan} is active until ${expires.slice(0, 10)}.`,
      link: '/learning?tab=membership'
    });
  } else if (status === 'refunded') {
    await db.prepare(
      "UPDATE subscriptions SET status = 'cancelled', updated_at = ? WHERE user_id = ? AND plan = ?"
    ).run(now.toISOString(), payment.user_id, payment.plan);
    createNotification(payment.user_id, {
      actorId: req.user.id,
      type: 'subscription',
      title: 'Your subscription payment was refunded',
      body: 'Contact the administrator if you have questions.',
      link: '/learning?tab=membership'
    });
  }
  logAdminAction(req, `payment.${action}`, 'payment', id, `${payment.plan}: ${status}`);
  return res.json({ ok: true, status });
});

app.get('/api/admin/subscriptions', requireAdmin, async (req, res) => {
  const rows = await db
    .prepare(
      `SELECT s.*, u.name AS user_name, u.email AS user_email,
        (SELECT COUNT(*) FROM payments p WHERE p.user_id = s.user_id AND p.status = 'paid') AS paid_count
       FROM subscriptions s JOIN users u ON u.id = s.user_id
       ORDER BY s.id DESC LIMIT 300`
    )
    .all();
  return res.json({
    subscriptions: rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      userEmail: row.user_email,
      plan: row.plan,
      planName: (SUBSCRIPTION_PLANS[row.plan] || {}).name || row.plan,
      status: row.status,
      startedAt: row.started_at,
      expiresAt: row.expires_at,
      paidCount: Number(row.paid_count || 0)
    })),
    currency: PLAN_CURRENCY
  });
});

app.patch('/api/admin/subscriptions/:id', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const subscription = await db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id);
  if (!subscription) return res.status(404).json({ error: 'Subscription not found.' });
  const action = optionalText(req.body?.action, 20);
  if (!['cancel', 'activate'].includes(action)) {
    return res.status(400).json({ error: 'Choose a valid subscription action.' });
  }
  const now = new Date();
  if (action === 'activate') {
    const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await db.prepare(
      `UPDATE subscriptions SET status = 'active', started_at = ?, expires_at = ?, updated_at = ? WHERE id = ?`
    ).run(now.toISOString(), expires, now.toISOString(), id);
  } else {
    await db.prepare("UPDATE subscriptions SET status = 'cancelled', updated_at = ? WHERE id = ?").run(
      now.toISOString(),
      id
    );
  }
  logAdminAction(req, `subscription.${action}`, 'subscription', id, subscription.plan);
  createNotification(subscription.user_id, {
    actorId: req.user.id,
    type: 'subscription',
    title: action === 'activate' ? 'Your subscription was activated' : 'Your subscription was cancelled',
    body: 'An administrator updated your membership.',
    link: '/learning?tab=membership'
  });
  return res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// EyeConnect registration and directory API
// ---------------------------------------------------------------------------

// Registration options are configurable data, so professions and
// qualifications can change without an app update.
app.get('/api/registration/options', async (req, res) => {
  res.set('Cache-Control', 'public, max-age=60');
  const options = await getRegistrationOptions();
  return res.json(options);
});

// Searchable professionals directory. Private contact details are never
// included; only professional profile data is returned.
app.get('/api/directory', requireAuth, async (req, res, next) => {
  try {
    const where = [
      'u.is_blocked = 0',
      "COALESCE(u.is_admin, 0) = 0",
      "(u.eyeconnect_profession IS NOT NULL OR u.role IN ('optician', 'trainer', 'recruiter', 'professional', 'employer'))"
    ];
    const params = [];
    const visibilitySql =
      "(COALESCE(u.is_private, 0) = 0 OR u.id = ? OR ? = 1 OR EXISTS (" +
      "SELECT 1 FROM connections c WHERE c.status = 'accepted' AND (" +
      "(c.requester_id = u.id AND c.receiver_id = ?) OR " +
      "(c.receiver_id = u.id AND c.requester_id = ?))))";
    const visibilityParams = () => [
      req.user.id,
      req.user.isAdmin ? 1 : 0,
      req.user.id,
      req.user.id
    ];

    const profession = safeText(req.query.profession, 40);
    if (profession) {
      where.push(`(${visibilitySql}) AND u.eyeconnect_profession = ?`);
      params.push(...visibilityParams(), profession);
    }

    const qualification = safeText(req.query.qualification, 120);
    if (qualification) {
      where.push(`(${visibilitySql}) AND u.eyeconnect_qualifications LIKE ?`);
      params.push(...visibilityParams(), `%${JSON.stringify(qualification)}%`);
    }

    const workplace = safeText(req.query.workplaceType, 40);
    if (workplace) {
      where.push(`(${visibilitySql}) AND u.eyeconnect_workplace_type = ?`);
      params.push(...visibilityParams(), workplace);
    }

    const state = safeText(req.query.state, 80);
    if (state) {
      where.push(`(${visibilitySql}) AND COALESCE(u.eyeconnect_work_state, u.eyeconnect_state) = ?`);
      params.push(...visibilityParams(), state);
    }

    const district = safeText(req.query.district, 80);
    if (district) {
      where.push(`(${visibilitySql}) AND COALESCE(u.eyeconnect_work_district, u.eyeconnect_district) = ?`);
      params.push(...visibilityParams(), district);
    }

    const city = safeText(req.query.city, 80);
    if (city) {
      where.push(`(${visibilitySql}) AND COALESCE(u.eyeconnect_work_city, u.eyeconnect_city) = ?`);
      params.push(...visibilityParams(), city);
    }

    const search = safeText(req.query.q, 120);
    if (search) {
      where.push(
        `(LOWER(u.name) LIKE LOWER(?) OR ((${visibilitySql}) AND (LOWER(COALESCE(u.eyeconnect_work_city, u.eyeconnect_city)) LIKE LOWER(?) OR LOWER(COALESCE(u.eyeconnect_work_district, u.eyeconnect_district)) LIKE LOWER(?))))`
      );
      const pattern = `%${search}%`;
      params.push(pattern, ...visibilityParams(), pattern, pattern);
    }

    const parseLimit = (value) => {
      const parsed = Number.parseInt(value, 10);
      if (!Number.isFinite(parsed) || parsed <= 0) return 60;
      return Math.min(parsed, 100);
    };
    const parseOffset = (value) => {
      const parsed = Number.parseInt(value, 10);
      if (!Number.isFinite(parsed) || parsed < 0) return 0;
      return Math.min(parsed, 100000);
    };
    const limit = parseLimit(req.query.limit);
    const offset = parseOffset(req.query.offset);

    const totalRow = await db
      .prepare(`SELECT COUNT(*) AS count FROM users u WHERE ${where.join(' AND ')}`)
      .get(...params);
    const total = Number(totalRow?.count || 0);

    const rows = await db
      .prepare(
        `SELECT u.id, u.name, u.role, u.profile_picture, u.eyeconnect_profession,
                u.eyeconnect_qualifications, u.eyeconnect_qualification_other,
                u.eyeconnect_workplace_type, u.eyeconnect_work_name,
                u.eyeconnect_work_state, u.eyeconnect_work_district, u.eyeconnect_work_city,
                u.eyeconnect_state, u.eyeconnect_district, u.eyeconnect_city,
                u.is_private
         FROM users u
         WHERE ${where.join(' AND ')}
         ORDER BY u.name ASC, u.id ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    const results = [];
    for (const row of rows) {
      const professional = professionalProfile(row);
      const canViewFull =
        row.id === req.user.id ||
        Boolean(req.user.isAdmin) ||
        !Boolean(row.is_private) ||
        (await isConnected(req.user.id, row.id));
      results.push({
        id: row.id,
        name: row.name,
        role: row.role,
        profilePicture: canViewFull ? (row.profile_picture || '') : '',
        profession: canViewFull ? professional.profession : '',
        professionLabel: canViewFull ? professional.professionLabel : '',
        qualifications: canViewFull ? professional.qualifications : [],
        workplaceLabel: canViewFull ? professional.workplaceLabel : '',
        organizationName: canViewFull ? professional.organizationName : '',
        city: canViewFull ? professional.workCity || professional.city || '' : '',
        district: canViewFull ? professional.workDistrict || professional.district || '' : '',
        state: canViewFull ? professional.workState || professional.state || '' : '',
        isSelf: row.id === req.user.id,
        relation: await relationStatus(req.user.id, row.id)
      });
    }

    return res.json({
      total,
      limit,
      offset,
      results
    });
  } catch (error) {
    return next(error);
  }
});

// Admin-managed registration options (professions, qualifications, workplace types).
app.get('/api/admin/registration-options', requireAdmin, async (req, res) => {
  const options = await getRegistrationOptions();
  return res.json(options);
});

app.put('/api/admin/registration-options', requireAdmin, async (req, res) => {
  const body = req.body || {};
  const professions = Array.isArray(body.professions) ? body.professions : null;
  if (!professions) {
    return res.status(400).json({ error: 'professions must be an array.' });
  }
  const cleaned = professions
    .map((item) => ({
      id: String(item && item.id ? item.id : '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_'),
      label: String(item && item.label ? item.label : '').trim(),
      role: String(item && item.role ? item.role : 'professional').trim(),
      qualifications: Array.isArray(item && item.qualifications)
        ? item.qualifications.map((q) => String(q).trim()).filter(Boolean)
        : []
    }))
    .filter((item) => item.id && item.label);
  const payload = {
    professions: cleaned,
    workplaceTypes: Array.isArray(body.workplaceTypes) ? body.workplaceTypes : (await getRegistrationOptions()).workplaceTypes,
    experienceLevels: Array.isArray(body.experienceLevels) ? body.experienceLevels : (await getRegistrationOptions()).experienceLevels,
    states: Array.isArray(body.states) ? body.states : (await getRegistrationOptions()).states
  };
  const value = JSON.stringify(payload);
  const existing = await db.prepare('SELECT name FROM app_metadata WHERE name = ?').get('registration_options');
  if (existing) {
    await db.prepare('UPDATE app_metadata SET value = ? WHERE name = ?').run(value, 'registration_options');
  } else {
    await db.prepare('INSERT INTO app_metadata (name, value) VALUES (?, ?)').run('registration_options', value);
  }
  await logAdminAction(req, 'options.update', 'registration_options', null, `Updated ${cleaned.length} professions`);
  return res.json(payload);
});

app.use('/api', async (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

const publicDir = PUBLIC_DIR;
const dashboardFile = path.join(__dirname, 'views', 'dashboard.html');
const appShellFile = path.join(__dirname, 'views', 'app.html');

// The original signed-in dashboard is preserved exactly as it was. The new
// community, network, jobs and admin screens are additional pages, reached from
// links on that dashboard.
function sendDashboard(req, res) {
  res.set('Cache-Control', 'no-store');
  return res.sendFile(dashboardFile);
}

// Every additional authenticated screen is delivered by the server only after
// the session has been checked. The shell is outside `public`, so it cannot be
// fetched as a static file by a logged-out visitor.
function sendAppShell(req, res) {
  res.set('Cache-Control', 'no-store');
  return res.sendFile(appShellFile);
}

// The community home is the dashboard: every signed-in user lands on the
// feed with the post composer and floating create-post button. /dashboard
// keeps its URL (bookmarks, old links, login redirect) but serves the shell.
app.get('/dashboard', requireAuthPage, sendAppShell);

// EyeConnect professionals directory (members only).
app.get('/directory', requireAuthPage, (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.sendFile(path.join(publicDir, 'directory.html'));
});

app.get(
  [
    '/home',
    '/network',
    '/jobs',
    '/jobs/:id',
    '/create',
    '/notifications',
    '/profile',
    '/profile/:id',
    '/organization',
    '/organization/:id',
    '/settings',
    '/messages',
    '/learning',
    '/learning/:id',
    '/live',
    '/live/:id',
    '/certificate/:code',
    '/applications'
  ],
  requireAuthPage,
  sendAppShell
);

app.get('/admin', requireAdminPage, sendAppShell);
app.get('/admin/:tab', requireAdminPage, sendAppShell);

// Private uploads are served only after authentication and ownership checks.
// Public static access to /uploads is intentionally disabled.
app.get('/uploads/:folder/:filename', requireAuth, async (req, res, next) => {
  try {
    const folder = String(req.params.folder || '');
    const filename = String(req.params.filename || '');
    if (!['avatars', 'posts', 'chat'].includes(folder) || !/^[A-Za-z0-9._-]+$/.test(filename)) {
      return res.status(404).end();
    }

    const relativePath = `/uploads/${folder}/${filename}`;
    let audioType = '';
    let storedName = filename;

    if (folder === 'avatars') {
      const owner = await db
        .prepare('SELECT id, is_private, is_blocked FROM users WHERE profile_picture = ?')
        .get(relativePath);
      if (!owner) return res.status(404).end();
      const isOwner = owner.id === req.user.id;
      const isAdmin = Boolean(req.user.isAdmin);
      if (owner.is_blocked && !isOwner && !isAdmin) return res.status(404).end();
      if (
        owner.is_private &&
        !isOwner &&
        !isAdmin &&
        !(await isConnected(req.user.id, owner.id))
      ) {
        return res.status(404).end();
      }
    } else if (folder === 'posts') {
      const post = await db.prepare('SELECT id FROM posts WHERE image_path = ?').get(relativePath);
      if (!post) return res.status(404).end();
    } else {
      const message = await db.prepare(
        `SELECT m.id, m.attachment_type, m.attachment_name
         FROM messages m
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
         WHERE m.attachment_path = ? AND cm.user_id = ?`
      ).get(relativePath, req.user.id);
      if (!message) {
        // Lesson materials use the same chat/ key prefix. Allow the course
        // owner, enrolled learners and administrators to download them.
        // Materials from blocked trainers stay hidden from members.
        const material = await db
          .prepare(
            `SELECT l.id, l.material_name
             FROM lessons l
             JOIN courses c ON c.id = l.course_id
             JOIN users u ON u.id = c.user_id
             LEFT JOIN enrollments e ON e.course_id = c.id AND e.user_id = ?
             WHERE l.material_path = ?
               AND (c.user_id = ? OR e.id IS NOT NULL OR ? = 1)
               AND (u.is_blocked = 0 OR ? = 1)`
          )
          .get(
            req.user.id,
            relativePath,
            req.user.id,
            req.user.isAdmin ? 1 : 0,
            req.user.isAdmin ? 1 : 0
          );
        if (material) {
          if (material.material_name) storedName = material.material_name;
        } else {
          // Stories share the chat/ key prefix. Use the same expiry and
          // audience rules as the Stories API. Unauthorized requests get the
          // same empty 404 as missing files.
          const story = await db
            .prepare(
              `SELECT s.user_id, s.expires_at, u.is_private, u.is_blocked
               FROM stories s JOIN users u ON u.id = s.user_id
               WHERE s.media_path = ? LIMIT 1`
            )
            .get(relativePath);
          if (!story || storyExpired(story.expires_at)) return res.status(404).end();
          const allowed = await viewerCanSeeStory({
            viewerId: req.user.id,
            viewerIsAdmin: Boolean(req.user.isAdmin),
            authorId: story.user_id,
            authorIsPrivate: Boolean(story.is_private),
            authorIsBlocked: Boolean(story.is_blocked)
          });
          if (!allowed) return res.status(404).end();
        }
      } else {
        if (message.attachment_name) storedName = message.attachment_name;
        if (String(message.attachment_type) === 'audio') {
          // Audio WebM and video WebM share the .webm extension, so the message
          // row decides the content type for audio attachments.
          audioType =
            AUDIO_CONTENT_TYPES[path.extname(filename).slice(1).toLowerCase()] || '';
        }
      }
    }

    const object = await storage.get(`${folder}/${filename}`);
    if (!object) return res.status(404).end();
    const contentType =
      audioType || storage.contentTypeFor(filename) || object.contentType || 'application/octet-stream';
    const wantsDownload = req.query.download === '1' || req.query.download === 'true';
    return sendPrivateUpload(
      req,
      res,
      object.buffer,
      contentType,
      wantsDownload ? storedName : ''
    );
  } catch (error) {
    return next(error);
  }
});

// The standalone admin-panel is a static design prototype with no real data.
// Keep it administrator-only so it is never mistaken for a public console; the
// real administration UI is the protected /admin app.
app.use(
  '/admin-panel',
  asyncHandler(requireAdminPage),
  express.static(path.join(publicDir, 'admin-panel'), {
    extensions: ['html'],
    index: 'index.html',
    maxAge: 0,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    }
  })
);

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

function safeLogText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9._-]+/gi, '[redacted]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/apikey[=:]\s*[A-Za-z0-9._~+/=-]+/gi, 'apikey=[redacted]')
    .replace(/data:image\/[^\s]+/gi, '[image]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid request body.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  // Log only the route, the error status and a short, sanitised message.
  // Request bodies, headers, credentials and user data are never logged.
  const rawStatus = Number(err && (err.status || err.statusCode));
  const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
  const name = safeLogText(err && err.name) || 'Error';
  const code = /^[A-Za-z0-9_.-]{1,40}$/.test(String((err && err.code) || '')) ? String(err.code) : '';
  const message =
    safeLogText(err && err.safeMessage) ||
    (status < 500 ? safeLogText(err && err.message) : '');
  console.error(
    `[${new Date().toISOString()}] ${req.method} ${req.path}: status=${status} ${name}` +
      (code ? ` code=${code}` : '') +
      (message ? ` - ${message}` : '')
  );
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

let server;
if (require.main === module) {
  (async () => {
    try {
      await db.init();
      const keyCheck = await encryptionHealth.ensureKeyCheck(db, encryptionKey);
      if (!keyCheck.ok) {
        if (IS_PRODUCTION) {
          console.error(
            'Encryption key check failed. The configured APP_ENCRYPTION_KEY cannot read existing encrypted data. Refusing to start.'
          );
          process.exit(1);
        }
        console.warn(
          'Encryption key check failed. Encrypted data cannot be read with the configured key. Startup encryption and phone-hash backfill are skipped until the key is corrected.'
        );
      } else {
        await encryptExistingSensitiveData();
        await backfillPhoneHashes();
      }
    } catch (error) {
      console.error("Database initialisation failed:", error && error.message ? error.message : 'unknown error');
      process.exit(1);
    }

    // Expired-story cleanup runs at startup and periodically when enabled.
    // Set STORY_CLEANUP_ENABLED=false to disable it in any environment.
    if (STORY_CLEANUP_ENABLED) {
      try {
        await cleanupExpiredStories();
      } catch {
        console.error('Expired story cleanup failed.');
      }
      storyCleanupTimer = setInterval(() => {
        cleanupExpiredStories().catch(() => {
          console.error('Expired story cleanup failed.');
        });
      }, STORY_CLEANUP_INTERVAL_MS);
      if (typeof storyCleanupTimer.unref === 'function') storyCleanupTimer.unref();
    }

    server = app.listen(PORT, () => {
      console.log(`Optical Community is running at http://localhost:${PORT}`);
      console.log(`Environment: ${IS_PRODUCTION ? "production" : "development"}`);
      console.log(`Database: ${db.dialect || 'sqlite'}${db.databaseFile ? ` (${db.databaseFile})` : ''}`);
      console.log(`Upload storage: ${storage.driver}`);
    });

    const shutdown = () => {
      clearInterval(realtimeSessionCheck);
      if (storyCleanupTimer) clearInterval(storyCleanupTimer);
      realtime.stopHeartbeat();
      realtime.closeAll();
      const finish = async () => {
        try {
          await db.close?.();
        } finally {
          process.exit(0);
        }
      };
      if (server) server.close(finish);
      else finish();
      setTimeout(() => process.exit(1), 5000).unref();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  })();
}

module.exports = { app, server };
