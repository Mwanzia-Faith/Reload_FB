# Front Belt

Official website for **Front Belt**, a place finder for Nairobi. Seven categories — **Health** (clinics and pharmacies), **Food**, **Beauty**, **Tech & Money** (phones, M-Pesa, banks, microfinance), **Books**, **Home & Living** and **Accommodation** — each with its own icon and layout. Everything is found by where it is and how far it is; only Health shows today's status and wait time.

**Connect, Compare & Access.**

A business that lists here is a **partner**. Front Belt is the service; partners are the businesses. Nothing appears on the public site until the Front Belt team has reviewed and approved it — see *How a listing gets approved* below. The money model lives in [BUSINESS.md](BUSINESS.md).

Jua kabla ya kwenda.

## What is in this repo

| File | Purpose |
| --- | --- |
| `index.html` | Every view: the home page, the explorer (all categories or one, themed), the About page (what makes Front Belt different), trust framework, the partners page, FAQ, contact, sign-in, the personal dashboard, the partner console, the team console and team access. |
| `assets/styles.css` | The design system — colours, type, layout, light and dark themes, plus the per-category card layouts. |
| `assets/data.js` | The category catalogue (ids, icons, colours, types) and the sample listings used when no database is connected. |
| `assets/store.js` | The data layer. One API, two backends: local demo (`localStorage`) and Firebase (Firestore + Auth). Picks Firebase automatically as soon as `assets/firebase-config.js` holds a real config. |
| `assets/firebase-config.js` | The Firebase web config (public identifiers only — never a secret). |
| `assets/app.js` | Routing, GPS search, sign-in, the partner console with the review tracker, the team console with the review queue, and the OpenStreetMap import. |
| `assets/logo.svg` | The brand mark — a map pin holding a seven-colour compass, one wedge per category, with the belt ribbon behind it. Used in the header and as the favicon. |
| `manifest.webmanifest` | Lets visitors install the site to their phone’s home screen. |
| `assets/icon-192.png`, `assets/icon-512.png`, `assets/apple-touch-icon.png`, `assets/og.png` | PNG icons rendered from the logo: home-screen icons, the iOS touch icon, and the picture shown when the link is shared. |
| `firestore.rules` | **The real access control.** Deploy these to Firebase — they are what stop a partner approving its own listing. |
| `BUSINESS.md` | The money: who pays, what they pay for, the cost base, break-even and the 90-day test. |
| `mobile/` | The Android and iOS app: the same site, packaged by Capacitor. See [mobile/README.md](mobile/README.md). |

No build step and no dependencies: the site runs from any static host.

## Viewing it locally

Serve the folder (opening `index.html` from disk works too, but a server behaves like the live site):

```sh
python -m http.server 8000
```

Then visit <http://localhost:8000>.

## Hosting on GitHub Pages

1. **Settings → Pages**
2. **Build and deployment → Source**: *Deploy from a branch*
3. Branch **main**, folder **/ (root)**, **Save**

Live at <https://Mwanzia-Faith.github.io/Reload_FB/> in about a minute.

## Three kinds of visitor

The first thing the site asks is who you are, and everything after that follows your answer.

| Who | Where they land | What they can do |
| --- | --- | --- |
| **Someone looking** (`#/find`) | Explorer | Browse every category or one, search by distance, filter, save listings, see today's status for Health |
| **Partner** — the business (`#/partner`) | Partner console | Submit a listing for review, watch it move *received → in review → approved*, fix and resubmit if turned down, then edit details, post the daily status (Health), apply for a higher trust level, hide the listing |
| **Front Belt team** (`#/admin`) | Team console | Work the review queue (approve, or not approved with reasons the partner sees), enlist listings in any category, edit coordinates, set trust levels, publish or remove listings, import drafts from OpenStreetMap |

Sign-in returns each account to its own console, so nobody has to remember a URL.

## How a listing gets approved

```
partner submits  →  received  →  in review  →  approved (live)  |  not approved (+ reasons)
```

