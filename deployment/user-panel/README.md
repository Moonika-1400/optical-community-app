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
- **Database:** SQLite via `better-sqlite3` (file-backed, persistent)
- **Uploads:** local disk under `UPLOAD_DIR` (mounted persistent disk in production)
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

- Only users with the `company`, `trainer` or `recruiter` role can request job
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

- Real database statistics (users, posts, jobs, permissions, reports, connections).
- User search and filter, block/unblock/suspend, grant/revoke admin.
- Publisher approval and job-limit management.
- Job and comment moderation.
- Report queue and resolution.
- Audit log of administrative actions.

Self-lockout guards prevent an admin from blocking, suspending or revoking their own
admin access. Non-admin page visits redirect to `/home`; non-admin API calls return
`403`.

### Responsive app shell

The authenticated screens share `views/app.html`, loaded only after the server checks
the session. It uses a fixed bottom dock on phones (with safe-area padding) and a
three-column layout on desktop. Admin uses a sidebar and tables on wide screens.

### Android and iOS apps (Expo)

The `mobile/` folder is the Expo app for Android and iOS. Login and the home feed
are native React Native screens that call the same API and reuse the site's theme;
the remaining features open in an in-app browser until they are converted too. Set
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
| `ADMIN_EMAIL` | Optional: seed this account as an admin on first start | empty |
| `ADMIN_PASSWORD` | Password for the seeded admin (only used with `ADMIN_EMAIL`) | empty |
| `UPLOAD_DIR` | Persistent directory for uploaded images | `./public/uploads` |
| `APP_ENCRYPTION_KEY` | 64-hex/base64 32-byte key for AES-256-GCM field encryption | generated |

No JWT signing secret is required. The session cookie contains a random, unguessable
token, and only its SHA-256 hash is stored in the database.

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
| `POST` | `/api/login` | Public, rate limited |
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

## Tests

`npm test` starts the real server against throwaway SQLite databases and runs two
suites:

- `test/auth.test.js` — the original 13 authentication/persistence checks (bcrypt,
  hashed sessions, duplicate email, validation, remember-me, logout, restart
  persistence, security headers).
- `test/features.test.js` — social/recruitment coverage: all eight roles, invalid and
  duplicate registration, session and admin-route protection, posts/likes/comments/
  replies/shares, notifications, connections, role-gated job publishing, admin
  approval, enforced active-job limits, job moderation, block/unblock, audit trail,
  SQL-injection-safe search and authenticated page routes.

The original smoke-tested flows also cover the public marketing pages and static
assets. Responsive layout has been checked at phone, tablet and desktop widths with
no horizontal overflow.

## Project structure

```
optical-community-app/
├─ server.js              Express app, auth, RBAC, social/jobs/admin APIs, page routes
├─ db.js                  SQLite connection and async adapter
├─ db.sqlite.js           SQLite schema and additive migrations
├─ storage.js             Local upload storage adapter
├─ scripts/               Admin credential setup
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
│  └─ features.test.js    Social/recruitment/admin suite
├─ mobile/                Expo app: native login/feed screens + website fallback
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

`npm test` covers authentication and social/recruitment/admin behaviour. Demo Mode
and the admin panel are static front ends, so they do not change those results.
