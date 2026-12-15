-- Security fix phase: administrator-controlled profession verification and
-- trainer approval. Additive only. Existing rows keep their current values, so
-- no member loses access until an administrator decides otherwise.
--
-- Job eligibility reads verified_profession only. A self-declared
-- eyeconnect_profession is never used for eligibility. Until an administrator
-- verifies a member, the member matches no restricted job category.

ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_profession TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_profession_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_profession_by INTEGER
  REFERENCES users(id) ON DELETE SET NULL;

-- Trainer privileges are separate from the trainer role. Only an approved
-- trainer (or an administrator) can create courses and live classes.
ALTER TABLE users ADD COLUMN IF NOT EXISTS trainer_approved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS trainer_approved_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS trainer_approved_by INTEGER
  REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_users_verified_profession ON users(verified_profession);
