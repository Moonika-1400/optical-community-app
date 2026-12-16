# Optical Community

A LinkedIn-inspired professional network and recruitment platform for the optical
industry. Optical students, professionals, trainers, shops, companies and recruiters
can build profiles, share community posts, connect with each other, follow approved
job openings and receive notifications — all inside the existing Express + SQLite
application.

The original public site, registration, secure login, persistent sessions and
branding are preserved. The new authenticated app is a responsive, app-like web
experience (installable via a web app manifest); it is **not** a native Android/iOS
build.

## Stack

- **Runtime:** Node.js 20.19+ (tested on Node 24)
- **Backend:** Express 4
- **Database:** SQLite via `better-sqlite3` for local development/tests and rollback;
  **Supabase PostgreSQL** via `pg` in production
- **Uploads:** local disk in development; **private Supabase Storage** in production
- **Passwords:** `bcryptjs`, cost factor 12 (configurable)
- **Sessions:** opaque 256-bit random tokens in persistent `HttpOnly` cookies (30 days, 90 with
  remember me), stored as SHA-256 hashes in the database so restarts keep users signed in
- **Frontend:** semantic HTML, shared CSS and vanilla JavaScript modules (no build step)

## Features

### Accounts and roles

Registration offers eight optical roles:

| Role | Value |
| --- | --- |
| Optical Student | `student` |
| Optometrist | `optometrist` |
| Optician | `optician` |
| Optical Technician | `optical_technician` |
| Optical Shop Owner | `shop_owner` |
| Optical Company | `company` |
| Trainer / Educator | `trainer` |
| Recruiter | `recruiter` |

The legacy API values `professional` and `employer` remain accepted so existing
accounts and clients keep working. Authorization is always enforced on the server;
role labels are only presentation.

### Community feed

- Text and single-image posts (JPEG/PNG/WebP, validated by MIME **and** magic bytes).
- Edit and delete your own posts; owners and admins can remove comments.
- Likes, comments, threaded replies, share links and native sharing where supported.
- Pagination, search and author filtering.
- Stored as plain text and escaped when rendered, preventing stored XSS.

### My Network

- Discover members with search and role filters.
- Send, accept, decline and remove connections.
- Pending incoming/outgoing counts.

### Jobs and publishers

- Only users with the `company`, `trainer`, `recruiter` or `shop_owner` role can request job
  publishing access. Other roles cannot publish.
- Eligible organizations must be **approved by an administrator** before publishing.
  Approval is request-based; the server returns `403` for unapproved organizations.
- New job posts from approved organizations enter a **pending review queue** and become
  public only after an administrator approves them. Publishers cannot self-activate
  a pending job.
- Admins can approve, reject, revoke or suspend publishing access and set a per-user
  active job limit (`null` = unlimited). Limits are enforced on the server when a job
  is created or reopened.
- The integrated Admin → Organizations screen lists companies, recruiters and
  training institutes with their details, approval status and active jobs.
- Revoking/suspending closes that publisher's active jobs and pauses new posts.
- Public listings show only active, non-expired jobs from non-blocked publishers.
  Jobs are never fabricated; an empty result is a real empty state.
- Job detail pages offer application link, contact email and contact phone when the
  publisher supplied them.

### Notifications

Persistent notifications are created for likes, comments, replies, shares, connection
requests/acceptance, job access decisions and moderation. Users can mark one or all as
read; unread counts are available in the app shell.

### Admin Dashboard

Server-protected pages and APIs only (`users.is_admin`), with:

- Overview with real database statistics: users, companies, recruiters, training
  institutes, jobs, pending approvals, posts and recent activity.
- User search and filter, block/unblock/suspend, grant/revoke admin.
- Organizations review for companies, recruiters and training institutes, including
  approval/revocation, job limits and block/unblock.
- Job approval queue plus close/remove/restore moderation.
- Community and report moderation.
- Audit log of administrative actions.
- Credential management (change the administrator email/password).

