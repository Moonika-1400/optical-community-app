# Deployment guide

Optical Community is a single Node.js service. Production data lives in
**Supabase PostgreSQL** and uploaded files live in **Supabase Storage**, because
the Render free tier has no persistent disk. SQLite remains the local
development, test and rollback database.

Production constraints:

1. **`DATABASE_URL` must use the Supabase Session Pooler (port 5432).**
2. **Uploads must use Supabase Storage** (or a persistent disk on a paid host).
3. **The app must be served over HTTPS** so the `Secure` session cookie works.
4. **`APP_ENCRYPTION_KEY` must stay unchanged** across the migration. See
   **Encryption key backup and recovery** below before you change any environment
   variable.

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

## Real-time updates (Server-Sent Events)

Authenticated chat and notification updates use Server-Sent Events at
`GET /api/events`. The connection uses the normal session cookie and only
receives events addressed to that signed-in user. Multiple browser tabs open
separate streams. The server sends a heartbeat every 25 seconds and closes idle
or failed streams. Logout closes the streams for that session immediately.

Optional limits:

- `SSE_HEARTBEAT_MS` (default `25000`, minimum `1000`, maximum `60000`).
- `SSE_MAX_CONNECTIONS_PER_USER` (default `10`). When a user opens another tab
  beyond the limit, the oldest stream is closed.
- `SSE_MAX_CONNECTIONS` (default `5000`). New streams above this limit get a
  `503` response, and the existing polling fallback keeps the page working.

**Single-instance limitation:** the SSE connection table lives in the memory of
one Node.js process. With several server instances behind a load balancer, a
message saved on instance A is only sent through instance A's streams. A browser
connected to instance B learns about it on the next fallback poll (about 6
seconds for an open chat, 60 seconds for the badge) or on reconnect/visibility
refresh. For true cross-instance real-time delivery, add a shared broadcast
layer such as PostgreSQL `LISTEN/NOTIFY` or Redis pub/sub, and make every
instance publish and subscribe through it. Until then, keep one web instance or
accept the fallback delay.

## Encryption key backup and recovery

`APP_ENCRYPTION_KEY` is a 32-byte secret. The server uses it with AES-256-GCM to
encrypt selected fields at rest:

- user phone numbers and blocked/suspended reasons;
- job contact phone numbers;
- free-text professional profile answers (organization, college, "Other" answers,
  workplace, About me);
- chat message bodies and direct-message notification previews.

It also creates the one-way `phone_hash` that mobile-number sign-in uses.

### Why losing or changing the key is serious

Stored values begin with `enc:v1:`. The key is the only way to decrypt them. There
is no second key, no key identifier in the stored value, and no recovery path in
the application.

- **Lost key:** phone numbers, moderation reasons, job contact phones, encrypted
  profile answers and chat messages cannot be read again. Old database backups do
  not help, because they contain the same encrypted values.
- **Changed key:** new writes use the new key, old rows stay under the old key.
  Reads then return empty fields or error responses. Phone hashes also change, so
  mobile-number sign-in stops matching existing accounts.
- **Deleted or replaced key in the host:** production stops at startup when the
  key check fails. Do not work around this by generating a new key.

Treat the key as permanent production data, not as an ordinary setting.

### Where to store the key

Use an approved password manager or secrets manager. Examples are 1Password,
Bitwarden, Dashlane, AWS Secrets Manager, Google Cloud Secret Manager or Azure Key
Vault. Pick one that your organization already approves.

- Store the exact current value as a secret item named for this service, for
  example `optical-community / APP_ENCRYPTION_KEY / production`.
- Restrict the item to a named group, not to one person's private vault.
- Keep the recovery notes in the same item: service name, environment, date
  stored, and the two custodians.
- Do **not** put the real key in source code, Git history, `.env.example`, a
  README, a ticket, chat, email, a spreadsheet, a plain text file, a build log or
  a screenshot.
- The host's secret field (Render `sync: false`) is a copy for runtime use. It is
  not a backup. If the host loses it, the password manager item is the source.
- Never use the local development key file `.app-encryption-key` in production.
  It is only for development and tests.

### Two authorized recovery custodians

Nominate one primary custodian and one backup custodian. Both must be able to
restore the key. Neither should handle it more than necessary.

1. Put the secret item in a shared vault group with exactly those two people.
   Grant no other member access.
2. Record names, roles and the date in the item and in the operations runbook.
3. Share access through the password manager's sharing feature, not by sending
   the key. Do not read the value aloud, paste it in chat, or email it.
4. Ask each custodian to confirm access once, for example by viewing that the item
   exists. Do not ask them to send the value as proof.
5. When a custodian leaves, remove that person from the vault group and add the
   replacement. The key itself does not change, so no application action is
   needed.
6. Review access at least every six months and after any staff change.

If both custodians lose access at the same time, the key is lost. That is why two
separate people and one controlled vault group are required.

### Restore the exact key and verify it safely

The key check is stored as an encrypted, non-sensitive value in `app_metadata`
(`encryption_key_check`). The server writes it on first start, and every later
start must decrypt it. A wrong key fails that check.

Use this procedure on a trusted machine. Never copy the key into a shell history
that is shared or recorded.

1. Freeze deploys and do not restart the service repeatedly with an unknown key.
2. Get the exact value from the approved vault. Restore the whole value, with no
   extra spaces and no line breaks. Hex keys are 64 characters; base64 keys are
   the base64 form of 32 bytes.
3. Put the value in the host secret field for `APP_ENCRYPTION_KEY`. Do not put it
   in `render.yaml` or any committed file.
