# Deployment guide

Optical Community is a single Node.js service with a file-backed SQLite database.
The important production constraints are simple:

1. **The database file must live on a persistent disk.**
2. **Uploaded images must live on a persistent disk** (or at least survive redeploys).
3. **The app must be served over HTTPS** so the `Secure` session cookie works.

## Production environment variables

Set these in your hosting provider (do not commit a real `.env`):

```text
NODE_ENV=production
PORT=3000
DB_FILE=/var/data/optical.db
UPLOAD_DIR=/var/data/uploads
BCRYPT_ROUNDS=12
APP_ORIGIN=https://your-domain.example
APP_ENCRYPTION_KEY=<64-hex-characters>

# Optional, first boot only:
ADMIN_EMAIL=you@your-domain.example
ADMIN_PASSWORD=a-long-unique-password
```

Notes:

- `NODE_ENV=production` enables `Secure` session cookies and Express proxy trust.
- `APP_ORIGIN` must match the public URL exactly, including `https://` and without a
  trailing slash. Cross-origin state-changing requests are rejected otherwise.
- `DB_FILE` must point inside the provider's mounted persistent disk.
- `UPLOAD_DIR` defaults to `./public/uploads`; point it at the persistent disk in
  production. The server creates the `posts/` and `avatars/` subdirectories.
- `ADMIN_EMAIL` + `ADMIN_PASSWORD` create the first administrator only when the email
  is not already registered. Remove `ADMIN_PASSWORD` after the first successful boot
  if you prefer; the account and password hash persist in the database.
- No JWT/secret key is needed. Session tokens are random and stored hashed in SQLite.
  Logins last 30 days (90 with remember me) and survive server restarts and redeploys as
  long as `DB_FILE` points at the persistent disk.
- Never commit `.env`, `optical.db`, `optical.db-wal`, `optical.db-shm` or uploaded
  images.

## Render (recommended)

This repository includes a `render.yaml` blueprint. In Render choose
**New → Blueprint**, connect the GitHub repository, and Render creates the web
service, persistent disk and generated encryption key automatically. Then set
`ADMIN_EMAIL` and `ADMIN_PASSWORD` once for the first administrator.

Manual setup:

1. Push the repository to GitHub.
2. In Render, choose **New → Web Service** and connect the repository.
3. Settings:
   - Runtime: **Node**
   - Build command: `npm ci`
   - Start command: `npm start`
   - Health check path: `/api/health`
4. Add the environment variables above. Set `APP_ORIGIN` to the final Render URL
   (for example `https://optical-community.onrender.com`).
5. Add a **persistent disk**:
   - Mount path: `/var/data`
   - Size: 1 GB is enough for a community of this size.
   - Set `DB_FILE=/var/data/optical.db` and `UPLOAD_DIR=/var/data/uploads`.
6. Deploy. Render serves the site over HTTPS, so the session cookie is `Secure`.
7. Verify with the deployment checklist below.

> Free Render web services do not include persistent disks. Use a paid instance,
> or use a platform with a volume. Without a mounted disk, SQLite data and uploads
> are lost on redeploy.

### Troubleshooting: accounts or posts disappear after a deploy

Every new SQLite database starts with `id = 1` for the first account. If registering
an account returns `"user": { "id": 1 }` after you already had users, the service is
writing to ephemeral storage. Open **Render → your service → Disks** and confirm a
disk is mounted at `/var/data`, then check the environment:
`DB_FILE=/var/data/optical.db` and `UPLOAD_DIR=/var/data/uploads`. Redeploy after
saving. For durable data without a disk, set `DATABASE_URL` to a PostgreSQL/Supabase
database instead (see the PostgreSQL section).

### Origin detection on Render

The app accepts `APP_ORIGIN`, Render's `RENDER_EXTERNAL_URL`/`RENDER_EXTERNAL_HOSTNAME`,
and the request's proxy-set `Host` header. Setting `APP_ORIGIN=https://<service>.onrender.com`
is still recommended. Client-supplied `X-Forwarded-Host` is never trusted, and foreign
origins still receive `403 Request origin is not allowed`.

## Railway

