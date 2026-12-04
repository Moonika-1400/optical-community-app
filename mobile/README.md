# Optical Community — mobile app (Expo)

This is the installable Android/iOS app for Optical Community. It uses the same
Express API and the same theme as the website:

- **Native screens (React Native):** login and the home feed (compose, like,
  comment, pull-to-refresh, pagination), matching the site's navy/blue design.
- **Website fallback:** the `More` button and profile shortcuts open the remaining
  features (jobs, network, messages, learning, admin, payments) inside an in-app
  browser, so nothing is lost while more screens are converted.

The website project is not modified by the app. Build with Expo EAS for Android
and iOS.

## 1. Point the app at your website

Both the native API calls and the in-app browser use a public HTTPS URL where the
Express site is running (the APK cannot reach `localhost` on your computer). Edit
`mobile/app.json`:

```json
"extra": { "appUrl": "https://your-domain.example" }
```

Or pass it at build/run time: `EXPO_PUBLIC_APP_URL=https://your-domain.example`.

## 2. Install and run locally

```bash
cd mobile
npm install
npx expo install --fix   # aligns native module versions with this Expo SDK
npx expo start
```

Scan the QR code with Expo Go (Android) or the Camera app (iOS). For a native test
build use `npx expo run:android` (Android Studio required) or
`npx expo run:ios` (macOS + Xcode required).

## 3. Build installable files

One-time setup:

```bash
npm install -g eas-cli
eas login
eas build:configure
```

Builds:

| Output | Command | Profile |
| --- | --- | --- |
| Android APK (direct install/testing) | `npm run build:apk` | `preview` |
| Android AAB (Play Store upload) | `npm run build:aab` | `production` |
| iOS IPA (App Store / TestFlight) | `npm run build:ipa` | `production` |

The IPA needs a paid Apple Developer account; EAS walks you through certificates
and provisioning. Android APK/AAB need only a free Expo account.

## 4. Publish to the stores

```bash
eas submit -p android --profile production   # Play Store
eas submit -p ios --profile production       # App Store Connect
```

Set `ios.bundleIdentifier` and `android.package` in `app.json` before the first
store build, and raise `version` / `versionCode` for later releases (`eas.json`
increments them automatically for production).

## Notes

- Website-only changes are available immediately in the in-app browser; changes
  to the native screens need a new build.
- The in-app browser only loads your domain (plus the Jitsi live-class room);
  other links open in the phone browser.
- Native screens and the in-app browser keep separate session cookies, so a user
  may need to sign in once when opening the website inside the app.
- Native screens today: login and home feed. Jobs, network, messages, learning
  and admin still open in the in-app browser until they are converted.