1. A partner submits from **`#/partner`**. The record is created `published: false, reviewState: 'pending'` — it is invisible to the public immediately, and `firestore.rules` will not let it be created any other way.
2. The partner's console shows the tracker and the promise: *we aim to answer within 2 working days*.
3. The team opens **`#/admin`**. The review queue is the first thing on the page. **Start review** marks it `in_review`.
4. **Approve** sets `published: true` and it appears in search at once. **Not approved** opens a checklist of requirements (pin on the door, phone reachable, name matches the signboard, duplicate, missing licence…) plus a free-text note. The partner sees exactly those words, fixes the listing and resubmits into the same queue.

A partner can never approve itself, raise its own badge or publish itself — those fields are not in its allowed edit list in `firestore.rules`. After changing rules, **republish them** in Firebase (Firestore → Rules → Publish).

## Where the map data comes from (not Google)

- **Tiles:** OpenStreetMap, drawn with Leaflet. No Google Maps key, no bill.
- **"Use my location":** the browser's own Geolocation API, on the device.
- **Address lookup:** Nominatim, the open geocoder, used only when the team asks for it.
- **New places:** the team console's *Open map data* panel queries the Overpass API for businesses near an area that are not yet listed, and adds them as **drafts in the review queue** — never published automatically. Attribution stays visible: *© OpenStreetMap contributors, ODbL*.
- **Directions:** the Start button hands over to whatever map app the phone already has. It is a link, not a dependency; the detail sheet also links to the place on openstreetmap.org.

## Team access — keeping the console private

The team console has its own entrance at **`#/team`**. It is not linked from the navigation, the footer or anywhere else on the public site, and the page is marked `noindex,nofollow` so search engines keep out.

What happens on each path:

- **Not signed in** → `#/admin` sends you to `#/team`, never to the console.
- **Signed in as a patient or clinic** → `#/team` says *"Not a team account"*, offers to sign out, and shows nothing from the console. Any console content already in the page is wiped before the redirect.
- **Team account** → straight to the console, and the header button reads **Team**.

**Demo mode** (no Firebase config yet) asks for a **team code** instead of an account, because there is no server to check a password. The default is:

```
ILOVEFB
```

Change it in `assets/app.js`:

```js
var TEAM_CODE = 'ILOVEFB';
```

Be clear about what that is: the page hides the console and the code stops a visitor clicking around your demo from wandering in, but both live in the page source. **A static page cannot keep a secret.** Real access control is the next section.

## Making it genuinely private: connect Firebase

1. Create a project at <https://console.firebase.google.com>.
2. **Build → Firestore Database → Create database** (production mode).
3. **Build → Authentication → Sign-in method → Email/Password → Enable**.
4. **Project settings → Your apps → Web app** and copy the config into `assets/firebase-config.js`:

```js
window.FIREBASE_CONFIG = {
  apiKey: '…',
  authDomain: '…firebaseapp.com',
  projectId: '…',
  storageBucket: '…appspot.com',
  messagingSenderId: '…',
  appId: '…'
};
```

5. **Create your own team account**: sign in once on the site (it will be created as a patient), then open **Firestore → users → your uid** and change `role` to `admin`.
6. **Deploy `firestore.rules`** — Firestore → Rules → paste the contents of `firestore.rules` → **Publish**. Without this step, the rules that ship with a new project block everything and the site will look empty. Republish whenever `firestore.rules` changes: the current file allows the `category` and `type` fields, and an older copy would reject them.

After that, the rules are what protect you:

- only `role == 'admin'` can create, publish, delete or change the trust level of a clinic,
- a clinic can edit its own details and post its daily status, but **cannot touch `trust` or `published`** — it can hide itself, never republish itself,
- nobody can set their own role, so nobody can promote themselves to team,
- signed-out visitors can only read clinics where `published == true`,
- verification requests are readable by their owner and the team, and only the team can approve them.

Because the team role is granted in the Firebase console, it can never be obtained from the website.

> Firebase's free Spark plan is enough to start. Note that Cloud Storage is not used here; clinics are documents, not files.

## Categories and directions

The home page shows the six categories with live counts. Each opens its own themed view (`#/c/food`, `#/c/beauty`, …) — a different accent colour, icon and card layout per category, driven by CSS classes rather than separate pages:

