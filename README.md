# Optical Community App
Platform for optical students, professionals, trainers and employers.

## Run
    npm install
    JWT_SECRET=change-me npm start     # http://localhost:3000

## Security
- Passwords are hashed with **bcrypt** (12 rounds, per-user salt) before saving in the DB. Plain passwords are never stored.
- Login works only for registered users with the correct password.

## Mobile (Android + iOS)
The web UI is responsive (phone/tablet/desktop) and installable as a PWA.
For store builds wrap it with Capacitor: `npx cap init && npx cap add android && npx cap add ios`.
