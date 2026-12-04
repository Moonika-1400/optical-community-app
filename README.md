# Optical Community

A professional community website for optometry students, optical professionals,
trainers/educators and employers. It includes a polished responsive homepage,
working registration, secure login, persistent sessions and a protected dashboard.

## Stack

- **Runtime:** Node.js 20.19+ (tested on Node 24)
- **Backend:** Express 4
- **Database:** SQLite via `better-sqlite3` (file-backed, persistent)
- **Passwords:** `bcryptjs`, cost factor 12 (configurable)
- **Sessions:** opaque 256-bit random tokens in `HttpOnly` cookies, stored as SHA-256 hashes
- **Frontend:** semantic HTML, shared CSS and vanilla JavaScript (no build step)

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
npm test       # full authentication/persistence integration test
```

The app reads `.env` automatically. A development `.env` is already present
locally and is ignored by Git. To recreate it:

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

No JWT signing secret is required. The session cookie contains a random,
unguessable token, and only its SHA-256 hash is stored in the database.

## Database and migration

The database file is `optical.db` by default. It persists across server restarts
and is excluded from Git along with its `-wal`/`-shm` files.

The previous version already had a `users` table. This version **migrates it in
place**:

- adds the optional `phone` column if it is missing (existing rows are preserved);
- keeps the existing `users.id`, `name`, `email`, `role`, `password_hash` and
  `created_at` fields;
- adds a `sessions` table with hashed session tokens, expiry and remember-me state.

No user rows are deleted or replaced. If the database file does not exist, it is
created automatically on first start.

## Authentication design

1. Registration validates name, email, optional phone, role, password length and
   password confirmation on both the client and server.
2. Emails are trimmed and lowercased; a unique index prevents duplicate accounts.
3. Passwords are hashed with bcrypt before insertion. Plain passwords are never
   stored and hashes are never returned by the API.
4. Login always performs a bcrypt comparison, including for unknown emails, to
   reduce account-enumeration timing differences.
5. On success, a random session token is generated. The browser receives it in an
   `HttpOnly`, `SameSite=Lax` cookie; production also sets `Secure`. Only a
   SHA-256 hash of the token is stored in SQLite.
6. `/api/me` and `/dashboard` verify the session against the database on every
   request. Refreshing or reopening the page keeps the user logged in.
7. Without “Keep me signed in”, the cookie has no `Max-Age` and disappears when the
   browser session ends (token lifetime is capped at 12 hours). With it, the
   cookie and database session last 30 days.
8. Logout deletes the session row and clears the cookie, so the token cannot be
   reused.
9. All dashboard data is rendered using `textContent`, not HTML injection.
10. State-changing API requests require JSON, pass a same-origin check and are rate
    limited.

## Routes

| Method | Route | Access |
| --- | --- | --- |
| `GET` | `/` | Public homepage |
| `GET` | `/register` | Public registration page |
| `GET` | `/login` | Public login page |
| `GET` | `/dashboard` | Server-protected dashboard |
| `POST` | `/api/register` | Public, validated and rate limited |
| `POST` | `/api/login` | Public, rate limited |
| `GET` | `/api/me` | Authenticated |
| `POST` | `/api/logout` | Clears session |
| `GET` | `/api/health` | Health check |

## Tests

`npm test` starts the real server against a temporary SQLite database and checks:

1. Homepage and auth pages load.
2. Registration works.
3. Password is stored as a bcrypt hash and compares correctly.
4. Plain password/hash never appears in the API response or server logs.
5. Duplicate email registration is rejected case-insensitively.
6. Server-side field validation works.
7. Correct login succeeds and wrong credentials are rejected.
8. Session token is stored hashed; cookie flags and browser-session behavior are correct.
9. Refresh-like requests remain authenticated.
10. Protected page/API rejects anonymous access.
11. Remember-me creates a persistent cookie/session.
12. Logout invalidates the session both in the browser and database.
13. Users and credentials still work after a server restart.

Responsive layout was also checked in headless Chrome at **390px (phone)**,
**768px (tablet)** and **1440px (desktop)** with zero horizontal overflow.

## Project structure

```
optical-community-app/
├─ server.js             Express app, auth API, security middleware
├─ db.js                 SQLite connection, schema and in-place migration
├─ views/
│  └─ dashboard.html     Protected dashboard (served only by /dashboard)
├─ public/
│  ├─ index.html         Homepage
│  ├─ register.html      Registration page
│  ├─ login.html         Login page
│  ├─ css/styles.css     Shared responsive design system
│  ├─ js/common.js       API helper, nav, password toggles, logout
│  ├─ js/register.js     Registration validation and submit
│  ├─ js/login.js        Login validation and redirect
│  ├─ js/dashboard.js    Loads authenticated profile
│  └─ assets/favicon.svg
├─ test/auth.test.js     Integration tests
├─ .env.example          Safe environment template
└─ DEPLOYMENT.md         Production deployment guide
```

## Notes and limitations

- Password reset email is intentionally **not** offered because no email delivery
  provider is configured. The UI does not show a fake “Forgot password” link.
- Rate limiting is in-memory and suitable for a single server instance. Use a
  shared store (for example Redis) if you scale to multiple instances.
- SQLite is ideal for this single-instance deployment and persists on a mounted
  disk. See `DEPLOYMENT.md`.