| Category | What it holds | Layout |
| --- | --- | --- |
| **Health** | Clinics, pharmacies, dental, labs | The original card: status pill, wait time, busyness bar, trust badge |
| **Food** | Bakeries, pizza, chicken, restaurants | Cards with a warm accent bar across the top |
| **Beauty** | Salons, kinyozi, spa, nails | Soft rounded cards with a circular icon |
| **Tech & Money** | Phone shops, electricals, Airtel and M-Pesa agents | Dense single-column list rows |
| **Books** | Bookshops, libraries, stationery | Cards with a coloured shelf edge |
| **Home & Living** | Furniture, showrooms, home items | Larger showroom-style tiles |

Every listing except Health shows type, tags, hours and distance — no wait time, by design.

**Directions.** Each card carries a **Directions** button, and tapping a card opens a detail sheet with a small map, Drive/Walk/Transit modes and a **Start** button. All of them open Google Maps with the destination pinned and the visitor's position as the origin (once they have shared a location), so the actual turn-by-turn navigation happens in Maps — the site finds the place, Maps leads you there.

## How distance and location search works

Visitors do not need to know an area name. **Use my location** asks the browser for a GPS fix, then the page:

- calculates the true great-circle distance to every clinic (Haversine formula, no API needed),
- sorts nearest first and flags the closest **open** clinic,
- keeps re-sorting while the visitor moves (`watchPosition`, ignoring movement under 30 m),
- can drop optional pins on an OpenStreetMap map (Leaflet, loaded only when the map is first opened).

The location never leaves the device: no geocoding call, nothing sent to a server. If location is blocked, search falls back to name and area filters.

Distances are only as good as the clinic coordinates. The sample clinics sit at the centre of each Nairobi area, so distances to them are illustrative — real listings carry real `lat`/`lng`, captured either by the team in **Add clinic** or by the clinic itself in its console.

## Will the email actually arrive?

Two different things are going on, and only one of them is the site's job.

**The address itself.** `frontbelttechnologiesltd@gmail.com` is an ordinary Gmail mailbox, and `gmail.com` publishes working mail servers (MX records checked), so mail addressed to it is delivered if the account exists. Nothing the website can do changes that — if the mailbox exists, it receives; if it does not, the sender gets a bounce. Sending yourself one message is the only real test.

**How the site hands the message over.** Right now the contact form builds a `mailto:` link, which hands the message to the *visitor's* email app. That works on a desktop with Outlook or on a phone with Gmail set up — but on a locked-down browser, or a phone with no mail account configured, it silently does nothing. Nothing is lost, but the message never leaves.

So you have two options:

### Option A — keep it as it is

Free, no accounts, no dependency. The button says **Open in my email app**, and if nothing opens the page now tells the visitor to email the address directly.

### Option B — the form sends it for you (recommended)

The message is posted straight to a form service that emails it to you. The visitor needs no email app at all, and you get a copy in your inbox plus a record on the service.

1. Go to <https://web3forms.com> and enter `frontbelttechnologiesltd@gmail.com`. It emails you a free **access key**.
2. Paste it into `assets/app.js`:

```js
var CONTACT_KEY = 'your-access-key-here';
```

3. Commit and push. The button becomes **Send message**, and submissions are delivered directly.

That signup email is itself the proof you were asking for: if that key arrives in the inbox, the mailbox receives mail from the outside world.

Notes on this choice: Web3Forms' free tier is 250 submissions a month, it removes the need for a server, and the access key is public by design — it can only submit to the address it was issued for, so it cannot be abused to send from your identity. If you later want submissions stored in your own database instead of only emailed, the same handler is one place to change.

## Ordering ahead: the wait time in Food

Health shows a wait time because a clinic updates it by the hour. Food works the
other way round: a bakery, pizza place or restaurant hands out **ticket numbers**,
and the wait is the queue itself.

- **A customer** opens a Food listing and taps **Get my place in the queue** — a
  name and what they are ordering. They get a ticket number, how many orders are
  ahead, and roughly how long that is. It updates live; the ticket is kept on
  their own device.
- **A partner** opens the partner console to **Orders and wait time**: the
  tickets in the kitchen now, **Ready** and **Collected** buttons, the minutes
  one order takes, and a switch to pause orders. The wait customers see is
  _orders ahead × minutes per order_, so those two dials are the whole setting.
