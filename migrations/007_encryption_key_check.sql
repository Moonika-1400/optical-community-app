-- Step 3, Stage 1: encryption-key verification canary.
--
-- Additive only. One row holds an enc:v1: value created with the current key.
-- It contains a fixed, non-sensitive string, never a key or personal data.
-- Existing tables, columns and rows are untouched.

CREATE TABLE IF NOT EXISTS app_metadata (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);
