'use strict';

process.env.DATABASE_URL = '';
process.env.DATABASE_MIGRATION_URL = '';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
require('dotenv').config();
process.env.DATABASE_URL = '';
process.env.DATABASE_MIGRATION_URL = '';
const dbModule = require('../db');
const bcrypt = require('bcryptjs');

(async function main() {
  const db = dbModule;
  // Only seed when the database is effectively empty.
  const userCount = (await db.prepare('SELECT COUNT(*) AS count FROM users').get()).count;
  if (userCount > 3) {
    console.log('Database already has users; skipping seed.');
    process.exit(0);
  }

  const hash = bcrypt.hashSync('DemoPass123!', 10);

  const users = [
    ['Aisha Rahman', 'aisha.rahman@example.test', 'student', 0],
    ['Dr. Daniel Mwangi', 'daniel.mwangi@example.test', 'optometrist', 0],
    ['Grace Adeyemi', 'grace.adeyemi@example.test', 'optician', 0],
    ['VisionCare Instruments', 'team@visioncare.example.test', 'company', 0],
    ['Dr. Sofia Almeida', 'sofia.almeida@example.test', 'trainer', 0],
    ['Marcus Bell', 'marcus.bell@example.test', 'recruiter', 0]
  ];

  const userIds = [];
  for (const [name, email, role, isAdmin] of users) {
    const info = await db.prepare(
      `INSERT INTO users (name, email, role, password_hash, is_admin, is_blocked) VALUES (?, ?, ?, ?, ?, 0)`
    ).run(name, email, role, hash, isAdmin);
    userIds.push(info.lastInsertRowid);
  }

  // Job permissions for company/trainer/recruiter
  for (const uid of [userIds[3], userIds[4], userIds[5]]) {
    await db.prepare(
      `INSERT INTO job_permissions (user_id, status, requested_at, reviewed_at) VALUES (?, 'approved', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
    ).run(uid);
  }

  // Jobs
  const jobs = [
    [userIds[3], 'Optometrist — Paediatric Clinic', 'VisionCare Instruments', 'Optometry role', 'optometry', 'Hyderabad', 'Full-time', 'active'],
    [userIds[5], 'Dispensing Optician', 'Marcus Bell Recruitment', 'Optician role', 'opticianry', 'Bengaluru', 'Full-time', 'pending'],
    [userIds[3], 'Optical Laboratory Technician', 'VisionCare Instruments', 'Lab role', 'lab', 'Chennai', 'Full-time', 'active']
  ];
  for (const j of jobs) {
    await db.prepare(
      `INSERT INTO jobs (user_id, title, company_name, description, category, location, employment_type, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(...j);
  }

  // Courses
  await db.prepare(
    `INSERT INTO courses (user_id, title, summary, description, category, level, price, is_published) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(userIds[4], 'Clinical Refraction Foundations', 'Basics', 'Refraction basics', 'Optometry', 'Beginner', 0, 1);
  await db.prepare(
    `INSERT INTO courses (user_id, title, summary, description, category, level, price, is_published) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(userIds[4], 'Contact Lens Fitting Essentials', 'CL fitting', 'Contact lens', 'Optometry', 'Intermediate', 100, 0);

  // Live class
  const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  await db.prepare(
    `INSERT INTO live_classes (trainer_id, title, description, scheduled_at, duration_minutes, status) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(userIds[4], 'Toric Lens Rotation — Live Case Clinic', 'Live clinic', future, 60, 'scheduled');

  // Subscriptions + payments
  for (const uid of [userIds[1], userIds[3]]) {
    await db.prepare(
      `INSERT INTO subscriptions (user_id, plan, status, started_at) VALUES (?, 'growth', 'active', CURRENT_TIMESTAMP)`
    ).run(uid);
  }
  await db.prepare(
    `INSERT INTO payments (user_id, plan, amount, currency, status) VALUES (?, 'growth', 1900, 'USD', 'paid')`
  ).run(userIds[1]);
  await db.prepare(
    `INSERT INTO payments (user_id, plan, amount, currency, status) VALUES (?, 'growth', 1900, 'USD', 'pending')`
  ).run(userIds[3]);

  // Report
  await db.prepare(
    `INSERT INTO reports (reporter_id, target_type, target_id, reason, status) VALUES (?, 'user', ?, 'Spam', 'open')`
  ).run(userIds[0], userIds[5]);

  // Activity event
  await db.prepare(
    `INSERT INTO activity_events (user_id, action, target_type, target_id, details) VALUES (?, 'user.block', 'user', ?, 'Blocked spam account')`
  ).run(userIds[0], userIds[5]);

  console.log('Seeded demo data.');
  process.exit(0);
})();