1. Create a project from the GitHub repository.
2. Add a volume mounted at `/data`.
3. Set `DB_FILE=/data/optical.db` and `UPLOAD_DIR=/data/uploads`.
4. Set `NODE_ENV=production` and `APP_ORIGIN=https://<your-railway-domain>`.
5. Optionally set `ADMIN_EMAIL`/`ADMIN_PASSWORD` for the first administrator.
6. Deploy and verify the same checklist as above.

## Docker / VPS

The included `Dockerfile` uses `DB_FILE=/data/optical.db` and
`UPLOAD_DIR=/data/uploads`. Mount `/data` as a persistent volume.

```bash
docker build -t optical-community .
docker run -d \
  -p 3000:3000 \
  -v optical-data:/data \
  -e APP_ORIGIN=https://your-domain.example \
  -e ADMIN_EMAIL=you@your-domain.example \
  -e ADMIN_PASSWORD='a-long-unique-password' \
  --name optical-community \
  optical-community
```

Without Docker:

```bash
npm ci --omit=dev
NODE_ENV=production \
DB_FILE=/data/optical.db \
UPLOAD_DIR=/data/uploads \
APP_ORIGIN=https://your-domain.example \
PORT=3000 \
node server.js
```

Place a TLS-terminating reverse proxy (Caddy, Nginx, or the platform's HTTPS load
balancer) in front of the app. Do not run production over plain HTTP, because
browsers will refuse to store the `Secure` session cookie.

## Backups

SQLite keeps the main `optical.db` file plus `optical.db-wal` and `optical.db-shm`
while running. For a consistent backup:

```bash
sqlite3 /var/data/optical.db ".backup '/var/data/backup-$(date +%F).db'"
```

Also back up `UPLOAD_DIR` (for example `/var/data/uploads`). Keep backups outside the
container/deployment directory. Restore by stopping the service, replacing the
database and uploads, and starting it again.

## Deployment verification checklist

### Authentication and persistence

- [ ] HTTPS URL loads the homepage.
- [ ] Register creates a user with one of the eight optical roles.
- [ ] Duplicate email is rejected.
- [ ] Login succeeds with correct credentials; wrong password is rejected.
- [ ] The authenticated app survives a browser refresh.
- [ ] Logout redirects to the public site.
- [ ] `/home` redirects to `/login` after logout.
- [ ] Re-deploy/restart preserves users, posts and jobs.
- [ ] Response includes no password hashes.
- [ ] `Set-Cookie` includes `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`.

### Social and jobs

- [ ] Create a post, like it from another account, comment and reply.
- [ ] Edit/delete your own post; another member cannot edit it.
- [ ] Send and accept a connection request.
- [ ] Notifications appear for likes, comments and connections.
- [ ] A student/optometrist account cannot publish jobs (`403`).
- [ ] A company/trainer/recruiter can publish immediately; requesting a verified badge
      keeps the job visible and marks it verified once an admin approves.
- [ ] The configured active-job limit is enforced; `null` allows unlimited.
- [ ] Revoking a publisher closes their active jobs.

### Admin and safety

- [ ] Set `ADMIN_EMAIL`/`ADMIN_PASSWORD`, log in, and confirm `/admin` loads.
- [ ] A non-admin visiting `/admin` is redirected to `/home`.
- [ ] A non-admin calling `/api/admin/stats` receives `403`.
- [ ] Admin stats match real database counts.
- [ ] Admin can approve a publisher, block/unblock a user and moderate a job.
- [ ] Blocked users cannot log in and their sessions are invalidated.
- [ ] An admin cannot block/suspend/revoke their own admin access.
- [ ] Admin actions appear in the audit log.

### Layout and assets

- [ ] Phone width has no horizontal overflow and the bottom dock is usable.
- [ ] Desktop home shows the three-column layout.
- [ ] Admin tables/sidebar are usable on desktop.
- [ ] Uploaded post images load from `UPLOAD_DIR`.
- [ ] No `.env` or database file is present in GitHub.

## GitHub update

After reviewing changes:

```bash
git add .
git commit -m "feat: expand optical community into a social and recruitment platform"
git push origin main
```

Only push after checking `git status` and confirming `.env`/database files are
ignored. A public deployment URL should only be shared after the checklist above
passes on the live domain.
