# Deployment guide

Optical Community is a single Node.js service. Production data lives in
**Supabase PostgreSQL** and uploaded files live in **Supabase Storage**, because
the Render free tier has no persistent disk. SQLite remains the local
development, test and rollback database.

Production constraints:

1. **`DATABASE_URL` must use the Supabase Session Pooler (port 5432).**
2. **Uploads must use Supabase Storage** (or a persistent disk on a paid host).
3. **The app must be served over HTTPS** so the `Secure` session cookie works.
4. **`APP_ENCRYPTION_KEY` must stay unchanged** across the migration.

## Production environment variables

Set these in your hosting provider (do not commit a real `.env`):

```text
NODE_ENV=production
PORT=3000
BCRYPT_ROUNDS=12
APP_ORIGIN=https://your-domain.example
APP_ENCRYPTION_KEY=<the existing 64-hex-character key>

# Supabase Session Pooler (port 5432), not the transaction pooler (6543):
DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require

# Private Supabase Storage bucket:
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<server-only service role key>
SUPABASE_STORAGE_BUCKET=optical-uploads

# Optional first boot only:
ADMIN_EMAIL=you@your-domain.example
ADMIN_PASSWORD=a-long-unique-password
```

Notes:

- `NODE_ENV=production` enables `Secure` session cookies and Express proxy trust.
- `APP_ORIGIN` must match the public URL exactly, including `https://` and without a
  trailing slash. Cross-origin state-changing requests are rejected otherwise.
- `DATABASE_MIGRATION_URL` is an owner/migration credential used only from your
  machine or CI. Never add it to the Render runtime service.
- `DB_FILE` and `UPLOAD_DIR` are only used when no `DATABASE_URL` is configured and
  when the storage driver is local.
- `ADMIN_EMAIL` + `ADMIN_PASSWORD` create the first administrator only when the email
  is not already registered. Remove `ADMIN_PASSWORD` after the first successful boot
  if you prefer; the account and password hash persist in the database.
- Sessions are not migrated. Existing users and administrators must log in again
  after cutover.
- No JWT/secret key is needed. Session tokens are random and stored hashed in the
  database.
- Never commit `.env`, `optical.db`, `optical.db-wal`, `optical.db-shm` or uploaded
  images.

## Supabase PostgreSQL and Storage (production)

### 1. Create the Supabase resources

1. Create/open the Supabase project (`optical-app`).
2. Copy the **Session Pooler** connection string from
   **Project Settings → Database → Connection pooling** (port `5432`).
   The host looks like `aws-0-<region>.pooler.supabase.com` and the username
   looks like `postgres.<project-ref>`.
3. Create a **private** Storage bucket named `optical-uploads`.
4. Copy the project URL and the **service role** key from
   **Project Settings → API**. Keep the service role key server-side only.

### 2. Create the schema and import data

Run these from a trusted machine, using the owner/migration connection:

```bash
# 1. Apply the versioned schema (safe to re-run; applied files are tracked).
DATABASE_MIGRATION_URL="postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres?sslmode=require" npm run db:migrate

# 2. Import users, posts, jobs, courses, chat, payments, etc. from SQLite.
#    Sessions are intentionally skipped. Explicit IDs and sequences are preserved.
DATABASE_MIGRATION_URL="postgresql://..." npm run db:import -- backups/optical-YYYYMMDD-HHMMSS.db

# 3. Verify counts, max IDs, bcrypt hashes, ciphertext and sequences.
DATABASE_MIGRATION_URL="postgresql://..." npm run db:verify -- backups/optical-YYYYMMDD-HHMMSS.db
```

Do not run `db:import` twice expecting duplicates: inserts use
`ON CONFLICT DO NOTHING`, but always verify counts before cutover.

If an earlier prototype of the PostgreSQL adapter created partial tables in this
project, inspect them before running the migrations. `CREATE TABLE IF NOT EXISTS`
does not add missing columns to an existing table. On a disposable/staging
project, start from an empty `public` schema instead of mixing old partial DDL
with the versioned migrations.

