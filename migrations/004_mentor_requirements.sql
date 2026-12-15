-- Mentor requirements, Phase 1: database foundation.
--
-- Additive only. No existing column, table, index or row is changed, renamed
-- or dropped, so the running production schema stays compatible.
-- Timestamps stay TEXT with the same UTC format as migrations 001 and 003.

-- 1. Activity records for posts, likes, comments and job applications.
--    Action values are validated in the application, not with a CHECK, so new
--    activity types can be added later without another schema migration.
CREATE TABLE IF NOT EXISTS activity_events (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id INTEGER,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX IF NOT EXISTS idx_activity_events_user ON activity_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_events_action ON activity_events(action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_events_target ON activity_events(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_activity_events_created_at ON activity_events(created_at DESC);

-- 2. Recruiter eligibility. Holds a JSON array of category ids from
--    config/registration-options.js (for example ["student","optometrist"]).
--    NULL or '[]' means the job is open to every applicant.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS eligible_categories TEXT;

-- 3. Application questions defined by the recruiter for one job.
--    `options` holds a JSON array of choices for the `select` type.
CREATE TABLE IF NOT EXISTS job_requirements (
  id SERIAL PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  field_type TEXT NOT NULL CHECK (field_type IN ('text','textarea','number','select','checkbox')),
  options TEXT,
  is_required INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX IF NOT EXISTS idx_job_requirements_job ON job_requirements(job_id, position);

-- 4. Answers submitted by an applicant. The label and type are copied here so
--    an old application still shows what was asked, even if the recruiter later
--    edits or removes the question.
CREATE TABLE IF NOT EXISTS job_application_answers (
  id SERIAL PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES job_applications(id) ON DELETE CASCADE,
  requirement_id INTEGER REFERENCES job_requirements(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  field_type TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX IF NOT EXISTS idx_job_application_answers_application
  ON job_application_answers(application_id);

-- 5. Private resume attached to an application. The file lives in the private
--    upload storage, never in a public folder; resume_path is a storage key.
ALTER TABLE job_applications ADD COLUMN IF NOT EXISTS resume_path TEXT;
ALTER TABLE job_applications ADD COLUMN IF NOT EXISTS resume_name TEXT;
ALTER TABLE job_applications ADD COLUMN IF NOT EXISTS resume_mime TEXT;
ALTER TABLE job_applications ADD COLUMN IF NOT EXISTS resume_size INTEGER;
