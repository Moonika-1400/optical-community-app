'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const databaseFile = process.env.DB_FILE
  ? path.resolve(process.cwd(), process.env.DB_FILE)
  : path.join(__dirname, 'optical.db');

if (databaseFile !== ':memory:') {
  fs.mkdirSync(path.dirname(databaseFile), { recursive: true });
}

const db = new Database(databaseFile);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

const ALLOWED_ROLES = [
  'student',
  'optometrist',
  'optician',
  'optical_technician',
  'shop_owner',
  'company',
  'trainer',
  'recruiter',
  'professional', // legacy - preserved for existing accounts
  'employer' // legacy - preserved for existing accounts
];

function tableExists(name) {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
}

function columnNames(table) {
  if (!tableExists(table)) return new Set();
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name));
}

function ensureColumn(table, column, definition) {
  const columns = columnNames(table);
  if (!columns.has(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// Base schema. Existing installations are migrated below without losing data.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    phone TEXT,
    role TEXT NOT NULL CHECK (role IN ('student','optometrist','optician','optical_technician','shop_owner','company','trainer','recruiter','professional','employer')),
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL,
    remember INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
`);

// Legacy migration: add phone column.
ensureColumn('users', 'phone', 'TEXT');

// Expand users schema for social/recruitment platform.
ensureColumn('users', 'bio', 'TEXT');
ensureColumn('users', 'headline', 'TEXT');
ensureColumn('users', 'skills', 'TEXT');
ensureColumn('users', 'experience', 'TEXT');
ensureColumn('users', 'location', 'TEXT');
ensureColumn('users', 'education', 'TEXT');
ensureColumn('users', 'website', 'TEXT');
ensureColumn('users', 'organization_name', 'TEXT');
ensureColumn('users', 'company_size', 'TEXT');
ensureColumn('users', 'founded', 'TEXT');
ensureColumn('users', 'profile_picture', 'TEXT');
ensureColumn('users', 'is_admin', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'is_blocked', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'blocked_reason', 'TEXT');
ensureColumn('users', 'updated_at', 'TEXT');

// Migrate role CHECK constraint to include all 8 roles + legacy roles.
// SQLite cannot ALTER CHECK; rebuild table safely in a transaction.
const userTableSql = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
  .get()?.sql || '';
const needsRoleMigration =
  !userTableSql.includes("'optometrist'") || !userTableSql.includes("'company'");

if (needsRoleMigration) {
  db.pragma('foreign_keys = OFF');
  const migrateUsers = db.transaction(() => {
    db.exec(`
      DROP TABLE IF EXISTS users_new;

      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        phone TEXT,
        role TEXT NOT NULL CHECK (role IN (
          'student','optometrist','optician','optical_technician','shop_owner',
          'company','trainer','recruiter','professional','employer'
        )),
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        bio TEXT,
        headline TEXT,
        skills TEXT,
        experience TEXT,
        location TEXT,
        education TEXT,
        website TEXT,
        organization_name TEXT,
        company_size TEXT,
        founded TEXT,
        profile_picture TEXT,
        is_admin INTEGER NOT NULL DEFAULT 0,
        is_blocked INTEGER NOT NULL DEFAULT 0,
        blocked_reason TEXT,
        updated_at TEXT
      );

      INSERT INTO users_new (
        id, name, email, phone, role, password_hash, created_at,
        bio, headline, skills, experience, location, education, website,
        organization_name, company_size, founded, profile_picture,
        is_admin, is_blocked, blocked_reason, updated_at
      )
      SELECT
        id, name, email, phone, role, password_hash, created_at,
        bio, headline, skills, experience, location, education, website,
        organization_name, company_size, founded, profile_picture,
        COALESCE(is_admin, 0), COALESCE(is_blocked, 0), blocked_reason, updated_at
      FROM users;

      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
    `);
  });
  migrateUsers();
  db.pragma('foreign_keys = ON');
}

db.exec(`
  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    image_path TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_posts_user_id ON posts(user_id);
  CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at DESC);

  CREATE TABLE IF NOT EXISTS post_likes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(post_id, user_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_post_likes_post_id ON post_likes(post_id);
  CREATE INDEX IF NOT EXISTS idx_post_likes_user_id ON post_likes(user_id);

  CREATE TABLE IF NOT EXISTS post_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    parent_id INTEGER,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_id) REFERENCES post_comments(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_post_comments_post_id ON post_comments(post_id);
  CREATE INDEX IF NOT EXISTS idx_post_comments_parent_id ON post_comments(parent_id);

  CREATE TABLE IF NOT EXISTS post_shares (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    user_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    requester_id INTEGER NOT NULL,
    receiver_id INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    UNIQUE(requester_id, receiver_id),
    FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_connections_requester ON connections(requester_id);
  CREATE INDEX IF NOT EXISTS idx_connections_receiver ON connections(receiver_id);

  CREATE TABLE IF NOT EXISTS job_permissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','revoked','suspended')),
    job_limit INTEGER, -- NULL means unlimited
    note TEXT,
    requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT,
    reviewed_by INTEGER,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    company_name TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    qualifications TEXT,
    skills TEXT,
    experience_required TEXT,
    location TEXT NOT NULL,
    employment_type TEXT NOT NULL CHECK (employment_type IN ('Full-time','Part-time','Internship','Training')),
    salary TEXT,
    deadline TEXT,
    application_link TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed','removed','pending')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_jobs_user_id ON jobs(user_id);
  CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
  CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at DESC);

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    actor_id INTEGER,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT,
    link TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id, is_read, created_at DESC);

  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id INTEGER NOT NULL,
    target_type TEXT NOT NULL CHECK (target_type IN ('post','comment','user','job')),
    target_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','dismissed')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_by INTEGER,
    reviewed_at TEXT,
    FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS admin_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id INTEGER,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE SET NULL
  );
