# Role-Wise Testing Checklist (Mentor Readiness) — Corrected

## Permission Matrix (from backend code)

| Role | Job Publishing Eligible | Needs Job Approval | Can Teach (courses/live) | Needs Teaching Approval | Verified Profession Affects Job Eligibility |
|---|---|---|---|---|---|
| student | No | n/a | No | n/a | Yes (as applicant) |
| optometrist | No | n/a | No | n/a | Yes (as applicant) |
| optician | No | n/a | No | n/a | Yes (as applicant) |
| optical_technician | No | n/a | No | n/a | Yes (as applicant) |
| shop_owner | Yes | Yes | No | n/a | Yes (as applicant) |
| company | Yes | Yes | No | n/a | Yes (as applicant) |
| trainer | Yes | Yes | Yes | Yes | Yes (as applicant) |
| recruiter | Yes | Yes | Yes | Yes | Yes (as applicant) |
| admin | Yes (auto-approved) | No | Yes | No | n/a |

Note: `shop_owner` is not in `JOB_ELIGIBLE_ROLES` (`company`, `trainer`, `recruiter`). The README mentions shops can post, but the backend does not allow it. This is a documentation/code discrepancy, not changed here.

## Permission Concepts
- Job publishing approval: separate `job_permissions` record approved by admin. Required for company/trainer/recruiter.
- Teaching approval: `trainer_approved` flag on user, set by admin. Required for trainer/recruiter.
- Verified profession: `verified_profession` set by admin in People. Used for job eligibility of applicants. Separate from job publishing or teaching approval.
- Unauthorized API requests return HTTP 403 from backend (not just hidden UI).

## 1. Registration and Login
- [ ] Register each role via /api/register with valid data.
- [ ] Verify role stored in users.role.
- [ ] Log in; receive session cookie.
- [ ] Log out; session ends.
- [ ] Re-login restores session.
- Automated: test/auth.test.js. Browser: registration UI.

## 2. Common Features (all roles)
- [ ] View feed; create text/image post.
- [ ] Like, comment, reply, share post.
- [ ] Browse directory; search/filter by role.
- [ ] Send/accept connection request.
- [ ] Personal chat: text + attachment.
- [ ] Group chat: create + send.
- [ ] Browse jobs; view detail.
- [ ] Browse courses; view detail.
- [ ] Notifications; mark read.
- [ ] View/edit profile; upload picture.
- Automated: test/features.test.js. Browser: end-to-end.

## 3. Role-Specific Permissions
- [ ] student/optometrist/optician/optical_technician: POST /api/jobs returns 403.
- [ ] student/optometrist/optician/optical_technician/shop_owner: POST /api/courses returns 403; POST /api/live-classes returns 403.
- [ ] company/trainer/recruiter: can request job publishing; status pending until admin approval.
- [ ] trainer/recruiter: can create courses/live classes only after trainer_approved.
- [ ] Job eligibility uses verified_profession (admin-set), not self-declared role.
- Negative tests: direct API calls without permission must return 403.
- Automated: test/course-access.test.js, test/live-class-security.test.js. Browser: permission messages.

## 4. Admin Panel and Approvals
- [ ] Admin login to Admin Panel URL.
- [ ] Dashboard stats.
- [ ] Search/filter users.
- [ ] Approve job publishing; set active job limit.
- [ ] Revoke/suspend publishing (closes active jobs).
- [ ] Approve trainer for teaching.
- [ ] Approve/reject pending jobs.
- [ ] View organizations, courses, live classes.
- [ ] View payments/subscriptions; activate/cancel.
- [ ] View activity/audit log.
- Automated: none (admin UI). Browser: full admin flow.

## 5. Subscription, Courses, Completion, Certificates
- [ ] Free user enrolls in free course: allowed.
- [ ] Free user enrolls in paid course: blocked (frontend + API 403).
- [ ] Admin activates paid subscription.
- [ ] User enrolls in paid course: allowed.
- [ ] Admin cancels/expires subscription.
- [ ] User cannot enroll in new paid courses.
- [ ] Already enrolled user continues and completes course.
- [ ] Certificate issued on completion.
- [ ] Certificate viewable/downloadable by owner only.
- [ ] Previously earned certificate remains accessible after expiry.
- Negative tests: certificate access by non-owner returns 404; expired subscription enrollment returns 403.
- Automated: test/course-access.test.js. Browser: subscription flow.

## 6. Chat Privacy
- [ ] Non-member cannot fetch messages (403).
- [ ] Non-member cannot send message (403).
- [ ] Group conversation visible only to members.
- Negative tests: direct API requests by non-members return 403.
- Automated: test/chat-receipts.test.js. Browser: chat privacy.

## 7. Deployed Verification
- [ ] User Panel URL loads; /api/health returns ok.
- [ ] Admin Panel URL loads and calls user panel API.
- [ ] Login works on deployed site.
- [ ] Common features work after refresh.
- [ ] Mobile and desktop layouts render.
- Automated: curl health check. Browser: manual walkthrough.

## 8. Refresh and Re-Login Persistence
- [ ] After refresh, session persists and data remains.
- [ ] After logout and re-login, data and permissions persist.
- [ ] Verified profession and approvals persist after re-login.
- Browser: manual.

## Automated vs Browser
- Automated: registration/login, role permissions, course access, chat receipts, encryption, migrations (npm test, 203 pass / 1 skip).
- Browser required: UI layout, navigation, attachments, live class links, admin workflows, subscription UI, certificate PDF download, refresh persistence, negative API checks.

## Notes
- No accounts created, no data changed, no deployments made during this checklist preparation.
- Sample data plan is suspended per user instruction.