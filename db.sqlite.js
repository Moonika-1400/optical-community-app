'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const databaseFile = process.env.DB_FILE === ':memory:'
  ? ':memory:'
  : process.env.DB_FILE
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

// EyeConnect registration and professional profile fields. Additive only.
ensureColumn('users', 'eyeconnect_profession', 'TEXT');
ensureColumn('users', 'eyeconnect_profession_other', 'TEXT');
ensureColumn('users', 'eyeconnect_qualifications', 'TEXT');
ensureColumn('users', 'eyeconnect_qualification_other', 'TEXT');
ensureColumn('users', 'eyeconnect_workplace_type', 'TEXT');
ensureColumn('users', 'eyeconnect_workplace_other', 'TEXT');
ensureColumn('users', 'eyeconnect_work_name', 'TEXT');
ensureColumn('users', 'eyeconnect_work_state', 'TEXT');
ensureColumn('users', 'eyeconnect_work_district', 'TEXT');
ensureColumn('users', 'eyeconnect_work_city', 'TEXT');
ensureColumn('users', 'eyeconnect_study_college', 'TEXT');
ensureColumn('users', 'eyeconnect_study_state', 'TEXT');
ensureColumn('users', 'eyeconnect_study_district', 'TEXT');
ensureColumn('users', 'eyeconnect_study_city', 'TEXT');
ensureColumn('users', 'eyeconnect_state', 'TEXT');
ensureColumn('users', 'eyeconnect_district', 'TEXT');
ensureColumn('users', 'eyeconnect_city', 'TEXT');
ensureColumn('users', 'eyeconnect_experience', 'TEXT');
ensureColumn('users', 'eyeconnect_about', 'TEXT');
ensureColumn('users', 'profile_completed', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'phone_hash', 'TEXT');

// Security fixes: administrator-controlled profession and trainer approval.
// These values are never accepted from a member profile request.
ensureColumn('users', 'verified_profession', 'TEXT');
ensureColumn('users', 'verified_profession_at', 'TEXT');
ensureColumn('users', 'verified_profession_by', 'INTEGER');
ensureColumn('users', 'trainer_approved', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'trainer_approved_at', 'TEXT');
ensureColumn('users', 'trainer_approved_by', 'INTEGER');
ensureColumn('users', 'is_private', 'INTEGER NOT NULL DEFAULT 0');

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_users_phone_hash ON users(phone_hash);
  CREATE INDEX IF NOT EXISTS idx_users_verified_profession ON users(verified_profession);
  CREATE INDEX IF NOT EXISTS idx_users_eyeconnect_profession ON users(eyeconnect_profession);
  CREATE INDEX IF NOT EXISTS idx_users_eyeconnect_workplace ON users(eyeconnect_workplace_type);
  CREATE INDEX IF NOT EXISTS idx_users_eyeconnect_state ON users(eyeconnect_state, eyeconnect_district, eyeconnect_city);
  CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
  CREATE INDEX IF NOT EXISTS idx_users_is_admin ON users(is_admin);
  CREATE INDEX IF NOT EXISTS idx_users_is_private ON users(is_private);
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS stories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    media_path TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK (media_type IN ('image','video')),
    caption TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_stories_user ON stories(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_stories_expires ON stories(expires_at);

  CREATE TABLE IF NOT EXISTS story_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    story_id INTEGER NOT NULL,
    viewer_id INTEGER NOT NULL,
    viewed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(story_id, viewer_id),
    FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
    FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_story_views_story ON story_views(story_id);
`);

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_jobs_deadline ON jobs(deadline);
  CREATE INDEX IF NOT EXISTS idx_job_permissions_status ON job_permissions(status);
  CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);
  CREATE INDEX IF NOT EXISTS idx_admin_actions_created_at ON admin_actions(created_at DESC);
`);

