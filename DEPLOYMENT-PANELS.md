# Two deployments: User Panel and Admin Panel

Optical Community ships as two independent front ends with different hosting
needs. The commands below are the configuration for the two Render services.

| Unit | What it is | Runtime | Entry point |
| --- | --- | --- | --- |
| **User Panel** | The real Optical Community app (Express + SQLite/PostgreSQL), including `/demo.html` Demo Mode and the in-app `/admin` for real administration | Node.js service | `/`, `/login`, `/home`, `/demo.html` |
| **Admin Panel** | A standalone, static administration console in `public/admin-panel/` that uses the User Panel API and production database | Static files only | `index.html` |

The Admin Panel uses the User Panel API and production database. The signed-in
`/admin` route in the User Panel remains available as an integrated
administrator console.

---

## 1. User Panel (Node.js service)

Use the existing blueprint in `render.yaml`. The service needs Node 20.19+ and
these variables (see `DEPLOYMENT.md` for how to obtain each value):

```text
NODE_ENV=production
PORT=3000
APP_ORIGIN=https://your-domain.example
APP_ENCRYPTION_KEY=<existing 64-hex key, never regenerated>
DATABASE_URL=postgresql://...:5432/postgres?sslmode=require   # Supabase Session Pooler
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<server-only key>
SUPABASE_STORAGE_BUCKET=optical-uploads
BCRYPT_ROUNDS=12
DB_POOL_MAX=5
```

Build and start:

```bash
npm ci
npm start                     # serves the app, /demo.html and /admin-panel/
```

Health check: `GET /api/health` must return `{"ok":true,...}`.

Demo Mode and the standalone panel are static files inside `public/`, so they
are served by this same service at:

- `https://your-domain.example/demo.html` — eight-role Demo Mode, no login, no writes
- `https://your-domain.example/admin-panel/` — static mock admin, **administrator login required**

The Node app guards `/admin-panel/` with the same session/admin check as the real
`/admin` console, so anonymous visitors are redirected to login and normal members
are redirected to `/home`. The real administration UI remains the integrated
`/admin` app, not the static mock. If you publish the Admin Panel separately
(section 2) it is a static prototype with no real data; do not confuse it with the
protected in-app console.

### Demo Mode as its own static site (optional)

Demo Mode never calls the server, so it can be hosted statically. The page uses
root-absolute asset paths (`/css/...`, `/js/...`, `/assets/...`), so deploy it
at a site root, not a sub-path. Upload:

```text
demo.html
css/styles.css, css/app.css, css/app-extras.css, css/app-profile.css, css/role-experience.css
js/mock-data.js, js/demo-api.js, js/role-experience.js, js/app-core.js, js/demo-app.js
assets/favicon.svg
assets/demo/screening.jpg
```

Apply the same security headers as the Admin Panel below. `demo.html` already
sets `noindex, nofollow`.

---

## 2. Admin Panel (static site)

Publish directory: **`public/admin-panel`** — no build command, no environment
variables, no rewrite rules. Routing is hash-based (`#/users`, `#/jobs`, …), so
every deep link resolves to `index.html` without server configuration.

Uploaded files:

```text
index.html
assets/app.js
assets/admin.css
assets/favicon.svg
```

Do not upload `README.md` (it is documentation, not part of the site).

Cache policy: `index.html` must revalidate; `assets/*` are not content-hashed,
so serve them with `no-cache` too (or add a hash/version before long caching).

### Header set (use with every host below)

```text
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://optical-community-con.onrender.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: geolocation=(), camera=(), microphone=()
Cache-Control: no-cache
```

### Option A — Render Static Site (separate service, same repository)

Create a second Render service from the same repository, type **Static Site**:

```yaml
services:
  - type: web
    name: optical-community-admin
    runtime: static
    buildCommand: ""
    staticPublishPath: ./public/admin-panel
    headers:
      - path: /*
        name: Content-Security-Policy
        value: "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://optical-community-con.onrender.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
      - path: /*
        name: X-Content-Type-Options
        value: nosniff
      - path: /*
        name: X-Frame-Options
        value: DENY
      - path: /*
        name: Referrer-Policy
        value: strict-origin-when-cross-origin
      - path: /*
        name: Permissions-Policy
        value: "geolocation=(), camera=(), microphone=()"
      - path: /*
        name: Cache-Control
        value: no-cache
```

