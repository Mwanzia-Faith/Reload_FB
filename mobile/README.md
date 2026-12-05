# Front Belt for Android and iOS

This folder is the **native app**: the same Front Belt that runs at
<https://mwanzia-faith.github.io/Reload_FB/>, packaged as an installable app for
Google Play and the App Store.

There is one Front Belt, not three. `scripts/copy-web.mjs` copies `index.html`,
`manifest.webmanifest` and `assets/` from the repo root into `www/`, and
[Capacitor](https://capacitorjs.com) puts that folder inside real, native
Android and iOS projects. So the app and the website share every line of code,
every listing and the same Firestore database — fix a bug once and it is fixed
in both.

| Path | What it is |
| --- | --- |
| `capacitor.config.json` | App id `ke.co.frontbelt.app`, app name, and the `www` folder it packages |
| `scripts/copy-web.mjs` | Builds `www/` from the site at the repo root |
| `scripts/native-links.js` | Hands Call, WhatsApp, Directions and a partner's website to the phone's own apps (shipped only inside the app) |
| `scripts/live-sync.js` | Reloads the app from the live site when the site is a newer version and that page is whole, so a site change reaches an installed app without a new build (shipped only inside the app) |
| `scripts/make-app-icons.mjs` | Draws the launcher icon and splash screens from `assets/icon-512.png` |
| `assets/` | The generated icon and splash sources |
| `android/` | The Android Studio project |
| `ios/` | The Xcode project |
| `www/` | Generated. Never edit it by hand — it is overwritten on every sync |

## What you need

| | Android | iOS |
| --- | --- | --- |
| A computer running | Windows, macOS or Linux | **macOS only** (Apple requires Xcode) |
| Installed | [Android Studio](https://developer.android.com/studio) (it brings the SDK and a JDK) | [Xcode](https://developer.apple.com/xcode/) from the Mac App Store |
| Store account | Google Play Console, US$25 once | Apple Developer Program, US$99 a year |

Neither can be built on this machine as it stands: it has no JDK, no Android
SDK and, being Windows, no Xcode. The projects below are complete and ready for
whichever machine has those tools.

## Build and run

From this folder:

```bash
bun install          # once
bun run sync         # copy the site into the app, then update both projects
bun run open:android # opens Android Studio; press Run
bun run open:ios     # opens Xcode on a Mac; press Run
```

`bun run sync` is the one to remember. **Run it after any change to the site**,
otherwise the app still has yesterday's files.

To see what the app will show without any native tooling, serve the bundle:

```bash
cd www && python -m http.server 8000
```

It is the website — the only difference in the app is `native-links.js`, which
is a no-op in a browser.

### Icons and splash screens

```bash
bun run icons
```

This re-reads the brand mark at `assets/icon-512.png`, samples its navy, and
regenerates Android's launcher icons (including the adaptive icon) and every
iOS splash size. Run it if the logo changes, not on a normal sync.

## What the app opens, and how a change reaches the phone

The app loads its pages **from inside the app**, not from the website. That
makes it start instantly and work on a bad connection, and it passes App Store
review (a review team will reject an app that is only a web view of a public
URL in some categories).

So that the app is never left holding an old copy of the site, it checks the
website when it opens. `scripts/live-sync.js` reads `assets/version.json` from
both the copy inside the app and from
<https://mwanzia-faith.github.io/Reload_FB/>; if they differ, the app reloads
itself from the website and runs the live site from then on. It checks again
whenever the app comes back to the foreground, and does nothing at all when
there is no connection.

The version number is not trusted on its own: before switching, the app reads the
live `index.html` as well and only moves when that page is complete and loads
the exact build `version.json` named. A half-finished deploy, an error page or a
place left behind from the release before therefore never takes the phone over —
the app stays on the copy it was installed with.

In practice: **bump `assets/version.json` when you change the site** (the build
stamp in `index.html` too), push, and the next time anyone opens the app it is
on the new version. No APK, no store upload. Only the files that ship inside
the app — `native-links.js`, `live-sync.js`, the launcher icon — need a new
build.

**This also covers apps already on a phone.** An installed app compares the
version it shipped with against the live one every time it opens, so a phone
holding a build from before the change reloads the live site the next time the
app is opened — no reinstall, no Play Store update. The one exception is the
very first build (before this check shipped at all): an app with no version
check in it has nothing to run, so that single install has to be done once by
hand. Every build after it follows the site on its own.

What still needs the network: listings, sign-in, the daily status and the
partner console. Those are Firestore, and the app talks to the same Firebase
project as the website — no extra configuration, no `google-services.json`
(that file is only for push notifications, which are not built yet).

## Permissions, and why each one is there

- **Location** (`ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`,
  `NSLocationWhenInUseUsageDescription`) — *Use my location*, the distance sort
  and pinning a partner's door. Asked for only when someone taps the button, and
  the position never leaves the phone.
- **Internet** — the directory itself.
- The `<queries>` block in `android/.../AndroidManifest.xml` lets Android 11+
  resolve the dialler, email, maps and browsers, so **Call**, **WhatsApp** and
  **Directions** leave the app instead of dying silently inside it.

## Shipping a release

1. `bun run sync` — the app now holds the current site.
2. Bump the version in both projects (Capacitor does not do this for you):
   - Android: `versionCode` and `versionName` in `android/app/build.gradle`.
   - iOS: *Version* and *Build* in Xcode → App → General.
3. **Android**: *Build → Generate Signed App Bundle*, using a keystore you
   create once and keep safe — losing it means you can never update the app
   again. Upload the `.aab` to Play Console.
4. **iOS**: *Product → Archive → Distribute App → App Store Connect*, then
   submit from App Store Connect.

Store listings also need a description, screenshots from a real device, a
privacy policy URL (the site's own is fine) and a data-safety form: this app
collects an account email and a location fix only while in use, and shares
neither with partners.

## Current settings

| | |
| --- | --- |
| App id / bundle id | `ke.co.frontbelt.app` — change it *before* the first store upload, never after |
| Android | minSdk 26 (Android 8), compile and target SDK 37 |
| iOS | deployment target 16.0, iPhone and iPad |
| Orientation | as the website: portrait on phones, free on tablets |
| Dark mode | follows the phone — the site's dark theme is already built |
