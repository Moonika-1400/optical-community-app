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
app.use(express.json({ limit: '6mb' }));

// State-changing requests must be JSON and same-origin. Combined with the
// SameSite=Lax session cookie this blocks common CSRF and form-based attacks.
app.use((req, res, next) => {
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

function roleLabel(role) {
  return ROLE_LABELS[role] || role;
}

function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone || '',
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
    createdAt: row.created_at,
    updatedAt: row.updated_at || null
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

function saveImageDataUrl(value, folder) {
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
  const directory = path.join(UPLOAD_DIR, safeFolder);
  fs.mkdirSync(directory, { recursive: true });
  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${signature.ext}`;
  fs.writeFileSync(path.join(directory, filename), buffer);
  return `/uploads/${safeFolder}/${filename}`;
}

function removeUpload(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath.startsWith('/uploads/')) return;
  const absolute = path.resolve(PUBLIC_DIR, `.${relativePath}`);
  if (!absolute.startsWith(`${UPLOAD_DIR}${path.sep}`)) return;
  fs.promises.unlink(absolute).catch(() => {});
}

function createNotification(userId, { actorId = null, type, title, body = '', link = '' }) {
  if (!userId || Number(userId) === Number(actorId)) return;
  db.prepare(
    `INSERT INTO notifications (user_id, actor_id, type, title, body, link)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(userId, actorId || null, type, safeText(title, 200), optionalText(body, 500), optionalText(link, 300));
}

function adminUserIds() {
  return db
    .prepare('SELECT id FROM users WHERE is_admin = 1 AND is_blocked = 0')
    .all()
    .map((row) => row.id);
}

function notifyAdmins(payload) {
  for (const id of adminUserIds()) createNotification(id, payload);
}

function logAdminAction(req, action, targetType = null, targetId = null, details = '') {
  db.prepare(
    `INSERT INTO admin_actions (admin_id, action, target_type, target_id, details)
     VALUES (?, ?, ?, ?, ?)`
  ).run(req.user.id, action, targetType, targetId, optionalText(details, 1000));
}

function getJobPermission(userId) {
  return (
    db
      .prepare(
        `SELECT jp.*, reviewer.name AS reviewer_name
         FROM job_permissions jp
         LEFT JOIN users reviewer ON reviewer.id = jp.reviewed_by
         WHERE jp.user_id = ?`
      )
      .get(userId) || null
  );
}

function activeJobCount(userId) {
  return db
    .prepare(
      `SELECT COUNT(*) AS count FROM jobs
       WHERE user_id = ?
         AND status = 'active'
         AND (deadline IS NULL OR deadline = '' OR deadline >= date('now'))`
    )
    .get(userId).count;
}

function jobPostingAccess(user) {
  if (user.isAdmin) {
    return { allowed: true, status: 'approved', activeCount: activeJobCount(user.id), limit: null, isAdmin: true };
  }
  if (!isJobEligibleRole(user.role)) {
    return { allowed: false, reason: 'role', status: 'not-eligible', activeCount: activeJobCount(user.id), limit: null };
  }
  const permission = getJobPermission(user.id);
  if (!permission || permission.status !== 'approved') {
    return {
      allowed: false,
      reason: permission ? permission.status : 'none',
      status: permission ? permission.status : 'none',
      activeCount: activeJobCount(user.id),
      limit: permission ? permission.job_limit : null
    };
  }
  const activeCount = activeJobCount(user.id);
  const limit = permission.job_limit;
  if (limit !== null && activeCount >= limit) {
    return { allowed: false, reason: 'limit', status: 'approved', activeCount, limit };
  }
  return { allowed: true, status: 'approved', activeCount, limit };
}

function permissionPayload(userId) {
  const permission = getJobPermission(userId);
  const activeCount = activeJobCount(userId);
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
    contactEmail: row.contact_email || '',
    contactPhone: row.contact_phone || '',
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

function getProfileRow(id) {
  return db.prepare(`${profileRowQuery()} WHERE u.id = ?`).get(id) || null;
}

function relationStatus(viewerId, otherId) {
  const row = db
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
         u.id, u.name, u.email, u.phone, u.role, u.created_at,
         u.bio, u.headline, u.skills, u.experience, u.location, u.education,
         u.website, u.organization_name, u.company_size, u.founded,
         u.profile_picture, u.is_admin, u.is_blocked, u.blocked_reason, u.updated_at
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
  if (session.user.isBlocked) {
    clearSessionCookie(res);
    db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
    res.set('Cache-Control', 'no-store');
    return res.status(403).json({ error: 'Your account has been blocked. Please contact the administrator.' });
  }
  req.user = session.user;
  req.sessionId = session.id;
  return next();
}

function requireAuthPage(req, res, next) {
  const session = getSession(req);
  if (!session) {
    const nextPath = encodeURIComponent(req.originalUrl || '/home');
    return res.redirect(302, `/login?next=${nextPath}`);
  }
  if (session.user.isBlocked) {
    clearSessionCookie(res);
    db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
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
        `SELECT id, name, email, phone, role, password_hash, created_at,
                bio, headline, skills, experience, location, education, website,
                organization_name, company_size, founded, profile_picture,
                is_admin, is_blocked, blocked_reason, updated_at
         FROM users WHERE email = ?`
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

    if (user.is_blocked) {
      return res.status(403).json({
        error: 'This account has been suspended. Please contact the Optical Community administrator.'
      });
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

// ---------------------------------------------------------------------------
// Profile API
// ---------------------------------------------------------------------------

app.patch('/api/profile', requireAuth, (req, res, next) => {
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
      } else {
        updates.phone = phone || null;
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

    let newPicture = null;
    if (typeof body.profilePicture === 'string' && body.profilePicture.startsWith('data:')) {
      newPicture = saveImageDataUrl(body.profilePicture, 'avatars');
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
    db.prepare(`UPDATE users SET ${assignments} WHERE id = ?`).run(...values);

    if (updates.role && !isJobEligibleRole(updates.role)) {
      db.prepare(
        `UPDATE job_permissions SET status = 'suspended', reviewed_at = ?
         WHERE user_id = ? AND status IN ('approved','pending')`
      ).run(new Date().toISOString(), req.user.id);
    }

    if (req.user.profilePicture && newPicture) removeUpload(req.user.profilePicture);
    if (req.user.profilePicture && body.removeProfilePicture === true) {
      removeUpload(req.user.profilePicture);
    }

    const updated = getProfileRow(req.user.id);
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

    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    const matches = await bcrypt.compare(currentPassword, row.password_hash);
    if (!matches) {
      return res.status(401).json({ error: 'Your current password is incorrect.' });
    }

    const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hash,
      new Date().toISOString(),
      req.user.id
    );
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(
      req.user.id,
      req.sessionId
    );
    return res.json({ ok: true, message: 'Your password has been updated.' });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/profile/logout-all', requireAuth, (req, res, next) => {
  try {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
    clearSessionCookie(res);
    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/users/:id', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(404).json({ error: 'Profile not found.' });
  const row = getProfileRow(id);
  if (!row || (row.is_blocked && id !== req.user.id && !req.user.isAdmin)) {
    return res.status(404).json({ error: 'Profile not found.' });
  }
  return res.json({
    user: publicProfile(row, req.user),
    relation: relationStatus(req.user.id, id),
    isSelf: id === req.user.id
  });
});

// ---------------------------------------------------------------------------
// Community feed API
// ---------------------------------------------------------------------------

app.get('/api/posts', requireAuth, (req, res) => {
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
    sql += ' AND (p.content LIKE ? OR u.name LIKE ?)';
    params.push(`%${search}%`, `%${search}%`);
  }
  if (Number.isFinite(before)) {
    sql += ' AND p.id < ?';
    params.push(before);
  }
  sql += ' ORDER BY p.id DESC LIMIT ?';
  params.push(limit);

  const rows = db.prepare(sql).all(...params);
  return res.json({
    posts: rows.map((row) => publicPost(row, req.user)),
    nextBefore: rows.length === limit ? rows[rows.length - 1].id : null
  });
});

app.get('/api/posts/:id', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(404).json({ error: 'Post not found.' });
  const row = db.prepare(`${postSelect(req.user.id)} AND p.id = ?`).get(req.user.id, id);
  if (!row) return res.status(404).json({ error: 'Post not found.' });
  return res.json({ post: publicPost(row, req.user) });
});

app.post('/api/posts', requireAuth, (req, res, next) => {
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

    const imagePath = imageInput ? saveImageDataUrl(imageInput, 'posts') : null;
    const result = db
      .prepare('INSERT INTO posts (user_id, content, image_path) VALUES (?, ?, ?)')
      .run(req.user.id, content, imagePath);
    const row = db
      .prepare(`${postSelect(req.user.id)} AND p.id = ?`)
      .get(req.user.id, result.lastInsertRowid);
    return res.status(201).json({ ok: true, post: publicPost(row, req.user) });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/posts/:id', requireAuth, (req, res, next) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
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
      imagePath = saveImageDataUrl(req.body.image, 'posts');
    } else if (req.body?.removeImage === true) {
      imagePath = null;
    }
    if (!content && !imagePath) {
      return res.status(400).json({ error: 'A post needs text or an image.' });
    }

    db.prepare('UPDATE posts SET content = ?, image_path = ?, updated_at = ? WHERE id = ?').run(
      content,
      imagePath,
      new Date().toISOString(),
      id
    );
    if (post.image_path && post.image_path !== imagePath) removeUpload(post.image_path);

    const row = db.prepare(`${postSelect(req.user.id)} AND p.id = ?`).get(req.user.id, id);
    return res.json({ ok: true, post: publicPost(row, req.user) });
  } catch (error) {
    return next(error);
  }
});

app.delete('/api/posts/:id', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  if (post.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'You can only delete your own posts.' });
  }
  db.prepare('DELETE FROM posts WHERE id = ?').run(id);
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

app.post('/api/posts/:id/like', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const existing = db
    .prepare('SELECT id FROM post_likes WHERE post_id = ? AND user_id = ?')
    .get(id, req.user.id);
  let liked;
  if (existing) {
    db.prepare('DELETE FROM post_likes WHERE id = ?').run(existing.id);
    liked = false;
  } else {
    db.prepare('INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)').run(id, req.user.id);
    liked = true;
    createNotification(post.user_id, {
      actorId: req.user.id,
      type: 'like',
      title: `${req.user.name} liked your post`,
      body: 'Your contribution is getting attention in the community.',
      link: '/home'
    });
  }
  const likeCount = db
    .prepare('SELECT COUNT(*) AS count FROM post_likes WHERE post_id = ?')
    .get(id).count;
  return res.json({ ok: true, liked, likeCount });
});

app.get('/api/posts/:id/comments', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  const rows = db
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

app.post('/api/posts/:id/comments', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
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
    parent = db
      .prepare('SELECT id, user_id FROM post_comments WHERE id = ? AND post_id = ?')
      .get(parentId, id);
    if (!parent) return res.status(400).json({ error: 'The comment you replied to no longer exists.' });
  }

  const result = db
    .prepare('INSERT INTO post_comments (post_id, user_id, parent_id, content) VALUES (?, ?, ?, ?)')
    .run(id, req.user.id, parent ? parent.id : null, content);

  const row = db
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

app.delete('/api/comments/:id', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const row = db
    .prepare(
      `SELECT c.*, p.user_id AS post_owner_id FROM post_comments c
       JOIN posts p ON p.id = c.post_id WHERE c.id = ?`
    )
    .get(id);
  if (!row) return res.status(404).json({ error: 'Comment not found.' });
  if (row.user_id !== req.user.id && row.post_owner_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'You cannot delete this comment.' });
  }
  db.prepare('DELETE FROM post_comments WHERE id = ?').run(id);
  if (req.user.isAdmin && row.user_id !== req.user.id) {
    logAdminAction(req, 'comment.delete', 'comment', id, 'Removed a community comment');
  }
  return res.json({ ok: true });
});