Self-lockout guards prevent an admin from blocking, suspending or revoking their own
admin access. Non-admin page visits redirect to `/home`; non-admin API calls return
`403`.

### Responsive app shell

The authenticated screens share `views/app.html`, loaded only after the server checks
the session. It uses a fixed bottom dock on phones (with safe-area padding) and a
three-column layout on desktop. Admin uses a sidebar and tables on wide screens.

### Android and iOS apps (Expo)

The `mobile/` folder is the Expo app for Android and iOS. Native screens cover
login, the five-step registration wizard, the home feed, the professional
directory, connections and professional profile view/edit. They call the same API
and reuse the site's theme; the remaining features open in an in-app browser. Set
the public HTTPS URL in `mobile/app.json`, then follow `mobile/README.md` to produce
an Android APK (`npm run build:apk`), Android AAB (`npm run build:aab`) or iOS IPA
(`npm run build:ipa`) with EAS.

## Run locally on Windows

Open PowerShell in the project folder:

```powershell
npm install
npm start
```

Open **http://localhost:3000**.

Other commands:

```powershell
npm run dev    # restart automatically when server files change
npm test       # authentication + social/recruitment integration tests
```

The app reads `.env` automatically. A development `.env` is already present locally
and is ignored by Git. To recreate it:

```powershell
Copy-Item .env.example .env
```

`.env` options:

| Variable | Purpose | Development example |
| --- | --- | --- |
| `PORT` | HTTP port | `3000` |
| `NODE_ENV` | Enables production cookie/security behavior | `development` |
| `DB_FILE` | SQLite database path | `./optical.db` |
| `BCRYPT_ROUNDS` | Password hashing cost (10–14) | `12` |
| `APP_ORIGIN` | Exact allowed browser origin | `http://localhost:3000` |
| `APP_MOBILE_ORIGINS` | Comma-separated extra origins for the Expo browser build only | empty |
| `ADMIN_EMAIL` | Optional: seed this account as an admin on first start | empty |
| `ADMIN_PASSWORD` | Password for the seeded admin (only used with `ADMIN_EMAIL`) | empty |
| `UPLOAD_DIR` | Local upload directory (ignored when Supabase Storage is configured) | `./public/uploads` |
| `APP_ENCRYPTION_KEY` | 64-hex/base64 32-byte key for AES-256-GCM field encryption. Required in production; the server will not start without a valid key | generated |
| `DATABASE_URL` | PostgreSQL/Supabase Session Pooler URL (switches off SQLite) | empty |
| `DATABASE_MIGRATION_URL` | Owner/migration URL for `db:migrate`, `db:import`, `db:verify` | empty |
| `SUPABASE_URL` | Supabase project URL for Storage | empty |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Storage key (never sent to clients) | empty |
| `SUPABASE_STORAGE_BUCKET` | Private bucket name | `optical-uploads` |

No JWT signing secret is required. The session cookie contains a random, unguessable
token, and only its SHA-256 hash is stored in the database.

### Mobile app sign-in

The Expo app uses the same sessions table and token as the website, sent as
`Authorization: Bearer <token>` instead of a cookie. It asks for the token by
sending `X-Client-Type: mobile` (or `{ "client": "mobile" }` in the login body);
then `/api/login` adds `token` and `expiresAt` to the reply. Browsers get the
cookie only, so the web login reply is unchanged. `/api/logout` ends the session
for either method. Cross-origin browser calls are allowed only for the origins in
`APP_MOBILE_ORIGINS`, and only when the request carries a bearer token.

## Changing the admin login and encryption

Administrators can open **Admin Dashboard → Security** and change the admin email
and/or password in the browser. The current password is required and other sessions
are signed out when the password changes. From a terminal you can do the same:

```bash
npm run admin:set -- --email admin@example.com --password "a-long-unique-password"
```

Passwords are never stored in plain text: they are one-way **bcrypt** hashes. When
`APP_ENCRYPTION_KEY` is set, sensitive free-text fields (phone numbers and moderation
notes) are encrypted at rest with **AES-256-GCM**. Existing rows are encrypted
automatically on the next start. Keep the key secret and back it up — without it the
encrypted fields cannot be read. Email addresses remain readable because they are the
login identifier; use database disk encryption (Supabase/Postgres provides this) to
protect them at rest.

