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
const REGISTRATION = require('./config/registration-options');

const app = express();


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

const JOB_ELIGIBLE_ROLES = new Set(['company', 'trainer', 'recruiter']);
const ORG_ROLES = new Set(['company', 'shop_owner', 'trainer', 'recruiter']);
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
const APPLICATION_STATUSES = ['submitted', 'shortlisted', 'accepted', 'rejected'];

// Course authoring and live teaching are limited to trainers and administrators.
const TRAINER_ROLES = new Set(['trainer']);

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
  if (!MOBILE_ORIGINS.has(parsedOrigin)) return next();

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

// State-changing requests must be JSON and same-origin. Combined with the
// SameSite=Lax session cookie this blocks common CSRF and form-based attacks.
app.use(async (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  // Only body-bearing requests must be JSON. A bodyless DELETE (for example
  // removing a post or connection) is legitimate and has no content type.
  const contentLength = Number.parseInt(req.headers['content-length'] || '0', 10);
  const hasBody = contentLength > 0 || Boolean(req.headers['transfer-encoding']);
  if (hasBody && !req.is('application/json')) {
    return res.status(415).json({ error: 'This endpoint accepts JSON requests only.' });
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

    if (!allowedOrigins.has(parsedOrigin) && !isLoopbackDevelopmentOrigin && !isMobileOrigin) {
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
  max: 120,
  message: 'Too many administrative requests. Please try again later.'
});

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

// ---------------------------------------------------------------------------
// Encryption at rest for sensitive free-text fields (phone numbers, block
// reasons). Passwords are never encrypted with this key: they are one-way
// bcrypt hashes. Email stays searchable because it is the login identifier.
// ---------------------------------------------------------------------------
const ENCRYPTION_PREFIX = 'enc:v1:';
let encryptionKey = null;
let encryptionWarningShown = false;

(function loadEncryptionKey() {
  const raw = String(process.env.APP_ENCRYPTION_KEY || '').trim();
  if (!raw) return;
  let key = null;
  try {
    key = /^[a-f0-9]{64}$/i.test(raw)
      ? Buffer.from(raw, 'hex')
      : Buffer.from(raw, 'base64');
  } catch {
    key = null;
  }
  if (!key || key.length !== 32) {
    console.warn(
      'APP_ENCRYPTION_KEY must be 32 bytes as 64 hex characters or base64; field encryption is disabled.'
    );
    return;
  }
  encryptionKey = key;
})();

function isEncryptedValue(value) {
  return typeof value === 'string' && value.startsWith(ENCRYPTION_PREFIX);
}

function encryptValue(value) {
  if (value === null || value === undefined) return value;
  const text = String(value);
  if (!text || !encryptionKey || isEncryptedValue(text)) return text;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENCRYPTION_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptValue(value) {
  if (value === null || value === undefined) return value;
  const text = String(value);
  if (!isEncryptedValue(text)) return text;
  if (!encryptionKey) {
    if (!encryptionWarningShown) {
      console.warn('Encrypted data found but APP_ENCRYPTION_KEY is not configured.');
      encryptionWarningShown = true;
    }
    return '';
  }
  const parts = text.slice(ENCRYPTION_PREFIX.length).split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const payload = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(payload), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

async function encryptExistingSensitiveData() {
  if (!encryptionKey) return;
  const targets = [
    { table: 'users', columns: ['phone', 'blocked_reason'] },
    { table: 'jobs', columns: ['contact_phone'] }
  ];
  for (const target of targets) {
    for (const column of target.columns) {
      const rows = await db
        .prepare(
          `SELECT id, ${column} AS value FROM ${target.table} WHERE ${column} IS NOT NULL AND ${column} NOT LIKE ?`
        )
        .all(`${ENCRYPTION_PREFIX}%`);
      for (const row of rows) {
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

function digitsOf(value) {
  return String(value || '').replace(/\D/g, '');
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

// One-way lookup value for mobile-number sign-in. The phone number itself stays
// encrypted; this HMAC only lets the server confirm an exact match.
function phoneLookupHash(phone) {
  const digits = digitsOf(phone);
  if (!digits) return null;
  const secret = encryptionKey || crypto.createHash('sha256').update(String(process.env.APP_ENCRYPTION_KEY || 'eyeconnect-phone-lookup')).digest();
  return crypto.createHmac('sha256', secret).update(digits).digest('hex');
}

// A member may type the same mobile number with a country code, a leading zero
// or neither. Every common form is checked, so the number always finds the
// account that was created with a different form of the same number.
function phoneLookupHashes(phone) {
  const digits = digitsOf(phone);
  if (!digits) return [];
  const local = digits.replace(/^0+/, '');
  const forms = new Set([digits, local]);
  if (local.length === 10) forms.add(`91${local}`);
  if (local.length === 12 && local.startsWith('91')) forms.add(local.slice(2));
  return [...forms].filter(Boolean).map((form) => phoneLookupHash(form));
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
    isOrganization: ORG_ROLES.has(row.role),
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
function publicProfile(row, viewer) {
  const base = publicUser(row);
  const isSelf = Boolean(viewer && viewer.id === row.id);
  const isAdmin = Boolean(viewer && viewer.isAdmin);
  const profile = {
    ...base,
    email: isSelf || isAdmin ? base.email : '',
    phone: isSelf || isAdmin ? base.phone : '',
    connectionCount: Number(row.connection_count || 0),
    postCount: Number(row.post_count || 0)
  };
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
  return JOB_ELIGIBLE_ROLES.has(role);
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
  }
};

async function saveAttachmentDataUrl(value, { name = '' } = {}) {
  const invalid = (message, status = 400) => {
    const error = new Error(message);
    error.status = status;
    return error;
  };
  if (typeof value !== 'string' || !value.startsWith('data:')) {
    throw invalid('Choose a valid image, document or video.');
  }
  const match = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(value);
  if (!match) throw invalid('Choose a valid image, document or video.');

  const mime = match[1].toLowerCase();
  const kind = Object.keys(ATTACHMENT_KINDS).find((key) =>
    Object.prototype.hasOwnProperty.call(ATTACHMENT_KINDS[key].extensions, mime)
  );
  if (!kind) {
    throw invalid('Supported files: JPEG, PNG, WebP, PDF, Word, text, ZIP, MP4 and WebM.');
  }

  const spec = ATTACHMENT_KINDS[kind];
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) throw invalid('The selected file is empty.');
  if (buffer.length > spec.max) {
    throw invalid(`This file is too large. The limit is ${Math.round(spec.max / (1024 * 1024))} MB.`, 413);
  }

  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng = buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG';
  const isWebp =
    buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  const isPdf = buffer.toString('ascii', 0, 4) === '%PDF';
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  const isMp4 = buffer.toString('ascii', 4, 8) === 'ftyp';
  const isWebm = buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;

  const matchesKind =
    (kind === 'image' && (isJpeg || isPng || isWebp)) ||
    (kind === 'document' && (isPdf || isZip || mime === 'text/plain')) ||
    (kind === 'video' && (isMp4 || isWebm));
  if (!matchesKind) {
    throw invalid('The file content does not match its type.');
  }

  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${spec.extensions[mime]}`;
  const key = `chat/${filename}`;
  await storage.put(key, buffer, mime);
  return {
    path: `/uploads/${key}`,
    type: kind,
    name: safeText(name, 160) || `attachment.${spec.extensions[mime]}`
  };
}

function removeUpload(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath.startsWith('/uploads/')) return;
  const key = relativePath.slice('/uploads/'.length);
  storage.remove(key).catch(() => {});
}

async function createNotification(userId, { actorId = null, type, title, body = '', link = '' }) {
  if (!userId || Number(userId) === Number(actorId)) return;
  await db.prepare(
    `INSERT INTO notifications (user_id, actor_id, type, title, body, link)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(userId, actorId || null, type, safeText(title, 200), optionalText(body, 500), optionalText(link, 300));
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

async function logAdminAction(req, action, targetType = null, targetId = null, details = '') {
  await db.prepare(
    `INSERT INTO admin_actions (admin_id, action, target_type, target_id, details)
     VALUES (?, ?, ?, ?, ?)`
  ).run(req.user.id, action, targetType, targetId, optionalText(details, 1000));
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

function publicJob(row, viewer) {
  const permissionStatus = row.owner_permission_status || '';
  const verified = Boolean(row.owner_is_admin) || permissionStatus === 'approved';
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
      u.is_admin AS author_is_admin,
      (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) AS like_count,
      (SELECT COUNT(*) FROM post_comments c WHERE c.post_id = p.id) AS comment_count,
      (SELECT COUNT(*) FROM post_shares s WHERE s.post_id = p.id) AS share_count,
      EXISTS(SELECT 1 FROM post_likes l WHERE l.post_id = p.id AND l.user_id = ?) AS liked_by_me
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE u.is_blocked = 0`;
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

function sessionCookieOptions(remember) {
  return {
    httpOnly: true,
    secure: IS_PRODUCTION,
    sameSite: 'lax',
    path: '/',
    maxAge: remember ? REMEMBER_DURATION_MS : SESSION_DURATION_MS
  };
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
  if (!REGISTERABLE_ROLES.has(role) && professional.values.eyeconnect_profession) {
    const selected = REGISTRATION.PROFESSION_BY_ID.get(professional.values.eyeconnect_profession);
    if (selected) role = selected.role;
  }
  if (!REGISTERABLE_ROLES.has(role)) {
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
    setSessionCookie(res, session);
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
    for (const token of sessionTokensForRequest(req)) {
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token));
    }
    clearSessionCookie(res);
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/health', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ ok: true });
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
      if (!REGISTERABLE_ROLES.has(role)) errors.role = 'Choose a valid professional role.';
      else updates.role = role;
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
    return res.json({ ok: true, message: 'Your password has been updated.' });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/profile/logout-all', requireAuth, async (req, res, next) => {
  try {
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
    clearSessionCookie(res);
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/users/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(404).json({ error: 'Profile not found.' });
  const row = getProfileRow(id);
  if (!row || (row.is_blocked && id !== req.user.id && !req.user.isAdmin)) {
    return res.status(404).json({ error: 'Profile not found.' });
  }
  return res.json({
    user: publicProfile(row, req.user),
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

  const params = [req.user.id];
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
  const row = await db.prepare(`${postSelect(req.user.id)} AND p.id = ?`).get(req.user.id, id);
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
    const row = await db
      .prepare(`${postSelect(req.user.id)} AND p.id = ?`)
      .get(req.user.id, result.lastInsertRowid);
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

    const row = await db.prepare(`${postSelect(req.user.id)} AND p.id = ?`).get(req.user.id, id);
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
    logAdminAction(req, 'post.delete', 'post', id, 'Removed a community post');
    createNotification(post.user_id, {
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
  } else {
    await db.prepare('INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)').run(id, req.user.id);
    liked = true;
    createNotification(post.user_id, {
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

  const row = await db
    .prepare(
      `SELECT c.*, u.name AS author_name, u.role AS author_role,
              u.profile_picture AS author_picture
       FROM post_comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?`
    )
    .get(result.lastInsertRowid);

  createNotification(post.user_id, {
    actorId: req.user.id,
    type: parent ? 'reply' : 'comment',
    title: parent ? `${req.user.name} replied to a comment` : `${req.user.name} commented on your post`,
    body: content.slice(0, 140),
    link: '/home#post-' + id
  });
  if (parent && parent.user_id !== post.user_id) {
    createNotification(parent.user_id, {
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
  if (req.user.isAdmin && row.user_id !== req.user.id) {
    logAdminAction(req, 'comment.delete', 'comment', id, 'Removed a community comment');
  }
  return res.json({ ok: true });
});

app.post('/api/posts/:id/share', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = await db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  await db.prepare('INSERT INTO post_shares (post_id, user_id) VALUES (?, ?)').run(id, req.user.id);
  createNotification(post.user_id, {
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
// Network and connections API
// ---------------------------------------------------------------------------

app.get('/api/network', requireAuth, async (req, res) => {
  const search = optionalText(req.query.search, 120);
  const role = optionalText(req.query.role, 40);
  const params = { viewer: req.user.id };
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
    sql += ` AND (LOWER(u.name) LIKE LOWER(@query) OR LOWER(u.bio) LIKE LOWER(@query)
              OR LOWER(u.skills) LIKE LOWER(@query) OR LOWER(u.location) LIKE LOWER(@query)
              OR LOWER(u.role) LIKE LOWER(@query) OR LOWER(u.organization_name) LIKE LOWER(@query))`;
    params.query = `%${search}%`;
  }
  sql += ' ORDER BY u.is_admin ASC, u.created_at DESC LIMIT 200';

  const rows = await db.prepare(sql).all(params);
  const people = rows.map((row) => {
    let connectionStatus = 'none';
    if (row.conn_status === 'accepted') connectionStatus = 'connected';
    else if (row.conn_status === 'pending') {
      connectionStatus = row.conn_requester === req.user.id ? 'pending_out' : 'pending_in';
    }
    const profile = publicProfile(row, req.user);
    return { ...profile, connectionStatus };
  });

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

  const existing = await db
    .prepare(
      `SELECT * FROM connections
       WHERE (requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?)`
    )
    .get(req.user.id, targetId, targetId, req.user.id);
  if (existing) {
    if (existing.status === 'accepted') return res.json({ ok: true, status: 'connected' });
    if (existing.status === 'pending') {
      if (existing.receiver_id === req.user.id) {
        await db.prepare('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?').run(
          'accepted',
          new Date().toISOString(),
          existing.id
        );
        createNotification(targetId, {
          actorId: req.user.id,
          type: 'connection_accepted',
          title: `${req.user.name} accepted your connection request`,
          body: 'You are now connected on Optical Community.',
          link: '/network'
        });
        return res.json({ ok: true, status: 'connected' });
      }
      return res.json({ ok: true, status: 'pending_out' });
    }
    if (existing.status === 'declined') {
      await db.prepare('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?').run(
        'pending',
        new Date().toISOString(),
        existing.id
      );
      createNotification(targetId, {
        actorId: req.user.id,
        type: 'connection_request',
        title: `${req.user.name} wants to connect`,
        body: 'Review the request in My Network.',
        link: '/network'
      });
      return res.json({ ok: true, status: 'pending_out' });
    }
  }

  await db.prepare(
    `INSERT INTO connections (requester_id, receiver_id, status) VALUES (?, ?, 'pending')`
  ).run(req.user.id, targetId);
  createNotification(targetId, {
    actorId: req.user.id,
    type: 'connection_request',
    title: `${req.user.name} wants to connect`,
    body: 'Review the request in My Network.',
    link: '/network'
  });
  return res.status(201).json({ ok: true, status: 'pending_out' });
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
    createNotification(targetId, {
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
  const row = await db
    .prepare(
      `SELECT * FROM connections
       WHERE (requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?)`
    )
    .get(req.user.id, targetId, targetId, req.user.id);
  if (!row) return res.json({ ok: true });
  await db.prepare('DELETE FROM connections WHERE id = ?').run(row.id);
  return res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Jobs API
// ---------------------------------------------------------------------------

function jobSelect() {
  return `SELECT j.*, u.name AS owner_name, u.role AS owner_role,
      u.profile_picture AS owner_profile_picture,
      u.organization_name AS owner_organization_name, u.is_admin AS owner_is_admin,
      (SELECT status FROM job_permissions jp WHERE jp.user_id = j.user_id) AS owner_permission_status
    FROM jobs j JOIN users u ON u.id = j.user_id`;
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
      AND u.is_blocked = 0`;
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
  const access = await jobPostingAccess(req.user);
  return res.json({
    jobs: rows.map((row) => publicJob(row, req.user)),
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
      error: 'Job publishing is limited to Optical Companies, Trainers and Recruiters.'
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
    (row.status === 'removed' || row.status === 'pending') &&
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
  }
  return res.json({ job });
});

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
          error: 'Job publishing is limited to Optical Companies, Trainers and Recruiters.'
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
          application_link, contact_email, contact_phone, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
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
        job.contactPhone ? encryptValue(job.contactPhone) : null
      );
    const row = await db.prepare(`${jobSelect()} WHERE j.id = ?`).get(result.lastInsertRowid);
    return res.status(201).json({ ok: true, job: publicJob(row, req.user) });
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
    if (
      requestedStatus === 'active' &&
      existing.status === 'pending' &&
      !req.user.isAdmin
    ) {
      return res.status(403).json({
        error: 'This job is awaiting administrator approval and cannot be activated by the publisher.'
      });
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
        contact_email = ?, contact_phone = ?, status = ?, updated_at = ?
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
      status,
      new Date().toISOString(),
      id
    );

    if (req.user.isAdmin && existing.user_id !== req.user.id && status === 'removed') {
      logAdminAction(req, 'job.remove', 'job', id, `Removed: ${existing.title}`);
      createNotification(existing.user_id, {
        actorId: req.user.id,
        type: 'job_removed',
        title: 'Your job post was removed',
        body: `“${existing.title}” was removed by a platform administrator.`,
        link: '/jobs'
      });
    }

    const row = await db.prepare(`${jobSelect()} WHERE j.id = ?`).get(id);
    return res.json({ ok: true, job: publicJob(row, req.user) });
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
    logAdminAction(req, 'job.remove', 'job', id, `Removed: ${existing.title}`);
    createNotification(existing.user_id, {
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

app.get('/api/notifications', requireAuth, async (req, res) => {
  const rows = await db
    .prepare(
      `SELECT n.*, u.name AS actor_name, u.role AS actor_role,
              u.profile_picture AS actor_picture
       FROM notifications n
       LEFT JOIN users u ON u.id = n.actor_id
       WHERE n.user_id = ?
       ORDER BY n.id DESC LIMIT 100`
    )
    .all(req.user.id);
  return res.json({
    notifications: rows.map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      body: row.body || '',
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
    }))
  });
});

app.get('/api/notifications/unread-count', requireAuth, async (req, res) => {
  const count = (await db
    .prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(req.user.id)).count;
  return res.json({ count });
});

app.post('/api/notifications/read-all', requireAuth, async (req, res) => {
  await db.prepare('UPDATE notifications SET is_read = 1, read_at = ? WHERE user_id = ? AND is_read = 0').run(
    new Date().toISOString(),
    req.user.id
  );
  return res.json({ ok: true });
});

app.post('/api/notifications/:id/read', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  await db.prepare(
    'UPDATE notifications SET is_read = 1, read_at = ? WHERE id = ? AND user_id = ?'
  ).run(new Date().toISOString(), id, req.user.id);
  return res.json({ ok: true });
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
  notifyAdmins({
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
    status: row.status,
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
      email: canViewContact ? row.applicant_email || '' : '',
      phone: canViewContact ? decryptValue(row.applicant_phone) || '' : ''
    }
  };
}

app.post('/api/jobs/:id/apply', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const job = await db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!job) return res.status(404).json({ error: 'Job not found.' });
  if (job.user_id === req.user.id) {
    return res.status(400).json({ error: 'You cannot apply to your own job post.' });
  }
  if (effectiveJobStatus(job) !== 'active') {
    return res.status(400).json({ error: 'This role is no longer accepting applications.' });
  }

  const note = optionalText(req.body?.note, 1500);
  const existing = await db
    .prepare('SELECT * FROM job_applications WHERE job_id = ? AND user_id = ?')
    .get(id, req.user.id);
  if (existing) {
    return res.status(409).json({ error: 'You have already applied for this role.' });
  }

  await db.prepare('INSERT INTO job_applications (job_id, user_id, note) VALUES (?, ?, ?)').run(
    id,
    req.user.id,
    note || null
  );
  createNotification(job.user_id, {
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
  const rows = await db
    .prepare(`${applicationSelect()} WHERE ja.job_id = ? ORDER BY ja.id DESC LIMIT 300`)
    .all(id);
  return res.json({ applications: rows.map((row) => publicApplication(row, req.user)) });
});

app.get('/api/applications/mine', requireAuth, async (req, res) => {
  const rows = await db
    .prepare(`${applicationSelect()} WHERE ja.user_id = ? ORDER BY ja.id DESC LIMIT 200`)
    .all(req.user.id);
  return res.json({ applications: rows.map((row) => publicApplication(row, req.user)) });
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
  const status = optionalText(req.body?.status, 20);
  if (!APPLICATION_STATUSES.includes(status)) {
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
  createNotification(application.user_id, {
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

async function chatMember(conversationId, userId) {
  return (
    await db
      .prepare('SELECT * FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(conversationId, userId) || null
  );
}

async function chatMembers(conversationId) {
  return await db
    .prepare(
      `SELECT cm.role AS member_role, u.id, u.name, u.role, u.profile_picture
       FROM conversation_members cm JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id = ? ORDER BY u.name`
    )
    .all(conversationId)
    .map((row) => ({
      id: row.id,
      name: row.name,
      role: row.role,
      roleLabel: roleLabel(row.role),
      profilePicture: row.profile_picture || '',
      memberRole: row.member_role
    }));
}

function publicChatMessage(row, viewerId) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    body: row.body || '',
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
  return {
    id: row.id,
    type: row.type,
    title: row.type === 'group' ? row.title || 'Group chat' : others[0] ? others[0].name : 'Chat',
    members,
    otherMember: row.type === 'direct' ? others[0] || null : null,
    lastMessage: row.last_body || '',
    lastAttachmentType: row.last_attachment || '',
    lastAt: row.last_at || row.updated_at,
    unreadCount: Number(row.unread || 0),
    createdAt: row.created_at
  };
}

app.get('/api/chat/conversations', requireAuth, async (req, res) => {
  const rows = await db
    .prepare(
      `SELECT c.*, cm.last_read_at,
         (SELECT COUNT(*) FROM messages m
           WHERE m.conversation_id = c.id AND m.user_id <> @me
             AND (cm.last_read_at IS NULL OR m.created_at > cm.last_read_at)) AS unread,
         (SELECT m.body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_body,
         (SELECT m.attachment_type FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_attachment,
         (SELECT m.created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_at
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = @me
       ORDER BY c.updated_at DESC LIMIT 60`
    )
    .all({ me: req.user.id });
  return res.json({
    conversations: await Promise.all(rows.map((row) => conversationPayload(row, req.user.id))),
    unreadTotal: rows.reduce((total, row) => total + Number(row.unread || 0), 0)
  });
});

app.get('/api/chat/unread-count', requireAuth, async (req, res) => {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM conversation_members cm
       JOIN messages m ON m.conversation_id = cm.conversation_id
       WHERE cm.user_id = ? AND m.user_id <> ?
         AND (cm.last_read_at IS NULL OR m.created_at > cm.last_read_at)`
    )
    .get(req.user.id, req.user.id);
  return res.json({ count: row.count });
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

  const result = await db
    .prepare('INSERT INTO conversations (type, title, created_by) VALUES (?, ?, ?)')
    .run(type, title || null, req.user.id);
  const conversationId = result.lastInsertRowid;
  const insertMember = await db.prepare(
    'INSERT INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, ?)'
  );
  await insertMember.run(conversationId, req.user.id, 'admin');
  for (const memberId of memberIds) await insertMember.run(conversationId, memberId, 'member');
  const row = await db
    .prepare(
      `SELECT c.*, cm.last_read_at, 0 AS unread FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
       WHERE c.id = ?`
    )
    .get(req.user.id, conversationId);
  if (type === 'group') {
    for (const memberId of memberIds) {
      createNotification(memberId, {
        actorId: req.user.id,
        type: 'group_added',
        title: 'You were added to a group chat',
        body: title,
        link: `/messages?c=${conversationId}`
      });
    }
  }
  return res.status(201).json({ ok: true, conversation: conversationPayload(row, req.user.id) });
});

app.get('/api/chat/conversations/:id/messages', requireAuth, async (req, res) => {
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
  return res.json({
    messages: rows.map((row) => publicChatMessage(row, req.user.id)),
    conversation: await conversationPayload(
      { ...conversation, last_read_at: null, unread: 0 },
      req.user.id
    )
  });
});

app.post('/api/chat/conversations/:id/messages', chatLimiter, requireAuth, async (req, res) => {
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
  const result = await db
    .prepare(
      `INSERT INTO messages (conversation_id, user_id, body, attachment_path, attachment_type, attachment_name)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      req.user.id,
      body,
      attachment ? attachment.path : null,
      attachment ? attachment.type : null,
      attachment ? attachment.name : null
    );
  await db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, id);
  await db.prepare(
    'UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?'
  ).run(now, id, req.user.id);

  if (conversation.type === 'direct') {
    for (const member of await chatMembers(id)) {
      if (member.id === req.user.id) continue;
      createNotification(member.id, {
        actorId: req.user.id,
        type: 'message',
        title: `New message from ${req.user.name}`,
        body: body.slice(0, 120) || 'Sent an attachment',
        link: `/messages?c=${id}`
      });
    }
  }

  const row = await db
    .prepare(
      `SELECT m.*, u.name AS author_name, u.role AS author_role, u.profile_picture AS author_picture
       FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = ?`
    )
    .get(result.lastInsertRowid);
  return res.status(201).json({ ok: true, message: publicChatMessage(row, req.user.id) });
});

app.post('/api/chat/conversations/:id/read', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!(await chatMember(id, req.user.id))) {
    return res.status(403).json({ error: 'You are not a member of this conversation.' });
  }
  await db.prepare(
    'UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?'
  ).run(new Date().toISOString(), id, req.user.id);
  return res.json({ ok: true });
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
  await db.prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)').run(id, userId);
  createNotification(userId, {
    actorId: req.user.id,
    type: 'group_added',
    title: 'You were added to a group chat',
    body: conversation.title || 'Group chat',
    link: `/messages?c=${id}`
  });
  return res.status(201).json({ ok: true, members: await chatMembers(id) });
});

app.delete('/api/chat/conversations/:id/members/:userId', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const userId = Number.parseInt(req.params.userId, 10);
  const membership = await chatMember(id, req.user.id);
  if (!membership || (userId !== req.user.id && membership.role !== 'admin')) {
    return res.status(403).json({ error: 'You cannot remove this member.' });
  }
  await db.prepare('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?').run(id, userId);
  return res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Learning: courses, lessons, enrolments and certificates
// ---------------------------------------------------------------------------

function canTeach(user) {
  return Boolean(user && (user.isAdmin || TRAINER_ROLES.has(user.role)));
}

function courseSelect() {
  return `SELECT c.*, u.name AS instructor_name, u.role AS instructor_role,
      u.profile_picture AS instructor_picture,
      (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id) AS lesson_count,
      (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id) AS enrollment_count
    FROM courses c JOIN users u ON u.id = c.user_id`;
}

async function courseLessonCount(courseId) {
  return (await db.prepare('SELECT COUNT(*) AS count FROM lessons WHERE course_id = ?').get(courseId)).count;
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
    canManage: Boolean(viewer && (isOwner || viewer.isAdmin)),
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

async function publicLesson(row, viewer) {
  const completed = viewer
    ? Boolean(
        await db
          .prepare('SELECT 1 FROM lesson_completions WHERE lesson_id = ? AND user_id = ?')
          .get(row.id, viewer.id)
      )
    : false;
  return {
    id: row.id,
    courseId: row.course_id,
    title: row.title,
    kind: row.kind,
    content: row.content || '',
    videoUrl: row.video_url || '',
    materialPath: row.material_path || '',
    materialName: row.material_name || '',
    position: row.position,
    completed,
    createdAt: row.created_at
  };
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
  const certificates = (
    await db
      .prepare('SELECT * FROM certificates WHERE user_id = ? ORDER BY id DESC LIMIT 20')
      .all(req.user.id)
  ).map(certificatePayload);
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
  const course = await publicCourse(row, req.user);
  if (!course.isPublished && !course.canManage) {
    return res.status(404).json({ error: 'Course not found.' });
  }
  const lessonRows = await db
    .prepare('SELECT * FROM lessons WHERE course_id = ? ORDER BY position, id')
    .all(id);
  const lessons = await Promise.all(lessonRows.map((lesson) => publicLesson(lesson, req.user)));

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

  const position =
    (await db.prepare('SELECT COALESCE(MAX(position), 0) AS value FROM lessons WHERE course_id = ?').get(courseId)).value + 1;
  const result = await db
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
  const lesson = await db.prepare('SELECT * FROM lessons WHERE id = ?').get(result.lastInsertRowid);
  return res.status(201).json({ ok: true, lesson: await publicLesson(lesson, req.user) });
});

app.delete('/api/lessons/:id', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const lesson = await db
    .prepare(
      `SELECT l.*, c.user_id AS course_owner FROM lessons l
       JOIN courses c ON c.id = l.course_id WHERE l.id = ?`
    )
    .get(id);
  if (!lesson) return res.status(404).json({ error: 'Lesson not found.' });
  if (lesson.course_owner !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Only the course trainer can remove lessons.' });
  }
  await db.prepare('DELETE FROM lessons WHERE id = ?').run(id);
  return res.json({ ok: true });
});

app.post('/api/courses/:id/enroll', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const course = await db
    .prepare(`${courseSelect()} WHERE c.id = ?`)
    .get(id);
  if (!course) return res.status(404).json({ error: 'Course not found.' });
  if (!course.is_published && course.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(404).json({ error: 'Course not found.' });
  }
  await db.prepare('INSERT INTO enrollments (course_id, user_id) VALUES (?, ?) ON CONFLICT (course_id, user_id) DO NOTHING').run(
    id,
    req.user.id
  );
  return res.json({ ok: true, enrolled: true });
});

app.post('/api/lessons/:id/complete', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const lesson = await db.prepare('SELECT * FROM lessons WHERE id = ?').get(id);
  if (!lesson) return res.status(404).json({ error: 'Lesson not found.' });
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
    createNotification(req.user.id, {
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
  return res.json({ certificates: rows.map(certificatePayload) });
});

app.get('/api/certificates/:code', requireAuth, async (req, res) => {
  const row = (await db
    .prepare('SELECT * FROM certificates WHERE code = ?')
    .get(optionalText(req.params.code, 40)).toUpperCase());
  if (!row) return res.status(404).json({ error: 'Certificate not found.' });
  return res.json({ certificate: await certificatePayload(row) });
});

// ---------------------------------------------------------------------------
// Live classes
// ---------------------------------------------------------------------------

function liveClassSelect() {
  return `SELECT lc.*, u.name AS trainer_name, u.role AS trainer_role,
      u.profile_picture AS trainer_picture, c.title AS course_title,
      (SELECT COUNT(*) FROM live_class_attendance a WHERE a.class_id = lc.id) AS attendee_count,
      (SELECT COUNT(*) FROM live_class_questions q WHERE q.class_id = lc.id AND q.answer IS NULL) AS open_question_count
    FROM live_classes lc
    JOIN users u ON u.id = lc.trainer_id
    LEFT JOIN courses c ON c.id = lc.course_id`;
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
    meetingUrl: row.meeting_url || '',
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
  if (duration < 15 || duration > 480) {
    return res.status(400).json({ error: 'Choose a duration between 15 and 480 minutes.' });
  }
  let course = null;
  if (Number.isFinite(courseId)) {
    course = await db.prepare('SELECT * FROM courses WHERE id = ?').get(courseId);
    if (!course) return res.status(400).json({ error: 'Choose a valid course.' });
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
  if (!row) return res.status(404).json({ error: 'Live class not found.' });
  const liveClass = publicLiveClass(row, req.user);
  const questions = await db
    .prepare(
      `SELECT q.*, u.name AS asker_name, u.role AS asker_role, u.profile_picture AS asker_picture
       FROM live_class_questions q JOIN users u ON u.id = q.user_id
       WHERE q.class_id = ? ORDER BY q.id DESC LIMIT 100`
    )
    .all(id)
    .map((question) => ({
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
  const chat = await db
    .prepare(
      `SELECT msg.*, u.name AS author_name, u.role AS author_role, u.profile_picture AS author_picture
       FROM live_class_messages msg JOIN users u ON u.id = msg.user_id
       WHERE msg.class_id = ? ORDER BY msg.id ASC LIMIT 200`
    )
    .all(id)
    .map((message) => ({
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
  const recordingUrl =
    req.body?.recordingUrl === undefined ? existing.recording_url : normalizeHttpUrl(req.body.recordingUrl);
  if (req.body?.recordingUrl && !recordingUrl) {
    return res.status(400).json({ error: 'Enter a valid http:// or https:// recording link.' });
  }
  await db.prepare(
    'UPDATE live_classes SET status = ?, recording_url = ?, updated_at = ? WHERE id = ?'
  ).run(status, recordingUrl || null, new Date().toISOString(), id);
  const row = await db.prepare(`${liveClassSelect()} WHERE lc.id = ?`).get(id);
  return res.json({ ok: true, liveClass: publicLiveClass(row, req.user) });
});

app.post('/api/live-classes/:id/join', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const liveClass = await db.prepare('SELECT * FROM live_classes WHERE id = ?').get(id);
  if (!liveClass) return res.status(404).json({ error: 'Live class not found.' });
  if (liveClass.status === 'cancelled') {
    return res.status(400).json({ error: 'This class was cancelled.' });
  }
  await db.prepare('INSERT INTO live_class_attendance (class_id, user_id) VALUES (?, ?) ON CONFLICT (class_id, user_id) DO NOTHING').run(
    id,
    req.user.id
  );
  return res.json({ ok: true, meetingUrl: liveClass.meeting_url || '' });
});

app.post('/api/live-classes/:id/chat', requireAuth, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const liveClass = await db.prepare('SELECT * FROM live_classes WHERE id = ?').get(id);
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
  const liveClass = await db.prepare('SELECT * FROM live_classes WHERE id = ?').get(id);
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
  createNotification(liveClass.trainer_id, {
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
  createNotification(question.user_id, {
    actorId: req.user.id,
    type: 'live_answer',
    title: 'Your question was answered',
    body: answer.slice(0, 160),
    link: `/live/${id}`
  });
  return res.json({ ok: true });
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
  const payments = await db
    .prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY id DESC LIMIT 20')
    .all(req.user.id)
    .map(publicPayment);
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
  const stats = {
    users: await count('SELECT COUNT(*) AS count FROM users'),
    activeUsers: await count('SELECT COUNT(*) AS count FROM users WHERE is_blocked = 0'),
    blockedUsers: await count('SELECT COUNT(*) AS count FROM users WHERE is_blocked = 1'),
    admins: await count('SELECT COUNT(*) AS count FROM users WHERE is_admin = 1'),
    posts: await count('SELECT COUNT(*) AS count FROM posts'),
    comments: await count('SELECT COUNT(*) AS count FROM post_comments'),
    jobs: await count('SELECT COUNT(*) AS count FROM jobs'),
    activeJobs: await count(
      `SELECT COUNT(*) AS count FROM jobs WHERE status = 'active'
       AND (deadline IS NULL OR deadline = '' OR deadline >= ?)`,
      todayIso()
    ),
    companies: await count("SELECT COUNT(*) AS count FROM users WHERE role = 'company'"),
    recruiters: await count("SELECT COUNT(*) AS count FROM users WHERE role = 'recruiter'"),
    trainingInstitutes: await count("SELECT COUNT(*) AS count FROM users WHERE role = 'trainer'"),
    pendingPermissions: await count(
      "SELECT COUNT(*) AS count FROM job_permissions WHERE status = 'pending'"
    ),
    pendingJobs: await count("SELECT COUNT(*) AS count FROM jobs WHERE status = 'pending'"),
    approvedPublishers: await count(
      "SELECT COUNT(*) AS count FROM job_permissions WHERE status = 'approved'"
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
    activeSubscriptions: await count(
      "SELECT COUNT(*) AS count FROM subscriptions WHERE status = 'active' AND plan <> 'free'"
    ),
    pendingPayments: await count("SELECT COUNT(*) AS count FROM payments WHERE status = 'pending'"),
    revenue: (await db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE status = 'paid'").get()).total
  };
  const roles = (await db
    .prepare('SELECT role, COUNT(*) AS count FROM users GROUP BY role ORDER BY count DESC')
    .all()
  ).map((row) => ({ role: row.role, label: roleLabel(row.role), count: row.count }));
  stats.pendingApprovals =
    Number(stats.pendingPermissions || 0) + Number(stats.pendingJobs || 0) + Number(stats.openReports || 0);
  const recentActions = await db
    .prepare(
      `SELECT a.*, u.name AS admin_name FROM admin_actions a
       LEFT JOIN users u ON u.id = a.admin_id
       ORDER BY a.id DESC LIMIT 8`
    )
    .all();
  return res.json({ stats, roles, recentActions });
});

app.get('/api/admin/organizations', requireAdmin, async (req, res) => {
  const search = optionalText(req.query.search, 120);
  const role = optionalText(req.query.role, 40);
  const params = { today: todayIso() };
  let sql = `SELECT u.id, u.name, u.email, u.phone, u.role, u.organization_name,
      u.company_size, u.founded, u.website, u.location, u.profile_picture,
      u.is_blocked, u.created_at,
      jp.status AS permission_status, jp.job_limit, jp.note,
      jp.requested_at, jp.reviewed_at,
      (SELECT COUNT(*) FROM jobs j WHERE j.user_id = u.id) AS total_jobs,
      (SELECT COUNT(*) FROM jobs j WHERE j.user_id = u.id AND j.status = 'active'
        AND (j.deadline IS NULL OR j.deadline = '' OR j.deadline >= @today)) AS active_jobs,
      (SELECT COUNT(*) FROM courses c WHERE c.user_id = u.id) AS course_count
    FROM users u
    LEFT JOIN job_permissions jp ON jp.user_id = u.id
    WHERE u.role IN ('company','trainer','recruiter')`;
  if (['company', 'trainer', 'recruiter'].includes(role)) {
    sql += ' AND u.role = @role';
    params.role = role;
  }
  if (search) {
    sql += ` AND (LOWER(u.name) LIKE LOWER(@query) OR LOWER(u.email) LIKE LOWER(@query)
      OR LOWER(u.organization_name) LIKE LOWER(@query))`;
    params.query = `%${search}%`;
  }
  sql += ' ORDER BY u.created_at DESC, u.id DESC LIMIT 300';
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
  return res.json({ organizations });
});

app.get('/api/admin/users', requireAdmin, async (req, res) => {
  const search = optionalText(req.query.search, 120);
  const role = optionalText(req.query.role, 40);
  const status = optionalText(req.query.status, 20);
  const params = {};
  let sql = `SELECT u.id, u.name, u.email, u.phone, u.role, u.is_admin, u.is_blocked,
      u.blocked_reason, u.created_at, u.organization_name, u.profile_picture,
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

  const reason = optionalText(req.body?.reason, 300);
  if (action === 'block' || action === 'suspend') {
    await db.prepare('UPDATE users SET is_blocked = 1, blocked_reason = ?, updated_at = ? WHERE id = ?').run(
      encryptValue(reason || (action === 'suspend' ? 'Account suspended by an administrator.' : 'Blocked by an administrator.')),
      new Date().toISOString(),
      id
    );
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    logAdminAction(req, `user.${action}`, 'user', id, reason || `User ${action}ed`);
    createNotification(id, {
      actorId: req.user.id,
      type: 'moderation',
      title: action === 'suspend' ? 'Your account was suspended' : 'Your account was blocked',
      body: reason || 'Please contact the Optical Community administrator for more information.',
      link: '/'
    });
  } else if (action === 'unblock') {
    await db.prepare('UPDATE users SET is_blocked = 0, blocked_reason = NULL, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      id
    );
    logAdminAction(req, 'user.unblock', 'user', id, 'Account restored');
    createNotification(id, {
      actorId: req.user.id,
      type: 'moderation',
      title: 'Your account was restored',
      body: 'You can sign in to Optical Community again.',
      link: '/login'
    });
  } else if (action === 'grant_admin') {
    await db.prepare('UPDATE users SET is_admin = 1, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      id
    );
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    logAdminAction(req, 'user.grant_admin', 'user', id, `${target.name} granted admin access`);
    createNotification(id, {
      actorId: req.user.id,
      type: 'admin',
      title: 'You now have administrator access',
      body: 'The Admin Dashboard is available in your account menu.',
      link: '/admin'
    });
  } else if (action === 'revoke_admin') {
    await db.prepare('UPDATE users SET is_admin = 0, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      id
    );
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    logAdminAction(req, 'user.revoke_admin', 'user', id, `${target.name} lost admin access`);
  } else {
    return res.status(400).json({ error: 'Choose a valid admin action.' });
  }

  const updated = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return res.json({
    ok: true,
    user: {
      id: updated.id,
      name: updated.name,
      isAdmin: Boolean(updated.is_admin),
      isBlocked: Boolean(updated.is_blocked)
    }
  });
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
      error: 'Only Optical Companies, Trainers and Recruiters can be approved to publish jobs.'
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

  const existing = await getJobPermission(userId);
  let jobLimit = existing ? existing.job_limit : null;
  if (req.body?.jobLimit !== undefined) {
    const raw = req.body.jobLimit;
    if (raw === null || raw === '') {
      jobLimit = null;
    } else {
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return res.status(400).json({ error: 'The job limit must be zero or a positive number.' });
      }
      jobLimit = parsed;
    }
  } else if (action === 'approve' && jobLimit === null && !existing) {
    jobLimit = 5;
  }

  const now = new Date().toISOString();
  if (existing) {
    await db.prepare(
      `UPDATE job_permissions SET status = ?, job_limit = ?, reviewed_at = ?, reviewed_by = ?
       WHERE user_id = ?`
    ).run(status, jobLimit, now, req.user.id, userId);
  } else {
    await db.prepare(
      `INSERT INTO job_permissions (user_id, status, job_limit, reviewed_at, reviewed_by)
       VALUES (?, ?, ?, ?, ?)`
    ).run(userId, status, jobLimit, now, req.user.id);
  }

  if (status === 'revoked' || status === 'suspended') {
    // Close live posts and withdraw anything still awaiting review so a revoked
    // publisher cannot have a pending post approved later.
    await db.prepare(
      `UPDATE jobs SET status = 'closed', updated_at = ?
       WHERE user_id = ? AND status IN ('active','pending')`
    ).run(now, userId);
  }

  const label = status === 'approved' ? 'approved' : status === 'rejected' ? 'not approved' : status;
  createNotification(userId, {
    actorId: req.user.id,
    type: 'job_decision',
    title: `Your job publishing access was ${label}`,
    body:
      status === 'approved'
        ? `You can now publish jobs. ${jobLimit === null ? 'Your account has unlimited active job posts.' : `Your active job limit is ${jobLimit}.`}`
        : 'Contact the platform administrator if you need more information.',
    link: '/jobs'
  });
  logAdminAction(req, `job_permission.${action}`, 'user', userId, `${target.name}: ${label}`);

  return res.json({ ok: true, permission: await permissionPayload(userId), status });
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
  logAdminAction(req, `job.${action}`, 'job', id, `${job.title}`);
  const titles = {
    remove: 'Your job post was removed',
    close: 'Your job post was closed',
    restore: 'Your job post was restored',
    approve: 'Your job post was approved and is now live',
    reject: 'Your job post was not approved'
  };
  createNotification(job.user_id, {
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
  logAdminAction(req, `report.${action}`, report.target_type, report.target_id, report.reason);
  createNotification(report.reporter_id, {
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
  logAdminAction(req, `course.${action}`, 'course', id, course.title);
  if (course.user_id !== req.user.id) {
    createNotification(course.user_id, {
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
  await db.prepare('UPDATE live_classes SET status = ?, updated_at = ? WHERE id = ?').run(
    status,
    new Date().toISOString(),
    id
  );
  logAdminAction(req, `live_class.${action}`, 'live_class', id, liveClass.title);
  createNotification(liveClass.trainer_id, {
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
app.get('/api/registration/options', (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  return res.json({
    professions: REGISTRATION.professions,
    workplaceTypes: REGISTRATION.workplaceTypes,
    experienceLevels: REGISTRATION.experienceLevels,
    states: REGISTRATION.states
  });
});

// Searchable professionals directory. Private contact details are never
// included; only professional profile data is returned.
app.get('/api/directory', requireAuth, async (req, res, next) => {
  try {
    const where = ['u.is_blocked = 0', 'u.eyeconnect_profession IS NOT NULL'];
    const params = [];

    const profession = safeText(req.query.profession, 40);
    if (profession) {
      where.push('u.eyeconnect_profession = ?');
      params.push(profession);
    }

    const qualification = safeText(req.query.qualification, 120);
    if (qualification) {
      where.push('u.eyeconnect_qualifications LIKE ?');
      params.push(`%${JSON.stringify(qualification)}%`);
    }

    const workplace = safeText(req.query.workplaceType, 40);
    if (workplace) {
      where.push('u.eyeconnect_workplace_type = ?');
      params.push(workplace);
    }

    const state = safeText(req.query.state, 80);
    if (state) {
      where.push('COALESCE(u.eyeconnect_work_state, u.eyeconnect_state) = ?');
      params.push(state);
    }

    const district = safeText(req.query.district, 80);
    if (district) {
      where.push('COALESCE(u.eyeconnect_work_district, u.eyeconnect_district) = ?');
      params.push(district);
    }

    const city = safeText(req.query.city, 80);
    if (city) {
      where.push('COALESCE(u.eyeconnect_work_city, u.eyeconnect_city) = ?');
      params.push(city);
    }

    const search = safeText(req.query.q, 120);
    if (search) {
      where.push(
        '(u.name LIKE ? OR COALESCE(u.eyeconnect_work_city, u.eyeconnect_city) LIKE ? OR COALESCE(u.eyeconnect_work_district, u.eyeconnect_district) LIKE ?)'
      );
      const pattern = `%${search}%`;
      params.push(pattern, pattern, pattern);
    }

    const rows = await db
      .prepare(
        `SELECT u.id, u.name, u.role, u.profile_picture, u.eyeconnect_profession,
                u.eyeconnect_qualifications, u.eyeconnect_qualification_other,
                u.eyeconnect_workplace_type, u.eyeconnect_work_name,
                u.eyeconnect_work_state, u.eyeconnect_work_district, u.eyeconnect_work_city,
                u.eyeconnect_state, u.eyeconnect_district, u.eyeconnect_city
         FROM users u
         WHERE ${where.join(' AND ')}
         ORDER BY u.name ASC
         LIMIT 60`
      )
      .all(...params);

    return res.json({
      total: rows.length,
      results: rows.map((row) => {
        const professional = professionalProfile(row);
        return {
          id: row.id,
          name: row.name,
          role: row.role,
          profilePicture: row.profile_picture || '',
          profession: professional.profession,
          professionLabel: professional.professionLabel,
          qualifications: professional.qualifications,
          workplaceLabel: professional.workplaceLabel,
          organizationName: professional.organizationName,
          city: professional.workCity || professional.city || '',
          district: professional.workDistrict || professional.district || '',
          state: professional.workState || professional.state || '',
          isSelf: row.id === req.user.id
        };
      })
    });
  } catch (error) {
    return next(error);
  }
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

    if (folder === 'avatars') {
      const owner = await db.prepare('SELECT id FROM users WHERE profile_picture = ?').get(relativePath);
      if (!owner) return res.status(404).end();
    } else if (folder === 'posts') {
      const post = await db.prepare('SELECT id FROM posts WHERE image_path = ?').get(relativePath);
      if (!post) return res.status(404).end();
    } else {
      const message = await db.prepare(
        `SELECT m.id
         FROM messages m
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
         WHERE m.attachment_path = ? AND cm.user_id = ?`
      ).get(relativePath, req.user.id);
      if (!message) {
        // Lesson materials use the same chat/ key prefix. Allow the course
        // owner, enrolled learners and administrators to download them.
        const material = await db.prepare(
          `SELECT l.id
           FROM lessons l
           JOIN courses c ON c.id = l.course_id
           LEFT JOIN enrollments e ON e.course_id = c.id AND e.user_id = ?
           WHERE l.material_path = ?
             AND (c.user_id = ? OR e.id IS NOT NULL OR ? = 1)`
        ).get(req.user.id, relativePath, req.user.id, req.user.isAdmin ? 1 : 0);
        if (!material) return res.status(404).end();
      }
    }

    const object = await storage.get(`${folder}/${filename}`);
    if (!object) return res.status(404).end();
    res.set('Cache-Control', 'private, no-store');
    res.type(storage.contentTypeFor(filename) || object.contentType || 'application/octet-stream');
    return res.send(object.buffer);
  } catch (error) {
    return next(error);
  }
});

// The standalone admin-panel is a static design prototype with no real data.
// Keep it administrator-only so it is never mistaken for a public console; the
// real administration UI is the protected /admin app.
app.use(
  '/admin-panel',
  requireAdminPage,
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

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid request body.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  // Log only the route and a short error name/message. Request bodies and
  // credentials are never logged; database driver details are intentionally omitted.
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path}: ${err.name || 'Error'}`);
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

let server;
if (require.main === module) {
  (async () => {
    try {
      await db.init();
      await encryptExistingSensitiveData();
      await backfillPhoneHashes();
    } catch (error) {
      console.error("Database initialisation failed:", error && error.message ? error.message : 'unknown error');
      process.exit(1);
    }

    server = app.listen(PORT, () => {
      console.log(`Optical Community is running at http://localhost:${PORT}`);
      console.log(`Environment: ${IS_PRODUCTION ? "production" : "development"}`);
      console.log(`Database: ${db.dialect || 'sqlite'}${db.databaseFile ? ` (${db.databaseFile})` : ''}`);
      console.log(`Upload storage: ${storage.driver}`);
    });

    const shutdown = () => {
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