- **What is stored:** `queues/{listingId}` holds only counters and those two
  settings — no names — so it is public, which is how anyone can see the queue.
  `orders` holds the name and the order, readable only by the business that owns
  the listing and the Front Belt team.
- **Rules:** the queue and order rules are in `firestore.rules`; **republish
  them** in Firebase (Firestore → Rules → Publish) or ordering will be refused.

## Booking a time: the wait time in Beauty

Food sells places in a queue; a salon, kinyozi or spa sells **appointments**. The
board is the partner's day, cut into times.

- **A partner** opens the partner console to **Bookings and wait time**: the day,
  opening and closing time, how many minutes one appointment takes, and how many
  people they can take at once. **Save these times** puts the day on the board.
  Each time then shows `booked / places` with **−** and **+**, so a booking taken
  by phone or at the counter is counted too — that is how the board stays true.
  "Booked with you" lists the names and services from the site, with **Served**
  and **Cancel**.
- **A customer** opens a Beauty listing and sees the next free time and how long
  until it, then the times for the next two days: places still free are tappable,
  full ones are struck through. Tapping one asks for a name and what they are
  coming in for, and holds the place. The booking is kept on their own device;
  they can cancel it from the listing and it frees the place again.
- **What is stored:** `slots/{listing_day_time}` holds only the day, the time,
  how many places there are and how many are booked — no names — so it is
  public, which is how anyone can see what is still free. `bookings` holds the
  name and the service, readable only by the business that owns the listing and
  the Front Belt team.
- **Rules:** the `slots` and `bookings` rules are in `firestore.rules`;
  **republish them** in Firebase (Firestore → Rules → Publish) or booking will
  be refused.

If the live database drops for a moment, the site now reconnects on its own
(2.5s, then 5, 10, 20, 30 seconds, up to twenty tries) and keeps the listings it
already has on screen, instead of leaving sample listings until a reload.

## Telling people an update has shipped

`assets/version.json` is the single switch the app checks:

```json
{ "app": "2026-11-13.4", "icon": "buckle-f-2", "note": "what changed" }
```

- Bump **`app`** on every release. Anyone with Front Belt open, or installed on a
  home screen, gets a bar: *“A newer Front Belt is ready — …”* with **Update now**,
  which reloads into the new build. The check runs on load, when the app comes back
  into view, and every five minutes.
- Bump **`icon`** when the icon changes. An installed app then says the icon has
  changed and asks the owner to remove the shortcut and add it again — no browser
  swaps a home-screen icon on its own.
- **`note`** is the few words shown in the bar. Keep it short.

Nothing is cached, so there is no cache to purge: the bar exists because an open
page — or an installed app — can be running yesterday's HTML until it reloads.

### The build stamp on the scripts

`index.html` loads its own files with the same version on the end:

```html
<script src="assets/app.js?v=2026-12-02.1"></script>
```

That `?v=` is what stops a browser replaying a cached `app.js` from before your
change — the case where a partner insists a button is missing but the live file
has it. **Bump it in the same commit as `assets/version.json`, on every release:**
the stylesheet link, `data.js`, `firebase-config.js`, `store.js` and `app.js` all
carry it. If the two ever disagree, the site keeps working, but a fresh visit may
still be served the previous release until the stamped URL changes.

## Reminding a partner to update their status

A Health listing is only as good as today's status, and a partner who never
opens the site cannot be reminded by an in-page pop-up. There are two reminders,
and they are different jobs:

- **In the browser** — when a partner opens the console and today's status is
  missing, the console asks (two buttons). The phone notification at their own
  opening time, at noon if the status is still missing, and at their closing
  time also works, but only while Front Belt is open in a tab or on the home
  screen. This is built in and needs nothing.
- **By email** — reaches them even when the site is closed. The partner switches
  it on in their console under *Daily reminder*, sets **the time they open** and
  **the time they close** (`remindOpen` and `remindClose` on their listing), and
  gives the address it should go to (`remindEmail`). The public listing never
  shows the address. They are written to at their opening time, again at noon if
  the status is still missing, and once more at their closing time — a business
  that opens after noon gets no noon message, because its day has not started.
  The card says where it stands: **On** with the address and those times,
  **Paused** when an address is saved but the tick is off, **Not on yet** when
  no address is saved — so nobody has to guess whether the email will come.