A stored value counts as encrypted only when it matches the full `enc:v1:`
structure (IV, authentication tag and ciphertext in hex). Ordinary text that
merely starts with `enc:v1:` is treated as plain text and is encrypted normally
when saved.

In production, a missing or invalid `APP_ENCRYPTION_KEY` stops the server at startup.
There is no fallback secret. A different but well-formed key also stops startup:
the first start stores a fixed, non-sensitive check value encrypted in
`app_metadata`, and every later start must decrypt it. Without that check, a
wrong key would look healthy while encrypted fields stayed unreadable.

For an older database that has no check value yet, the server first tries the
key on up to 25 encrypted values in each known encrypted column. It also
recomputes up to 25 stored `phone_hash` values from their phone numbers, which
catches a wrong key even when the phone numbers are still plain text. The check
value is created only when every examined value passes. If any fails, production
refuses to start and no check value is written. Limit: values beyond the sample
are not examined during this one-time bootstrap, and a `phone_hash` whose phone
number is missing cannot be checked.

Run `npm run encryption:check` to diagnose the key without changing data. It
uses a separate read-only connection: no table is created, no migration runs and
no row changes. It prints only table names, column names, checked counts and
failed counts, then exits 1 when the key fails or the metadata table is missing.
It never creates or repairs the check value.

### Unreadable encrypted records

If one stored message, notification or conversation preview cannot be decrypted,
the list keeps returning every other record. The affected item has
`unreadable: true` (messages and notifications) or
`lastMessageUnreadable: true` (conversation previews), and its text field is
empty. The web client shows "Message unavailable" for that item. No ciphertext,
key, plaintext fragment or cryptographic error is returned or logged. A wrong key
is still stopped at startup by the canary check; this per-record handling covers
damaged or inconsistent rows with a correct key. In development and tests, the server creates a local key
file (`.app-encryption-key`, next to the SQLite database) when no key is set. The file
is ignored by git. Keep it if you want to read the development data after a restart.

### Verified professions and trainer approval

Job eligibility uses `verified_profession` only. A member edits their profession for
display, but it does not count for a restricted job until an administrator verifies it
in **Admin Dashboard → People**. Changing the declared profession removes the old
verification. A member cannot change their own role. Trainer accounts also need
administrator approval before they can create courses or live classes.

## Creating the first administrator

There is no default admin account. To create one, start the server once with
`ADMIN_EMAIL` and `ADMIN_PASSWORD` set (see `.env.example`). The account is created if
it does not exist and marked as an administrator. Remove `ADMIN_PASSWORD` from the
environment afterwards if you prefer; the account persists in the database.

## Database and migration

The database file is `optical.db` by default. It persists across restarts and is
excluded from Git with its `-wal`/`-shm` files.

The migration runs in place on startup and never deletes user rows:

- expands the `users.role` check constraint to the new roles while copying all
  profile, admin and block columns;
- adds profile fields (`headline`, `bio`, `skills`, experience, education, website,
  organization details, profile picture);
- adds `is_admin`, `is_blocked` and `blocked_reason`;
- creates tables for posts, likes, comments, shares, connections, job permissions,
  jobs, notifications, reports and administrative actions;
- adds indexes and only creates missing columns/tables (idempotent).

If the database file does not exist, it is created automatically on first start.
Always back up the database file before deploying a schema change.

### Supabase PostgreSQL and Storage

Setting `DATABASE_URL` (or `SUPABASE_DB_URL`) switches the app to PostgreSQL.
Schema creation is **not** run on startup; apply versioned migrations first:

```bash
npm run db:migrate                 # migrations/*.sql, tracked in schema_migrations
npm run db:import -- backup.db     # one-time SQLite import (skips sessions)
npm run db:verify -- backup.db     # counts, IDs, hashes, ciphertext, sequences
npm run storage:sync               # copy local uploads to Supabase Storage
```