This creates an independent URL such as
`https://optical-community-admin.onrender.com` while the User Panel keeps its
own service and database.

### Option B — Netlify

Deploy from the repository root with this `netlify.toml`:

```toml
[build]
  publish = "public/admin-panel"
  command = ""

[[headers]]
  for = "/*"
  [headers.values]
    Content-Security-Policy = "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://optical-community-con.onrender.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
    X-Content-Type-Options = "nosniff"
    X-Frame-Options = "DENY"
    Referrer-Policy = "strict-origin-when-cross-origin"
    Permissions-Policy = "geolocation=(), camera=(), microphone=()"
    Cache-Control = "no-cache"
```

Or drag the `public/admin-panel` folder into Netlify Drop; add the same headers
in a `_headers` file at the folder root.

### Option C — Cloudflare Pages

- Framework preset: **None**
- Build command: *(empty)*
- Build output directory: `public/admin-panel`

Add a `_headers` file inside `public/admin-panel`:

```text
/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://optical-community-con.onrender.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: geolocation=(), camera=(), microphone=()
  Cache-Control: no-cache
```

### Option D — Nginx / VPS

```nginx
server {
    listen 443 ssl;
    server_name admin.your-domain.example;
    root /var/www/optical-admin;
    index index.html;

    add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://optical-community-con.onrender.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "geolocation=(), camera=(), microphone=()" always;
    add_header Cache-Control "no-cache" always;

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Copy `public/admin-panel/` to `/var/www/optical-admin/`.

### Cross-link between the two deployments

The Admin Panel's "Back to the community" and "Open the community" links point
at `/`, which is correct when the panel is served under the Node app. On a
separate static host, `/` is the panel itself. For a standalone deployment,
change those links in `index.html` to the User Panel URL (for example
`https://optical-community.onrender.com/`). This is a one-line edit per link and
does not affect the mock data.

---

## Pre-publish verification

Run from the repository root:

```bash
npm ci
npm test                      # 203 pass, 1 skipped without TEST_DATABASE_URL
npm start                     # then open http://127.0.0.1:3000
```

```text
/api/health                    → {"ok":true,...}
/demo.html                     → Demo Mode, eight-role picker
/admin-panel/                  → mock admin login (type any email and password)
```

Checks already performed for this review:

- Demo Mode: home, network, jobs, job detail with applicants, learning tabs,
  certificates, programmes, live classes, recordings, messages and attachments,
  notifications, profile, applications; likes, comments, shares, chat, group
  creation and posting were exercised in the browser.
- Admin Panel: all 12 sections render, member search/role/status filters, plan
  modal, block/cancel confirmations, activity log, settings and reset actions.
- Responsive: no horizontal overflow at 375 px, 390 px, 768 px and 1280 px;
  demo sidebar collapses and the bottom dock appears on phones; admin sidebar
  becomes an off-canvas drawer with a working menu button and scrollable tables.
- No console errors on either application.

Not verified here: real authentication in Demo Mode/Admin Panel (both are
simulated by design), live video streaming or file uploads (placeholders), and
the PostgreSQL/RLS path (needs `TEST_DATABASE_URL` or Supabase credentials).

## Publish order (when approved)

1. Run `npm test` and the local checks above.
2. Deploy the User Panel with its production environment variables.
3. Deploy `public/admin-panel` as a separate static site and apply the headers.
4. Point the Admin Panel's community links at the User Panel URL (standalone only).
5. Verify `/login`, `/home`, `/demo.html`, `/api/health` and the panel URL over
   HTTPS before sharing either address.

## Repository alignment

- The root application is the only source of truth.
- The stale `deployment/user-panel` copy was removed.
- The User Panel deploy branch is `deploy/mentor-ready`; push it to the branch tracked by the User Panel service when approved.
- The Admin Panel must be published from root `public/admin-panel`.
- The Admin Panel service branch must contain the root `public/admin-panel` files before the next deployment.