### 3. Apply least-privilege roles and RLS

After the schema and data are in place, edit the placeholder password in
`supabase/rls_and_roles.sql` and run it as the database owner:

```bash
psql "postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres?sslmode=require" \
  -f supabase/rls_and_roles.sql
```

Then set `DATABASE_URL` to the runtime Session Pooler URL. If you use the
`app_runtime` role, the pooler username is `app_runtime.<project-ref>`.

### 4. Copy uploads to Supabase Storage

If the previous deployment had files in `public/uploads` or `UPLOAD_DIR`:

```bash
SUPABASE_URL="https://<ref>.supabase.co" \
SUPABASE_SERVICE_ROLE_KEY="..." \
SUPABASE_STORAGE_BUCKET=optical-uploads \
UPLOAD_DIR="./public/uploads" \
npm run storage:sync
```

The adapter keeps the existing keys (`avatars/...`, `posts/...`, `chat/...`), so
stored `/uploads/...` URLs and the mobile API continue to work. Files stay private
and are served only after the existing authentication and ownership checks.

### 5. Configure Render

Import `render.yaml` or update the existing service:

1. Runtime: **Node**, build `npm ci`, start `npm start`,
   health check `/api/health`.
2. Add `DATABASE_URL` (Session Pooler), `SUPABASE_URL`,
   `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=optical-uploads`,
   `APP_ORIGIN`, and the existing `APP_ENCRYPTION_KEY`.
3. Do **not** add `DATABASE_MIGRATION_URL` to Render.
4. Remove the old SQLite disk once the PostgreSQL deployment is verified.
5. Deploy. Render serves the site over HTTPS, so the session cookie is `Secure`.

> SQLite writes made after the import are not copied automatically. Freeze writes
> (stop the old service or put it in maintenance) before the final import, then
> redeploy against Supabase.

### Troubleshooting: accounts or posts disappear after a deploy

If registering an account returns `"user": { "id": 1 }` after users already exist,
the service is still writing to ephemeral SQLite storage. Confirm `DATABASE_URL`
is set on the running service and that the log does not say the SQLite database
was selected. If `DATABASE_URL` is set, the app uses PostgreSQL and does not read
`DB_FILE`.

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
- [ ] An unapproved company/trainer/recruiter receives `403` when publishing.
- [ ] After Admin → Organizations approves the publisher, the same account can publish.
- [ ] A new job is `pending`; Admin → Jobs → Approve makes it publicly visible.
- [ ] The configured active-job limit is enforced; `null` allows unlimited.
- [ ] Revoking a publisher closes their active jobs.

### Admin and safety

- [ ] Set `ADMIN_EMAIL`/`ADMIN_PASSWORD`, log in, and confirm `/admin` loads.
- [ ] A non-admin visiting `/admin` is redirected to `/home`.
- [ ] A non-admin calling `/api/admin/stats` receives `403`.
- [ ] Admin stats match real database counts.
- [ ] Admin can approve a publisher, block/unblock a user and moderate a job.
- [ ] Admin → Organizations lists companies, recruiters and training institutes.
- [ ] Admin can approve a pending job, and a publisher cannot self-activate it.
- [ ] Blocked users cannot log in and their sessions are invalidated.
- [ ] An admin cannot block/suspend/revoke their own admin access.
- [ ] Admin actions appear in the audit log.
- [ ] A non-admin visiting `/admin-panel/` is redirected to `/home`.

### Layout and assets

- [ ] Phone width has no horizontal overflow and the bottom dock is usable.
- [ ] Desktop home shows the three-column layout.
- [ ] Admin tables/sidebar are usable on desktop.
- [ ] Uploaded post images load through `/uploads/...` from Supabase Storage.
- [ ] Anonymous and non-owner requests to private `/uploads/...` files return `404`.
- [ ] No `.env`, database file or service-role key is present in GitHub.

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