// ---------------------------------------------------------------------------
// Phase 2 additions: job applications, chat, learning, live classes and
// subscriptions. All statements are additive and safe on existing databases.
// ---------------------------------------------------------------------------
db.exec(`
  CREATE TABLE IF NOT EXISTS job_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'submitted'
      CHECK (status IN ('submitted','shortlisted','accepted','rejected')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    UNIQUE(job_id, user_id),
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_job_applications_job ON job_applications(job_id);
  CREATE INDEX IF NOT EXISTS idx_job_applications_user ON job_applications(user_id);

  CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK (type IN ('direct','group')),
    title TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS conversation_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin')),
    last_read_at TEXT,
    last_delivered_message_id INTEGER,
    last_read_message_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(conversation_id, user_id),
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_conversation_members_user ON conversation_members(user_id);

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    attachment_path TEXT,
    attachment_type TEXT,
    attachment_name TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, id);

  CREATE TABLE IF NOT EXISTS courses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    summary TEXT,
    description TEXT,
    category TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT 'Beginner'
      CHECK (level IN ('Beginner','Intermediate','Advanced')),
    price INTEGER NOT NULL DEFAULT 0,
    is_published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_courses_published ON courses(is_published, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_courses_owner ON courses(user_id);

  CREATE TABLE IF NOT EXISTS lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('video','material','text')),
    content TEXT,
    video_url TEXT,
    material_path TEXT,
    material_name TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_lessons_course ON lessons(course_id, position);

  CREATE TABLE IF NOT EXISTS enrollments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT,
    UNIQUE(course_id, user_id),
    FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_enrollments_user ON enrollments(user_id);

  CREATE TABLE IF NOT EXISTS lesson_completions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(lesson_id, user_id),
    FOREIGN KEY (lesson_id) REFERENCES lessons(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS certificates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    course_id INTEGER NOT NULL,
    code TEXT NOT NULL UNIQUE,
    issued_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, course_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS live_classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    course_id INTEGER,
    title TEXT NOT NULL,
    description TEXT,
    scheduled_at TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL DEFAULT 60,
    meeting_url TEXT,
    recording_url TEXT,
    status TEXT NOT NULL DEFAULT 'scheduled'
      CHECK (status IN ('scheduled','live','ended','cancelled')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    FOREIGN KEY (trainer_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS idx_live_classes_time ON live_classes(scheduled_at);
  CREATE INDEX IF NOT EXISTS idx_live_classes_trainer ON live_classes(trainer_id);

  CREATE TABLE IF NOT EXISTS live_class_attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    class_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(class_id, user_id),
    FOREIGN KEY (class_id) REFERENCES live_classes(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS live_class_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    class_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (class_id) REFERENCES live_classes(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_live_class_messages ON live_class_messages(class_id, id);

  CREATE TABLE IF NOT EXISTS live_class_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    class_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    question TEXT NOT NULL,
    answer TEXT,
    answered_by INTEGER,
    answered_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (class_id) REFERENCES live_classes(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (answered_by) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS idx_live_class_questions ON live_class_questions(class_id, id);

  CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE,
    plan TEXT NOT NULL DEFAULT 'free',
    status TEXT NOT NULL DEFAULT 'active'
      CHECK (status IN ('active','pending','cancelled','expired')),
    started_at TEXT,
    expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    plan TEXT NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'USD',
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending','paid','refunded','failed')),
    reference TEXT,
    note TEXT,
    reviewed_by INTEGER,
    reviewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);
  CREATE INDEX IF NOT EXISTS idx_certificates_code ON certificates(code);
`);

// ---------------------------------------------------------------------------
// Mentor requirements foundation (mirrors migrations/004_mentor_requirements.sql).
// Additive only: existing tables and rows are left untouched.
// ---------------------------------------------------------------------------
db.exec(`
  CREATE TABLE IF NOT EXISTS activity_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id INTEGER,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_activity_events_user ON activity_events(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_activity_events_action ON activity_events(action, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_activity_events_target ON activity_events(target_type, target_id);
  CREATE INDEX IF NOT EXISTS idx_activity_events_created_at ON activity_events(created_at DESC);

  CREATE TABLE IF NOT EXISTS job_requirements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    label TEXT NOT NULL,
    field_type TEXT NOT NULL CHECK (field_type IN ('text','textarea','select','dropdown','checkbox','number')),
    options TEXT,
    is_required INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_job_requirements_job ON job_requirements(job_id, position);

  CREATE TABLE IF NOT EXISTS job_application_answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    application_id INTEGER NOT NULL,
    requirement_id INTEGER,
    label TEXT NOT NULL,
    field_type TEXT NOT NULL,
    answer TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (application_id) REFERENCES job_applications(id) ON DELETE CASCADE,
    FOREIGN KEY (requirement_id) REFERENCES job_requirements(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS idx_job_application_answers_application
    ON job_application_answers(application_id);
`);