The importer preserves explicit IDs, bcrypt password hashes, `enc:v1:` ciphertext,
TEXT timestamps and all foreign-key relationships, including activity events,
job requirements and job application answers. It resets each sequence to
`MAX(id) + 1` and skips tables whose `id` does not use a sequence. Existing
sessions are deliberately not imported.

A second `db:import` is safe only when the destination holds the same records.
Identical rows are left unchanged. A row that exists only on the destination, or
a row with the same id or unique key but different content, aborts the whole
import before any change. The verifier compares counts, ids, relationships and
the exact rows of the three mentor tables.

Runtime connection: use the Supabase **Session Pooler** on port `5432` (not the
transaction pooler on `6543`). Keep `DATABASE_MIGRATION_URL` off the production
service. See `DEPLOYMENT.md` for the full cutover checklist and rollback path.

## Routes

Public pages: `/`, `/register`, `/login`.

| Method | Route | Access |
| --- | --- | --- |
| `GET` | `/dashboard` | Authenticated legacy dashboard (preserved design) |
| `GET` | `/home` | Authenticated community app shell |
| `GET` | `/network` | Authenticated app shell |
| `GET` | `/jobs`, `/jobs/:id` | Authenticated app shell |
| `GET` | `/create` | Authenticated app shell |
| `GET` | `/notifications` | Authenticated app shell |
| `GET` | `/profile`, `/profile/:id` | Authenticated app shell |
| `GET` | `/organization`, `/organization/:id` | Authenticated app shell |
| `GET` | `/settings` | Authenticated app shell |
| `GET` | `/admin`, `/admin/:tab` | Admin only (redirects non-admins to `/home`) |
| `POST` | `/api/register` | Public, validated and rate limited |
| `GET` | `/api/registration/options` | Public; EyeConnect profession/qualification data |
| `POST` | `/api/login` | Public, rate limited; accepts email or mobile number |
| `GET` | `/directory` | Authenticated professionals directory |
| `GET` | `/api/directory` | Authenticated; filters by profession, qualification, workplace, state, district, city |
| `GET` | `/api/me` | Authenticated |
| `POST` | `/api/logout` | Clears session |
| `GET` | `/api/health` | Health check |
| `GET/POST/PATCH/DELETE` | `/api/posts`, `/api/posts/:id`, likes, comments, share | Authenticated |
| `GET` | `/api/network`, connection endpoints | Authenticated |
| `GET/POST/PATCH/DELETE` | `/api/jobs`, permission endpoints | Authenticated; publishing role- and approval-gated |
| `GET/POST` | `/api/notifications` | Authenticated |
| `GET/POST` | `/api/reports` | Authenticated |
| `GET/PATCH` | `/api/admin/*` | Admin only |

All state-changing API requests require JSON (when a body is present), pass a
same-origin check and are rate limited.

### EyeConnect registration

`/register` is a five-step wizard: account, profession, qualification, current
work, and profile. It posts once to `/api/register` when the last step is
complete. That request also starts the session, so a new member goes straight
to the user panel (`/dashboard`) with a completed profile. No second login step
is needed.

- Profession and qualification options live in `config/registration-options.js`
  and reach the browser through `GET /api/registration/options`. Admin editing
  means changing that file, with no page or API changes.
- Wholesaler / Distributor allows several business types. Other professions
  allow one. "Other" answers are saved as text.
- The work step is shown for every profession. Student accounts get college and
  study location fields; "Not Currently Working" makes the organization name
  optional.
- Professional data is stored in `eyeconnect_*` columns on `users`
  (`migrations/003_eyeconnect_registration.sql` for PostgreSQL, automatic
  columns for SQLite). Organization, college, "Other" answers and About me are
  encrypted with `APP_ENCRYPTION_KEY`. The phone number stays encrypted; sign-in
  by phone matches a one-way `phone_hash`.
- Mobile-only sign-ups get an internal placeholder email address that is never
  shown. Sign in with the mobile number instead. `/api/login` accepts an email
  address or a mobile number; the number matches with or without the country
  code or a leading zero.