app.post('/api/posts/:id/share', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  db.prepare('INSERT INTO post_shares (post_id, user_id) VALUES (?, ?)').run(id, req.user.id);
  createNotification(post.user_id, {
    actorId: req.user.id,
    type: 'share',
    title: `${req.user.name} shared your post`,
    body: 'Your post is reaching more people in the community.',
    link: '/home#post-' + id
  });
  const shareCount = db
    .prepare('SELECT COUNT(*) AS count FROM post_shares WHERE post_id = ?')
    .get(id).count;
  return res.json({ ok: true, shareCount, url: `/home#post-${id}` });
});

// ---------------------------------------------------------------------------
// Network and connections API
// ---------------------------------------------------------------------------

app.get('/api/network', requireAuth, (req, res) => {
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
    sql += ` AND (u.name LIKE @query OR u.bio LIKE @query OR u.skills LIKE @query
              OR u.location LIKE @query OR u.role LIKE @query OR u.organization_name LIKE @query)`;
    params.query = `%${search}%`;
  }
  sql += ' ORDER BY u.is_admin ASC, u.created_at DESC LIMIT 200';

  const rows = db.prepare(sql).all(params);
  const people = rows.map((row) => {
    let connectionStatus = 'none';
    if (row.conn_status === 'accepted') connectionStatus = 'connected';
    else if (row.conn_status === 'pending') {
      connectionStatus = row.conn_requester === req.user.id ? 'pending_out' : 'pending_in';
    }
    const profile = publicProfile(row, req.user);
    return { ...profile, connectionStatus };
  });

  const accepted = db
    .prepare(
      `SELECT COUNT(*) AS count FROM connections
       WHERE status = 'accepted' AND (requester_id = ? OR receiver_id = ?)`
    )
    .get(req.user.id, req.user.id).count;
  const incoming = db
    .prepare(`SELECT COUNT(*) AS count FROM connections WHERE receiver_id = ? AND status = 'pending'`)
    .get(req.user.id).count;
  const outgoing = db
    .prepare(`SELECT COUNT(*) AS count FROM connections WHERE requester_id = ? AND status = 'pending'`)
    .get(req.user.id).count;

  return res.json({
    people,
    counts: { connections: accepted, incoming, outgoing }
  });
});

