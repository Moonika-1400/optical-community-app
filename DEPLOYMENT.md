# Deployment guide

Optical Community is a single Node.js service with a file-backed SQLite database.
The important production constraint is simple: **the database file must live on a
persistent disk**, and the app must be served over **HTTPS** so the `Secure`
session cookie works.

## Production environment variables

Set these in your hosting provider (do not commit a real `.env`):

```text
NODE_ENV=production
PORT=3000
DB_FILE=/var/data/optical.db
BCRYPT_ROUNDS=12
APP_ORIGIN=https://your-domain.example
```

Notes:

- `NODE_ENV=production` enables `Secure` session cookies and Express proxy trust.
- `APP_ORIGIN` must match the public URL exactly, including `https://` and without
  a trailing slash. Cross-origin state-changing requests are rejected otherwise.
- `DB_FILE` must point inside the provider's mounted persistent disk.
- No JWT/secret key is needed. Session tokens are random and stored hashed.
- Never commit `.env`, `optical.db`, `optical.db-wal` or `optical.db-shm`.

## Render (recommended)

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
   - Set `DB_FILE=/var/data/optical.db`.
6. Deploy. Render serves the site over HTTPS, so the session cookie is `Secure`.
7. Verify:
   - `https://your-domain.example/` loads.
   - Register a new account.
   - Log in and refresh the dashboard.
   - Log out; `/dashboard` redirects to login.
   - Restart/redeploy the service and log in again — the account must still exist.

> Free Render web services do not include persistent disks. Use a paid instance,
> or use a platform with a volume. Without a mounted disk, SQLite data is lost on
> redeploy.

## Railway

1. Create a project from the GitHub repository.
2. Add a volume mounted at `/data`.
3. Set `DB_FILE=/data/optical.db`.
4. Set `NODE_ENV=production` and `APP_ORIGIN=https://<your-railway-domain>`.
5. Deploy and verify the same checklist as above.

## Docker / VPS

The repository can run in any Node 20.19+ container or VPS:

```bash
npm ci --omit=dev
NODE_ENV=production \
DB_FILE=/data/optical.db \
APP_ORIGIN=https://your-domain.example \
PORT=3000 \
node server.js
```

Mount `/data` as a persistent volume and place a TLS-terminating reverse proxy
(Caddy, Nginx, or the platform's HTTPS load balancer) in front of the app. Do not
run production over plain HTTP, because browsers will refuse to store the
`Secure` session cookie.

## Backups

SQLite keeps the main `optical.db` file plus `optical.db-wal` and
`optical.db-shm` while running. For a consistent backup:

```bash
sqlite3 /var/data/optical.db ".backup '/var/data/backup-$(date +%F).db'"
```

Keep backups outside the container/deployment directory. Restore by stopping the
service, replacing `optical.db`, and starting it again.

## Deployment verification checklist

- [ ] HTTPS URL loads the homepage.
- [ ] Register creates a user.
- [ ] Duplicate email is rejected.
- [ ] Login succeeds with correct credentials.
- [ ] Wrong password is rejected.
- [ ] Dashboard survives a browser refresh.
- [ ] Logout redirects to the public site.
- [ ] `/dashboard` redirects to `/login` after logout.
- [ ] Re-deploy/restart preserves the user.
- [ ] Response includes no password hashes.
- [ ] `Set-Cookie` includes `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`.
- [ ] No `.env` or database file is present in GitHub.

## GitHub update

After reviewing changes:

```bash
git add .
git commit -m "feat: secure optical community site with persistent auth"
git push origin main
```

Only push after checking `git status` and confirming `.env`/database files are
ignored. A public deployment URL should only be shared after the checklist above
passes on the live domain.
