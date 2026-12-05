# Optical Community — Admin Panel (demo build)

A standalone, static administration front end for the Optical Community. It has
its own login screen, navigation, design system, sample dataset and state
handling, and it does **not** depend on the main Express app or its database.

## What is real and what is sample

- **Sample:** every member, organization, job, live class, course, payment,
  subscription, report and activity entry. All figures are invented.
- **Simulated:** signing in, blocking a member, approving a job, refunding a
  payment, resolving a report, saving settings — each one updates a local
  dataset and writes an activity entry in `localStorage`.
- **Not connected:** there is no API call, no session, no server-side
  authorization and no database write. The panel is a UI demonstration only.

Demo sign-in credentials are pre-filled (`admin@demo.opticalcommunity.test` /
`demo-admin`); the form accepts any non-empty values because nothing is
verified. Use **Settings → Reset sample data** to restore the original dataset.

## Sections

Dashboard, Members, Organizations, Jobs, Live classes, Courses, Payments,
Subscriptions, Moderation, Reports, Activity log and Settings.

Charts are inline SVG drawn from the sample series; no chart library or external
asset is loaded besides the two brand font files from Google Fonts.

## Run it locally

The panel needs no build step or dependencies.

Served by the main application:

```
npm start
# http://localhost:3000/admin-panel/
```

Served on its own:

```bash
npx --yes serve public/admin-panel
# http://localhost:3000 (or the port serve prints)
```

Any static host works, because `index.html` and `assets/` use relative paths
only. A subdirectory is fine (for example `/admin/`) as long as the whole folder
is uploaded together.

## Configure the link back to the User Panel

This folder is meant to be hosted on its own, so the two community links
("Back to the community" on the sign-in screen and "Open the community" in the
sidebar footer) are driven by one constant:

```
assets/config.js
└─ window.ADMIN_PANEL_CONFIG.USER_PANEL_URL
```

The default is an empty string, a placeholder that leaves both links at `/`
(what you want while the panel is served by the main app). Once the deployed
User Panel URL is known, set it in that one place:

```js
window.ADMIN_PANEL_CONFIG = {
  USER_PANEL_URL: 'https://your-user-panel-host'
};
```

No trailing slash is required. Nothing else needs editing, and no URL is
invented in this repository.

## Deploy it separately

1. Upload the contents of this folder to a static host (Netlify, Cloudflare
   Pages, GitHub Pages, S3 + CDN, Render static site, and so on).
2. Publish `index.html` as the entry point; no rewrite rules are required —
   navigation uses the URL hash and every asset path is relative.
3. Optional: restrict access at the host level (HTTP basic auth, SSO, IP
   allow-list). This demo build has no real authentication, so do not point it
   at real customer data or treat it as a production admin console.

For a production panel, put it behind real authentication and server-side role
checks, and replace the local dataset with authenticated API calls.

## Files

```
public/admin-panel/
├─ index.html            Login screen and panel shell
├─ assets/
│  ├─ admin.css          Self-contained design system
│  ├─ app.js             Sample data, sections, charts, interactions
│  ├─ config.js          USER_PANEL_URL — the only setting to edit
│  └─ favicon.svg        Brand mark
└─ README.md
```

`localStorage` keys: `oc-admin-demo-v1` (dataset) and `oc-admin-demo-session`
(simulated sign-in state).