// Older databases created job_requirements without the `dropdown` type. SQLite
// cannot change a CHECK constraint in place, so rebuild the empty/early table
// with foreign keys off. No row is lost and answers keep their copied labels.
(function ensureRequirementTypes() {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'job_requirements'")
    .get();
  if (!row || row.sql.includes("'dropdown'")) return;
  db.pragma('foreign_keys = OFF');
  db.exec(`
    CREATE TABLE job_requirements_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      label TEXT NOT NULL,
      field_type TEXT NOT NULL CHECK (field_type IN ('text','textarea','select','dropdown','checkbox','number')),
      options TEXT,
      is_required INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );
    INSERT INTO job_requirements_new
      (id, job_id, label, field_type, options, is_required, position, created_at)
      SELECT id, job_id, label, field_type, options, is_required, position, created_at
      FROM job_requirements;
    DROP TABLE job_requirements;
    ALTER TABLE job_requirements_new RENAME TO job_requirements;
    CREATE INDEX IF NOT EXISTS idx_job_requirements_job ON job_requirements(job_id, position);
  `);
  db.pragma('foreign_keys = ON');
})();

// Columns added after the tables above were first created.
ensureColumn('jobs', 'eligible_categories', 'TEXT');
ensureColumn('job_applications', 'resume_path', 'TEXT');
ensureColumn('job_applications', 'resume_name', 'TEXT');
ensureColumn('job_applications', 'resume_mime', 'TEXT');
ensureColumn('job_applications', 'resume_size', 'INTEGER');

// P1 Stage 1: chat delivery and read receipts (mirrors
// migrations/008_chat_receipts.sql). Additive only. The backfill runs once,
// when the columns are first added, so later messages stay undelivered until
// a recipient acknowledges them.
(function ensureChatReceiptColumns() {
  const existing = columnNames('conversation_members');
  const firstRun =
    !existing.has('last_delivered_message_id') || !existing.has('last_read_message_id');
  db.exec('BEGIN');
  try {
    ensureColumn('conversation_members', 'last_delivered_message_id', 'INTEGER');
    ensureColumn('conversation_members', 'last_read_message_id', 'INTEGER');
    if (firstRun) {
      db.exec(`
        UPDATE conversation_members SET last_delivered_message_id = (
          SELECT MAX(m.id) FROM messages m
          WHERE m.conversation_id = conversation_members.conversation_id
        ) WHERE last_delivered_message_id IS NULL;

        UPDATE conversation_members SET last_read_message_id = (
          SELECT MAX(m.id) FROM messages m
          WHERE m.conversation_id = conversation_members.conversation_id
            AND m.user_id <> conversation_members.user_id
            AND conversation_members.last_read_at IS NOT NULL
            AND datetime(m.created_at) < datetime(conversation_members.last_read_at)
        ) WHERE last_read_message_id IS NULL;
      `);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
})();

// Step 3, Stage 1: encrypted key-verification canary. Additive only.
db.exec(`
  CREATE TABLE IF NOT EXISTS app_metadata (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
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
  const bcryptRounds = Math.min(14, Math.max(10, Number.parseInt(process.env.BCRYPT_ROUNDS, 10) || 12));
  const hash = bcrypt.hashSync(adminPassword, bcryptRounds);
  db.prepare(
    `INSERT INTO users (name, email, role, password_hash, is_admin)
     VALUES (?, ?, 'company', ?, 1)`
  ).run('Platform Administrator', adminEmail, hash);
})();

module.exports = db;
module.exports.databaseFile = databaseFile;
