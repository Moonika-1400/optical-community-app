'use strict';

/*
 * Shared constants and pure helpers for the mentor requirements.
 *
 * Phase 1 only defines this foundation. No route uses it yet; later phases
 * (eligibility, application forms, resume upload) import these helpers so the
 * rules stay the same on the server, the browser and in tests.
 */

const { professions } = require('./config/registration-options');

// Recruiter-selectable eligibility categories. They follow the registration
// professions, so "Student", "Optometrist" and "Doctor" are all available.
const ELIGIBILITY_CATEGORIES = professions.map((item) => ({
  value: item.id,
  label: item.label,
  role: item.role
}));

const ELIGIBILITY_VALUES = new Set(ELIGIBILITY_CATEGORIES.map((item) => item.value));

// A category also matches by role, so accounts created before the EyeConnect
// registration fields can still apply for jobs that list their role.
const ELIGIBILITY_ROLE_VALUES = new Set(
  ELIGIBILITY_CATEGORIES.map((item) => item.role).filter(Boolean)
);

// Application form field types. `text` is short text, `textarea` is long text,
// `select` is a single-choice radio group, `dropdown` is a picker and
// `checkbox` is a Yes/No answer. `number` stays for older rows.
const REQUIREMENT_TYPES = ['text', 'textarea', 'select', 'dropdown', 'checkbox', 'number'];

const RESUME_MAX_BYTES = 5 * 1024 * 1024;
const RESUME_MIME_TYPES = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx'
};

// Read a JSON array stored in a TEXT column. Invalid or empty data returns [].
function parseJsonArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function toJsonArray(values) {
  return JSON.stringify(Array.isArray(values) ? values : []);
}

// Keep only known eligibility categories, remove duplicates and empty values.
function normalizeEligibleCategories(value) {
  const list = parseJsonArray(value);
  const result = [];
  for (const item of list) {
    const id = typeof item === 'string' ? item.trim() : '';
    if (id && ELIGIBILITY_VALUES.has(id) && !result.includes(id)) result.push(id);
  }
  return result;
}

// An empty list means the job is open to everyone.
function isJobOpenToAll(value) {
  return normalizeEligibleCategories(value).length === 0;
}

// True when the user matches at least one selected category. Only an
// administrator-verified profession counts, so editing a self-declared
// profession or role can never unlock a restricted job. An empty list always
// matches.
function matchesEligibility(user, value) {
  const categories = normalizeEligibleCategories(value);
  if (!categories.length) return true;
  if (!user) return false;
  const profession = typeof user.verified_profession === 'string' ? user.verified_profession : '';
  return Boolean(profession) && categories.includes(profession);
}

module.exports = {
  ELIGIBILITY_CATEGORIES,
  ELIGIBILITY_VALUES,
  ELIGIBILITY_ROLE_VALUES,
  REQUIREMENT_TYPES,
  RESUME_MAX_BYTES,
  RESUME_MIME_TYPES,
  parseJsonArray,
  toJsonArray,
  normalizeEligibleCategories,
  isJobOpenToAll,
  matchesEligibility
};