`);

// Additions that are safe to apply to databases created by an earlier build.
ensureColumn('jobs', 'contact_email', 'TEXT');
ensureColumn('jobs', 'contact_phone', 'TEXT');
ensureColumn('jobs', 'company_logo', 'TEXT');
ensureColumn('notifications', 'read_at', 'TEXT');
ensureColumn('post_comments', 'parent_id', 'INTEGER');
ensureColumn('users', 'headline', 'TEXT');
ensureColumn('users', 'website', 'TEXT');
ensureColumn('users', 'organization_name', 'TEXT');
ensureColumn('users', 'company_size', 'TEXT');
ensureColumn('users', 'founded', 'TEXT');

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
  CREATE INDEX IF NOT EXISTS idx_users_is_admin ON users(is_admin);
  CREATE INDEX IF NOT EXISTS idx_jobs_deadline ON jobs(deadline);
  CREATE INDEX IF NOT EXISTS idx_job_permissions_status ON job_permissions(status);
  CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);
  CREATE INDEX IF NOT EXISTS idx_admin_actions_created_at ON admin_actions(created_at DESC);
`);

// Seed a minimal admin account only if no users exist at all and no admin exists.
// This is not a demo login; password is random and printed once to server log.
// To avoid creating surprise credentials, we only do this when ADMIN_EMAIL and
// ADMIN_PASSWORD env vars are explicitly provided.
(function ensureAdminFromEnv() {
  const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = String(process.env.ADMIN_PASSWORD || '');
  if (!adminEmail || !adminPassword) return;
  const existing = db.prepare('SELECT id, is_admin FROM users WHERE email = ?').get(adminEmail);
  if (existing) {
    if (!existing.is_admin) db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(existing.id);
    return;
  }
  // Only create if env is explicitly set; do not create random demo accounts.
  const bcrypt = require('bcryptjs');
  const hash = bcrypt.hashSync(adminPassword, 12);
  db.prepare(
    `INSERT INTO users (name, email, role, password_hash, is_admin)
     VALUES (?, ?, 'company', ?, 1)`
  ).run('Platform Administrator', adminEmail, hash);
})();

module.exports = db;
module.exports.databaseFile = databaseFile;