- `PATCH /api/profile` accepts the same professional fields. Members edit them
  in **Settings → Professional profile** after registration. The profession
  select does not change the account role; the role stays under its own field.
- Directory results show name, profession, qualification, city and organization.
  Email and phone are never returned.

PostgreSQL and Neon use the same `DATABASE_URL` path. Run
`npm run db:migrate` (with `DATABASE_MIGRATION_URL` set) before starting the app
so migration `003` adds the new columns.

### Job application forms

Recruiters, companies and approved administrators can add questions while they
create or edit a job post. The form builder supports short text, long text,
single choice, dropdown and Yes/No answers. Each question can be required or
optional, and questions can be edited, removed and reordered.

Applicants answer the questions for that job when they click **Apply now**. The
server checks every answer against the stored question, not against client data.
Answers are copied with the question label and type into
`job_application_answers`, so an application keeps its answers after the
employer changes or deletes a question. Applicants see their own answers under
**My job applications**; only the job owner and administrators can see an
applicant's answers on the job page.

The tables come from migration `004`. Migration
`006_job_application_forms.sql` adds the `dropdown` field type to PostgreSQL.
SQLite adds it on startup without losing rows.

## Tests

`npm test` starts the real server against throwaway SQLite databases and runs three
suites:

- `test/auth.test.js` — the original 13 authentication/persistence checks (bcrypt,
  hashed sessions, duplicate email, validation, remember-me, logout, restart
  persistence, security headers).
- `test/features.test.js` — social/recruitment coverage: all eight roles, invalid and
  duplicate registration, session and admin-route protection, posts/likes/comments/
  replies/shares, notifications, connections, role-gated job publishing, admin
  approval, enforced active-job limits, pending-job review, organization review,
  block/unblock, audit trail, admin-only static panel, SQL-injection-safe search and
  authenticated page routes.
- `test/postgres.test.js` — placeholder/parameter compiler unit tests plus an
  optional live PostgreSQL migration test, enabled by setting `TEST_DATABASE_URL`
  to a disposable database. Without it the live test is skipped.

Tests always force SQLite and local uploads by clearing `DATABASE_URL`,
`DATABASE_MIGRATION_URL`, `SUPABASE_URL` and the Supabase keys in the spawned
server environment, so a developer shell configured for production can never
write to Supabase during `npm test`.

The original smoke-tested flows also cover the public marketing pages and static
assets. Responsive layout has been checked at phone, tablet and desktop widths with
no horizontal overflow.

## Project structure

```
optical-community-app/
├─ server.js              Express app, auth, RBAC, social/jobs/admin APIs, page routes
├─ db.js                  Database driver selection (SQLite or PostgreSQL)
├─ db.sqlite.js           SQLite schema and additive migrations (local/rollback)
├─ db.postgres.js         PostgreSQL pool, adapter, transactions and admin seed
├─ db.postgres.sql.js     SQLite -> PostgreSQL placeholder compiler
├─ storage.js             Local / Supabase Storage upload adapter
├─ migrations/            Versioned PostgreSQL SQL schema and indexes
├─ scripts/               migrate, import-sqlite, verify-migration, migrate-uploads
├─ views/
│  ├─ app.html            Community app shell (served only after session check)
│  └─ dashboard.html      Original signed-in dashboard, preserved
├─ public/
│  ├─ index.html          Public homepage
│  ├─ register.html       Registration page
│  ├─ login.html          Login page
│  ├─ manifest.json       Web app manifest
│  ├─ css/
│  │  ├─ styles.css       Public site design system
│  │  ├─ app.css          Authenticated app shell and feed
│  │  ├─ app-profile.css  Profiles, organization and settings
│  │  └─ admin.css        Admin dashboard
│  ├─ js/
│  │  ├─ common.js        Public API helper and navigation
│  │  ├─ app-core.js      Router, utilities, post rendering/interactions
│  │  ├─ app-home.js      Feed, composer, notifications
│  │  ├─ app-network.js   Connections and member discovery
│  │  ├─ app-jobs.js      Jobs browse/detail/publisher flows
│  │  ├─ app-profile.js   Profile, organization, settings
│  │  ├─ app-chat.js      Direct and group messaging
│  │  ├─ app-learning.js  Courses, lessons, live classes, certificates
│  │  └─ app-admin.js     Admin tabs
│  └─ uploads/            Validated post/avatar images (runtime)
├─ test/
│  ├─ auth.test.js        Authentication/persistence suite
│  ├─ features.test.js    Social/recruitment/admin suite
│  └─ mobile.test.js      Expo API, token storage, wizard and directory suite
├─ mobile/                Expo app: native login, wizard, feed, directory, network, profile
├─ .env.example           Safe environment template
└─ DEPLOYMENT.md          Production deployment guide
```

