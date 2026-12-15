-- Phase 4: job-specific application forms.
--
-- The tables already exist from migration 004. This migration only widens the
-- allowed field types so a recruiter can use a dropdown. It is additive and
-- safe to rerun: the old constraint is dropped if present and replaced with the
-- same list plus `dropdown`.
--
-- Existing rows keep their values. No column or row is removed.

ALTER TABLE job_requirements
  DROP CONSTRAINT IF EXISTS job_requirements_field_type_check;

ALTER TABLE job_requirements
  ADD CONSTRAINT job_requirements_field_type_check
  CHECK (field_type IN ('text','textarea','select','dropdown','checkbox','number'));
