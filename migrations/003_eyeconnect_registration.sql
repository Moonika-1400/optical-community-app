-- EyeConnect registration and professional profile fields.
-- Additive only: no existing column, table or data is changed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_profession TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_profession_other TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_qualifications TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_qualification_other TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_workplace_type TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_workplace_other TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_work_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_work_state TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_work_district TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_work_city TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_study_college TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_study_state TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_study_district TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_study_city TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_state TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_district TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_city TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_experience TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS eyeconnect_about TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_completed INTEGER NOT NULL DEFAULT 0;
-- Deterministic lookup for mobile-number sign-in. The phone itself stays
-- encrypted; this column holds a one-way HMAC of the digits.
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_users_phone_hash ON users(phone_hash);
CREATE INDEX IF NOT EXISTS idx_users_eyeconnect_profession ON users(eyeconnect_profession);
CREATE INDEX IF NOT EXISTS idx_users_eyeconnect_workplace ON users(eyeconnect_workplace_type);
CREATE INDEX IF NOT EXISTS idx_users_eyeconnect_state ON users(eyeconnect_state, eyeconnect_district, eyeconnect_city);