`.github/workflows/status-reminders.yml` runs `scripts/status-reminders.mjs`
every 15 minutes from **05:00 to 22:45 East Africa Time** (02:00–19:45 UTC),
because the three reminders fall at times each partner chose:

1. It reads the published listings from Firestore's REST API — the same public
   read the site does, so it needs no service account and no Firebase key.
2. It keeps the Health listings where **today is one of the partner's working
   days** and **today's status is still missing**. A day they are closed is never
   a reason to write to them, and a reminder switched off is respected.
3. It emails each one through [Brevo](https://www.brevo.com) — one short message
   with a button back to the console. The noon message says plainly that the
   status is *still* missing, the closing one that the day was never updated, and
   a partner who updated in between is not written to again.

   **The clock, not the schedule, picks the message.** GitHub's scheduled runs
   sit in a best-effort queue and often start late, so the script reads the
   Nairobi clock when it actually starts and asks which of *that listing's* three
   times has already passed: the latest one not yet sent today. Outside
   05:00–23:00 it sends nothing, and `.reminder-state.json` (carried between
   runs by the Actions cache) records each nudge per listing per day, so a late
   or repeated run never sends the same one twice.

**To switch it on** (once):

1. Create a Brevo account and an API key (Settings → SMTP & API → API keys).
   Verify `frontbelttechnologiesltd@gmail.com` as a sender address first
   (Senders, domains & IPs → Senders → Add a sender). Brevo emails the address a
   code; without that step every send is refused.

   When the key is created, choose **Restricted** access and give it one row:
   **Transactional email → All**. Every other row stays **None**. `Read` on
   *Transactional email* can look at the log but cannot send, so `All` is the
   only setting that lets the workflow work.
2. In GitHub: **Settings → Secrets and variables → Actions** → new secret
   **`BREVO_API_KEY`**, and (optionally) **`SENDER_EMAIL`** if the sender is not
   the Front Belt address.
3. Run the workflow once by hand with *Only list who would be emailed* ticked to
   see who it would write to, then untick it and run again.

   To prove the key, the sender and the inbox *before* a morning depends on them,
   run it once with **Send one test email to this address now** filled in: it
   sends the same message at once, subject marked `[Test]`, and ignores the
   dry-run tick. A `401` or `Access denied for resource` in that run means the
   key's permission row is not `Transactional email → All`.

Until the key is set the workflow runs happily and sends nothing: it prints
`No BREVO_API_KEY set` and the list it would have emailed. Check the job log if a
morning goes by with no mail — it says, listing by listing, why someone was
skipped (`no reminder email saved`, `closed today`, `status already saved today`).

Test the decision rules without touching anyone's inbox:

```bash
node scripts/status-reminders.mjs --self-test     # the listing, clock and once-a-day cases
node scripts/status-reminders.mjs --dry-run --explain   # live listings, nothing sent
```

## The Android and iOS app

The app is not a second product: `mobile/` copies this site into a native shell,
so there is one codebase, one Firestore and one set of fixes. It carries the same
pages, icons and dark theme, plus one small script (`mobile/scripts/native-links.js`)
that hands Call, WhatsApp, Directions and a partner's website to the phone's own
apps instead of trying to open them in a tab that does not exist.

```bash
cd mobile
bun install
bun run sync          # after any change here — copies the site into the app
bun run open:android  # Android Studio
bun run open:ios      # Xcode, on a Mac
```

What is needed to build: Android Studio (any OS) for the `.aab`, and **a Mac
with Xcode** for iOS — Apple allows no other route. Signing, version bumps and
the store steps are in [mobile/README.md](mobile/README.md). Because the app
loads its pages from inside the app rather than from the website, a change here
reaches an installed app only in a new app build.

## Status

Early access. Listings marked *Sample* are demonstrations, not real places — an empty category offers a **Preview sample listings** button so the layouts can be seen without adding real data first. The contact form opens the visitor's email app with the details filled in, addressed to `frontbelttechnologiesltd@gmail.com`.

Location search works today. Clinic status, trust levels and accounts are stored in your browser (demo mode) until a Firebase config is added, at which point they become shared and live.

## Contact

Front Belt Technologies, Nairobi, Kenya — frontbelttechnologiesltd@gmail.com