app.post('/api/connections/:userId/request', requireAuth, (req, res) => {
  const targetId = Number.parseInt(req.params.userId, 10);
  if (!Number.isFinite(targetId) || targetId === req.user.id) {
    return res.status(400).json({ error: 'Choose a valid community member.' });
  }
  const target = db
    .prepare('SELECT id, name, is_blocked FROM users WHERE id = ?')
    .get(targetId);
  if (!target || target.is_blocked) return res.status(404).json({ error: 'Member not found.' });

  const existing = db
    .prepare(
      `SELECT * FROM connections
       WHERE (requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?)`
    )
    .get(req.user.id, targetId, targetId, req.user.id);
  if (existing) {
    if (existing.status === 'accepted') return res.json({ ok: true, status: 'connected' });
    if (existing.status === 'pending') {
      if (existing.receiver_id === req.user.id) {
        db.prepare('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?').run(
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
      db.prepare('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?').run(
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

  db.prepare(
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

app.post('/api/connections/:userId/respond', requireAuth, (req, res) => {
  const targetId = Number.parseInt(req.params.userId, 10);
  const action = req.body?.action === 'accept' ? 'accept' : req.body?.action === 'decline' ? 'decline' : '';
  if (!Number.isFinite(targetId) || !action) {
    return res.status(400).json({ error: 'Choose whether to accept or decline the request.' });
  }
  const request = db
    .prepare(
      `SELECT * FROM connections
       WHERE requester_id = ? AND receiver_id = ? AND status = 'pending'`
    )
    .get(targetId, req.user.id);
  if (!request) return res.status(404).json({ error: 'Connection request not found.' });

  db.prepare('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?').run(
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

app.delete('/api/connections/:userId', requireAuth, (req, res) => {
  const targetId = Number.parseInt(req.params.userId, 10);
  const row = db
    .prepare(
      `SELECT * FROM connections
       WHERE (requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?)`
    )
    .get(req.user.id, targetId, targetId, req.user.id);
  if (!row) return res.json({ ok: true });
  db.prepare('DELETE FROM connections WHERE id = ?').run(row.id);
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

app.get('/api/jobs', requireAuth, (req, res) => {
  const search = optionalText(req.query.search, 120);
  const category = optionalText(req.query.category, 60);
  const type = optionalText(req.query.type, 30);
  const location = optionalText(req.query.location, 120);
  const author = Number.parseInt(req.query.author, 10);
  const params = {};
  let sql = `${jobSelect()}
    WHERE j.status = 'active'
      AND (j.deadline IS NULL OR j.deadline = '' OR j.deadline >= date('now'))
      AND u.is_blocked = 0`;
  if (Number.isFinite(author)) {
    sql += ' AND j.user_id = @author';
    params.author = author;
  }
  if (search) {
    sql += ` AND (j.title LIKE @query OR j.company_name LIKE @query OR j.description LIKE @query
              OR j.skills LIKE @query OR j.location LIKE @query)`;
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
    sql += ' AND j.location LIKE @location';
    params.location = `%${location}%`;
  }
  sql += ' ORDER BY j.created_at DESC, j.id DESC LIMIT 100';
  const rows = db.prepare(sql).all(params);
  return res.json({
    jobs: rows.map((row) => publicJob(row, req.user)),
    categories: JOB_CATEGORIES,
    types: JOB_TYPES
  });
});

app.get('/api/jobs/my', requireAuth, (req, res) => {
  const rows = db
    .prepare(`${jobSelect()} WHERE j.user_id = ? ORDER BY j.id DESC LIMIT 100`)
    .all(req.user.id);
  const access = jobPostingAccess(req.user);
  return res.json({
    jobs: rows.map((row) => publicJob(row, req.user)),
    permission: permissionPayload(req.user.id),
    access,
    eligible: isJobEligibleRole(req.user.role)
  });
});

app.get('/api/jobs/permission/me', requireAuth, (req, res) => {
  const access = jobPostingAccess(req.user);
  return res.json({
    permission: permissionPayload(req.user.id),
    eligible: isJobEligibleRole(req.user.role),
    isAdmin: req.user.isAdmin,
    access
  });
});

app.post('/api/jobs/permission/request', requireAuth, (req, res) => {
  if (req.user.isAdmin) {
    return res.json({ ok: true, permission: permissionPayload(req.user.id), status: 'approved' });
  }
  if (!isJobEligibleRole(req.user.role)) {
    return res.status(403).json({
      error: 'Job publishing is limited to Optical Companies, Trainers and Recruiters.'
    });
  }
  const existing = getJobPermission(req.user.id);
  if (existing && existing.status === 'approved') {
    return res.json({ ok: true, permission: permissionPayload(req.user.id), status: 'approved' });
  }
  const note = optionalText(req.body?.note, 500);
  const now = new Date().toISOString();
  if (existing) {
    db.prepare(
      `UPDATE job_permissions SET status = 'pending', note = ?, requested_at = ? WHERE user_id = ?`
    ).run(note || existing.note, now, req.user.id);
  } else {
    db.prepare(
      `INSERT INTO job_permissions (user_id, status, note) VALUES (?, 'pending', ?)`
    ).run(req.user.id, note);
  }

  notifyAdmins({
    actorId: req.user.id,
    type: 'job_access',
    title: 'New job publishing request',
    body: `${req.user.name} requested permission to publish jobs.`,
    link: '/admin?tab=access'
  });
  return res.status(201).json({ ok: true, permission: permissionPayload(req.user.id), status: 'pending' });
});

app.get('/api/jobs/:id', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const row = db.prepare(`${jobSelect()} WHERE j.id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'Job not found.' });
  const isOwner = row.user_id === req.user.id;
  if (row.status === 'removed' && !isOwner && !req.user.isAdmin) {
    return res.status(404).json({ error: 'Job not found.' });
  }
  return res.json({ job: publicJob(row, req.user) });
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

app.post('/api/jobs', requireAuth, (req, res, next) => {
  try {
    const access = jobPostingAccess(req.user);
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
      return res.status(403).json({
        error: 'Your organization is not approved to publish jobs yet. Request access from the Jobs page.'
      });
    }

    const { errors, job } = validateJobFields(req.body, null);
    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ error: 'Please correct the highlighted job details.', fields: errors });
    }

    const result = db
      .prepare(
        `INSERT INTO jobs (
          user_id, title, company_name, description, category, qualifications, skills,
          experience_required, location, employment_type, salary, deadline,
          application_link, contact_email, contact_phone, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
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
        job.contactPhone || null
      );
    const row = db.prepare(`${jobSelect()} WHERE j.id = ?`).get(result.lastInsertRowid);
    return res.status(201).json({ ok: true, job: publicJob(row, req.user) });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/jobs/:id', requireAuth, (req, res, next) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    const existing = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Job not found.' });
    if (existing.user_id !== req.user.id && !req.user.isAdmin) {
      return res.status(403).json({ error: 'You can only manage your own job posts.' });
    }

    const requestedStatus = optionalText(req.body?.status, 20);
    if (requestedStatus && !['active', 'closed', 'removed'].includes(requestedStatus)) {
      return res.status(400).json({ error: 'Choose a valid job status.' });
    }

    const wantsActivation = requestedStatus === 'active' && existing.status !== 'active';
    if (wantsActivation && existing.user_id === req.user.id && !req.user.isAdmin) {
      const access = jobPostingAccess(req.user);
      const activeExcludingThis = activeJobCount(req.user.id) - (effectiveJobStatus(existing) === 'active' ? 1 : 0);
      if (access.status !== 'approved') {
        return res.status(403).json({ error: 'Your organization is not approved to publish jobs.' });
      }
      if (access.limit !== null && activeExcludingThis >= access.limit) {
        return res.status(403).json({
          error: `You have reached your active job posting limit (${access.limit}).`
        });
      }
    }

    const { errors, job } = validateJobFields(req.body, existing);
    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ error: 'Please correct the highlighted job details.', fields: errors });
    }

    const status = requestedStatus || existing.status;
    db.prepare(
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
      job.contactPhone || null,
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

    const row = db.prepare(`${jobSelect()} WHERE j.id = ?`).get(id);
    return res.json({ ok: true, job: publicJob(row, req.user) });
  } catch (error) {
    return next(error);
  }
});

app.delete('/api/jobs/:id', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const existing = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Job not found.' });
  if (existing.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'You can only remove your own job posts.' });
  }
  db.prepare('UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?').run(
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

app.get('/api/notifications', requireAuth, (req, res) => {
  const rows = db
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

app.get('/api/notifications/unread-count', requireAuth, (req, res) => {
  const count = db
    .prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(req.user.id).count;
  return res.json({ count });
});

app.post('/api/notifications/read-all', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1, read_at = ? WHERE user_id = ? AND is_read = 0').run(
    new Date().toISOString(),
    req.user.id
  );
  return res.json({ ok: true });
});

app.post('/api/notifications/:id/read', requireAuth, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  db.prepare(
    'UPDATE notifications SET is_read = 1, read_at = ? WHERE id = ? AND user_id = ?'
  ).run(new Date().toISOString(), id, req.user.id);
  return res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Reporting API
// ---------------------------------------------------------------------------

app.post('/api/reports', requireAuth, (req, res) => {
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
  const target = db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(targetId);
  if (!target) return res.status(404).json({ error: 'The reported item no longer exists.' });

  const duplicate = db
    .prepare(
      `SELECT id FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = 'open'`
    )
    .get(req.user.id, targetType, targetId);
  if (duplicate) return res.json({ ok: true, message: 'This report is already being reviewed.' });

  db.prepare(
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
// Admin API - every route is protected on the server, not just in the UI.
// ---------------------------------------------------------------------------

app.get('/api/admin/stats', requireAdmin, (req, res) => {
  const count = (sql, ...params) => db.prepare(sql).get(...params).count;
  const stats = {
    users: count('SELECT COUNT(*) AS count FROM users'),
    activeUsers: count('SELECT COUNT(*) AS count FROM users WHERE is_blocked = 0'),
    blockedUsers: count('SELECT COUNT(*) AS count FROM users WHERE is_blocked = 1'),
    admins: count('SELECT COUNT(*) AS count FROM users WHERE is_admin = 1'),
    posts: count('SELECT COUNT(*) AS count FROM posts'),
    comments: count('SELECT COUNT(*) AS count FROM post_comments'),
    jobs: count('SELECT COUNT(*) AS count FROM jobs'),
    activeJobs: count(
      `SELECT COUNT(*) AS count FROM jobs WHERE status = 'active'
       AND (deadline IS NULL OR deadline = '' OR deadline >= date('now'))`
    ),
    pendingPermissions: count(
      "SELECT COUNT(*) AS count FROM job_permissions WHERE status = 'pending'"
    ),
    approvedPublishers: count(
      "SELECT COUNT(*) AS count FROM job_permissions WHERE status = 'approved'"
    ),
    openReports: count("SELECT COUNT(*) AS count FROM reports WHERE status = 'open'"),
    connections: count("SELECT COUNT(*) AS count FROM connections WHERE status = 'accepted'"),
    newUsers7d: count(
      "SELECT COUNT(*) AS count FROM users WHERE created_at >= datetime('now', '-7 days')"
    ),
    posts7d: count(
      "SELECT COUNT(*) AS count FROM posts WHERE created_at >= datetime('now', '-7 days')"
    )
  };
  const roles = db
    .prepare('SELECT role, COUNT(*) AS count FROM users GROUP BY role ORDER BY count DESC')
    .all()
    .map((row) => ({ role: row.role, label: roleLabel(row.role), count: row.count }));
  const recentActions = db
    .prepare(
      `SELECT a.*, u.name AS admin_name FROM admin_actions a
       LEFT JOIN users u ON u.id = a.admin_id
       ORDER BY a.id DESC LIMIT 8`
    )
    .all();
  return res.json({ stats, roles, recentActions });
});

app.get('/api/admin/users', requireAdmin, (req, res) => {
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
    sql += ' AND (u.name LIKE @query OR u.email LIKE @query OR u.organization_name LIKE @query)';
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
  const users = db.prepare(sql).all(params).map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone || '',
    role: row.role,
    roleLabel: roleLabel(row.role),
    organizationName: row.organization_name || '',
    profilePicture: row.profile_picture || '',
    isAdmin: Boolean(row.is_admin),
    isBlocked: Boolean(row.is_blocked),
    blockedReason: row.blocked_reason || '',
    createdAt: row.created_at,
    permissionStatus: row.permission_status || 'none',
    jobLimit: row.job_limit,
    postCount: Number(row.post_count || 0),
    jobCount: Number(row.job_count || 0)
  }));
  return res.json({ users });
});

app.patch('/api/admin/users/:id', requireAdmin, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const action = optionalText(req.body?.action, 30);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (id === req.user.id && ['block', 'suspend', 'revoke_admin'].includes(action)) {
    return res.status(400).json({ error: 'You cannot apply this action to your own admin account.' });
  }

  const reason = optionalText(req.body?.reason, 300);
  if (action === 'block' || action === 'suspend') {
    db.prepare('UPDATE users SET is_blocked = 1, blocked_reason = ?, updated_at = ? WHERE id = ?').run(
      reason || (action === 'suspend' ? 'Account suspended by an administrator.' : 'Blocked by an administrator.'),
      new Date().toISOString(),
      id
    );
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    logAdminAction(req, `user.${action}`, 'user', id, reason || `User ${action}ed`);
    createNotification(id, {
      actorId: req.user.id,
      type: 'moderation',
      title: action === 'suspend' ? 'Your account was suspended' : 'Your account was blocked',
      body: reason || 'Please contact the Optical Community administrator for more information.',
      link: '/'
    });
  } else if (action === 'unblock') {
    db.prepare('UPDATE users SET is_blocked = 0, blocked_reason = NULL, updated_at = ? WHERE id = ?').run(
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
    db.prepare('UPDATE users SET is_admin = 1, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      id
    );
    logAdminAction(req, 'user.grant_admin', 'user', id, `${target.name} granted admin access`);
    createNotification(id, {
      actorId: req.user.id,
      type: 'admin',
      title: 'You now have administrator access',
      body: 'The Admin Dashboard is available in your account menu.',
      link: '/admin'
    });
  } else if (action === 'revoke_admin') {
    db.prepare('UPDATE users SET is_admin = 0, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      id
    );
    logAdminAction(req, 'user.revoke_admin', 'user', id, `${target.name} lost admin access`);
  } else {
    return res.status(400).json({ error: 'Choose a valid admin action.' });
  }

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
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

app.get('/api/admin/job-permissions', requireAdmin, (req, res) => {
  const status = optionalText(req.query.status, 20);
  const params = {};
  let sql = `SELECT jp.*, u.name, u.email, u.role, u.organization_name, u.is_blocked,
      (SELECT COUNT(*) FROM jobs j WHERE j.user_id = u.id AND j.status = 'active'
        AND (j.deadline IS NULL OR j.deadline = '' OR j.deadline >= date('now'))) AS active_count,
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
  const requests = db.prepare(sql).all(params).map((row) => ({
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

app.patch('/api/admin/job-permissions/:userId', requireAdmin, (req, res) => {
  const userId = Number.parseInt(req.params.userId, 10);
  const action = optionalText(req.body?.action, 20);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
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

  const existing = getJobPermission(userId);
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
    db.prepare(
      `UPDATE job_permissions SET status = ?, job_limit = ?, reviewed_at = ?, reviewed_by = ?
       WHERE user_id = ?`
    ).run(status, jobLimit, now, req.user.id, userId);
  } else {
    db.prepare(
      `INSERT INTO job_permissions (user_id, status, job_limit, reviewed_at, reviewed_by)
       VALUES (?, ?, ?, ?, ?)`
    ).run(userId, status, jobLimit, now, req.user.id);
  }

  if (status === 'revoked' || status === 'suspended') {
    db.prepare(
      `UPDATE jobs SET status = 'closed', updated_at = ?
       WHERE user_id = ? AND status = 'active'`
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

  return res.json({ ok: true, permission: permissionPayload(userId), status });
});

app.get('/api/admin/jobs', requireAdmin, (req, res) => {
  const search = optionalText(req.query.search, 120);
  const status = optionalText(req.query.status, 20);
  const params = {};
  let sql = `${jobSelect()} WHERE 1 = 1`;
  if (['active', 'closed', 'removed', 'pending'].includes(status)) {
    sql += ' AND j.status = @status';
    params.status = status;
  }
  if (search) {
    sql += ' AND (j.title LIKE @query OR j.company_name LIKE @query)';
    params.query = `%${search}%`;
  }
  sql += ' ORDER BY j.id DESC LIMIT 300';
  const rows = db.prepare(sql).all(params);
  return res.json({ jobs: rows.map((row) => publicJob(row, req.user)) });
});

app.patch('/api/admin/jobs/:id', requireAdmin, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const action = optionalText(req.body?.action, 20);
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!job) return res.status(404).json({ error: 'Job not found.' });
  const statusMap = { remove: 'removed', close: 'closed', restore: 'active' };
  const status = statusMap[action];
  if (!status) return res.status(400).json({ error: 'Choose a valid job moderation action.' });

  db.prepare('UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?').run(
    status,
    new Date().toISOString(),
    id
  );
  logAdminAction(req, `job.${action}`, 'job', id, `${job.title}`);
  createNotification(job.user_id, {
    actorId: req.user.id,
    type: 'job_decision',
    title: action === 'remove' ? 'Your job post was removed' : action === 'close' ? 'Your job post was closed' : 'Your job post was restored',
    body: `“${job.title}” was updated by a platform administrator.`,
    link: action === 'remove' ? '/jobs' : `/jobs/${id}`
  });
  const row = db.prepare(`${jobSelect()} WHERE j.id = ?`).get(id);
  return res.json({ ok: true, job: publicJob(row, req.user) });
});

app.get('/api/admin/reports', requireAdmin, (req, res) => {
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
  const reports = db.prepare(sql).all(params).map((row) => ({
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

app.patch('/api/admin/reports/:id', requireAdmin, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const action = optionalText(req.body?.action, 20);
  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
  if (!report) return res.status(404).json({ error: 'Report not found.' });
  if (!['resolve', 'dismiss'].includes(action)) {
    return res.status(400).json({ error: 'Choose a valid report decision.' });
  }
  db.prepare('UPDATE reports SET status = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?').run(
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

app.get('/api/admin/actions', requireAdmin, (req, res) => {
  const actions = db
    .prepare(
      `SELECT a.*, u.name AS admin_name FROM admin_actions a
       LEFT JOIN users u ON u.id = a.admin_id
       ORDER BY a.id DESC LIMIT 300`
    )
    .all()
    .map((row) => ({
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

app.use('/api', (req, res) => {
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

app.get('/dashboard', requireAuthPage, sendDashboard);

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
    '/settings'
  ],
  requireAuthPage,
  sendAppShell
);

app.get('/admin', requireAdminPage, sendAppShell);
app.get('/admin/:tab', requireAdminPage, sendAppShell);

// Uploaded images may live outside `public` when UPLOAD_DIR points at a
// persistent volume. Serve them explicitly so both layouts work.
app.use(
  '/uploads',
  express.static(UPLOAD_DIR, {
    fallthrough: true,
    maxAge: IS_PRODUCTION ? '7d' : 0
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