## Notes and limitations

- Password reset email is intentionally **not** offered because no email delivery
  provider is configured. The UI does not show a fake “Forgot password” link.
- Sample member previews on an otherwise-empty network are clearly labelled
  “Sample” / “Example profile” and are replaced automatically once real members
  exist. No mock jobs are ever shown as real openings.
- Rate limiting is in-memory and suitable for a single server instance. Use a shared
  store (for example Redis) if you scale to multiple instances.
- Image uploads are stored on the local filesystem under `public/uploads`; mount that
  path on persistent storage in production.
- SQLite is ideal for this single-instance deployment and persists on a mounted disk.
  See `DEPLOYMENT.md`.

## Role experiences, Demo Mode and the standalone Admin Panel

The community is one shared professional network. Each of the eight roles
(optical student, optometrist, optician, optical technician, optical shop owner,
optical company, trainer/educator and recruiter) now gets a role-shaped
workspace on `/home`, role-specific shortcuts and role profile fields. These sit
on top of the existing feed, network, jobs, learning, messaging and
notifications modules — no existing screen or API was replaced.

### Demo Mode (frontend only)

Open **`/demo.html`** (also linked from the login screen and the account menu).

- Pick any of the eight roles, then switch role at any time from the demo bar.
- Content comes from `public/js/mock-data.js` and is served by an in-memory
  client in `public/js/demo-api.js`. **No demo users, posts, jobs, courses or
  payments are written to `optical.db` or PostgreSQL.**
- The demo page never calls the API: no session is created, and every write
  (post, comment, like, connect, apply, enrol, message) is simulated in the
  browser and reports that nothing was saved.
- Sample figures are labelled "Sample figure" / "Sample" throughout, and the
  demo bar stays visible at the top of every screen.

Real authentication is unchanged: `/login`, `/register`, sessions and every
signed-in route behave exactly as before.

### Standalone Admin Panel

Open **`/admin-panel/`**.

- A completely separate static front end (`public/admin-panel/`) with its own
  login screen, navigation, styles and sample data. It does not import the
  community app's styles or scripts.
- Mock sign in (credentials are pre-filled), 12 sections: dashboard, members,
  organizations, jobs, live classes, courses, payments, subscriptions,
  moderation, reports, activity log and settings.
- All changes are stored in `localStorage`; nothing reaches the server. Use
  "Reset sample data" in Settings to restore the original dataset.
- It can be deployed on its own as a static site (see
  `public/admin-panel/README.md`), or served by the main app at `/admin-panel/`.

### Running both locally

```bash
npm install
npm start                 # http://localhost:3000
# community app + demo:  http://localhost:3000/demo.html
# admin panel:           http://localhost:3000/admin-panel/
```

The admin panel needs no build step and no server of its own when hosted under
the app. To run it separately, serve `public/admin-panel/` with any static file
server, for example `npx --yes serve public/admin-panel`.

### Tests

`npm test` covers authentication, social/recruitment/admin behaviour and the
PostgreSQL placeholder compiler. Demo Mode and the admin panel are static front
ends, so they do not change those results. The live PostgreSQL test stays
skipped until `TEST_DATABASE_URL` is provided.