4. Before switching traffic, run the read-only check against the production
   database. The safest place is a one-off shell on the host, where
   `APP_ENCRYPTION_KEY` and `DATABASE_URL` are already set. You do not type or
   paste the key:

   ```bash
   npm run encryption:check
   ```

   From another trusted machine, use your secrets manager's own command to pass
   the value, or a short private shell session that you clear afterwards. Do not
   write the key to a file, and do not put it in a shared shell history.

   The command opens a read-only connection. It does not create tables, run
   migrations or write the key check.

5. Read the result:

   - `canary: verified` and `result: OK` mean the key matches the existing
     encrypted data. Continue.
   - `canary: FAILED` means the value is not the key that created the data. Stop.
     Do not deploy. Check that the vault item is the correct environment and that
     the value was copied exactly.
   - `canary: not initialized (legacy database)` means this database has no key
     check yet. The sample results must show `failed=0`. The next application
     start will create the check only if the sampled encrypted values and stored
     phone hashes pass.
   - `Encryption metadata table is missing` means migration 007 has not run. Apply
     migrations with `npm run db:migrate` before starting the new server. This is
     a schema step, not a key step.

6. Deploy or restart with the same key. Production refuses to start when the key
   is missing, malformed or fails the canary check.
7. Smoke test with test accounts: sign in by mobile number, open a chat with an
   encrypted message, open **Settings → Professional profile**, and check an
   encrypted job contact phone as its owner or as an administrator.
8. Write down the recovery in the operations log: time, operator, vault item and
   result. Do not record the key.

### What the diagnostic does and does not prove

The check verifies the canary, then samples up to 25 encrypted values in each
known encrypted column and up to 25 stored `phone_hash` rows. It does not read
every encrypted record. A damaged or mismatched value beyond the sample can stay
undetected. A `phone_hash` whose phone number is missing cannot be checked. Treat
a passing check as strong evidence that the key is correct, not as a full audit of
all records.

### Key rotation is not supported

Do not rotate `APP_ENCRYPTION_KEY` as a normal configuration change, scheduled
maintenance step, or way to respond to a suspected leak.

- The stored format has no key identifier, so the application cannot tell which
  key belongs to which row.
- Replacing the key makes all existing `enc:v1:` values unreadable.
- Startup encryption only skips values that already look encrypted, so plain-text
  rows would be written under the new key and the old key would no longer recover
  them.
- A safe rotation needs a planned re-encryption tool, dual-key read support and a
  new format version. That work is not implemented.

If someone asks for a rotation, stop and plan it as a separate data migration with
backups and a tested rollback. Never click a host "generate" button for this
variable.

### Recovery checklist

Use this when startup fails with the key check, or when the diagnostic fails.

- [ ] Stop deploys and further restarts. Keep the database and its backups.
- [ ] Do not generate, replace or "reset" the key.
- [ ] Open the approved vault item and confirm it is the production item.
- [ ] Confirm the value has no spaces, line breaks or truncated characters.
- [ ] Put the value in the host secret field only.
- [ ] Run `npm run encryption:check` with the production database and that value.
- [ ] Require `canary: verified` and `result: OK` before any deploy.
- [ ] If the canary fails, stop and recheck the vault item and environment. Do not
      try a second, newly generated key.
- [ ] Deploy or restart with the exact key.
- [ ] Confirm `/api/health` returns `ok`.
- [ ] Test phone sign-in, chat, profile free text and an encrypted job phone.
- [ ] Record the incident without recording the key.
- [ ] Review custodian access if the cause was a person or process change.

If the key cannot be found in any approved vault, treat the encrypted fields as
lost. Preserve the database, do not create a replacement key over it, and escalate
to the data owner. A replacement key would make new data readable but would not
recover the old values, and it would make the loss harder to diagnose later.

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
#    Migration 007 adds app_metadata for the encryption-key check value.
DATABASE_MIGRATION_URL="postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres?sslmode=require" npm run db:migrate

# 2. Import users, posts, jobs, job questions and answers, activity events,
#    courses, chat, payments, etc. from SQLite. Sessions are intentionally
#    skipped. Explicit IDs and sequences are preserved.
DATABASE_MIGRATION_URL="postgresql://..." npm run db:import -- backups/optical-YYYYMMDD-HHMMSS.db

# 3. Verify counts, max IDs, bcrypt hashes, ciphertext and sequences.
DATABASE_MIGRATION_URL="postgresql://..." npm run db:verify -- backups/optical-YYYYMMDD-HHMMSS.db
```

Before cutover, run `npm run encryption:check` with the production key and the
production database. It opens a read-only connection, prints only counts and
exits 1 on a key mismatch or when `app_metadata` is missing. A wrong key stops
production startup, so check it before you switch traffic.

Known limit: for an old database without the key-check value, startup samples up
to 25 encrypted values per column and 25 `phone_hash` values before it writes the
check value. A damaged value beyond that sample can pass this one-time check, and
a `phone_hash` without a phone number cannot be verified.

A second `db:import` is safe only with identical data. Identical rows stay
unchanged. If the destination has a row the source does not have, or a row with
the same id or unique key but different content, the whole import rolls back and
names the table and conflict type. Always run `db:verify` before cutover.

Known limit: `post_comments.parent_id` is written in a second pass. A rerun that
finds a different parent for an existing comment aborts instead of updating it;
the importer never rewrites an existing row.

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
  -e APP_ENCRYPTION_KEY='<the existing 64-hex-character key>' \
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
