#!/usr/bin/env node
/* ------------------------------------------------------------------
   Front Belt — the reminder that reaches a partner who never opens the site.

   Run every 15 minutes by .github/workflows/status-reminders.yml. What it
   does:

     1. reads every published listing straight from Firestore's REST API —
        the same public read the website itself does, so no extra keys
     2. works out, in East Africa Time, which of the three nudges is due for
        each Health listing today: the one at the time the partner said they
        open, the one at noon if the status is still missing, and the one at
        the time they said they close. Nothing is sent on a day the partner
        is closed, or once today's status has been saved.
     3. emails that partner through Brevo
     4. never sends the same nudge twice on the same day, even though a run
        can be repeated: the slots already sent are recorded per listing in
        .reminder-state.json (carried between runs by the workflow's cache)

   The clock at run time picks which nudge goes out, not the schedule.
   GitHub starts scheduled runs late — often by many minutes — so the script
   asks "which of the three times has already passed and not been sent?"
   instead of assuming the run is on time.

   With no BREVO_API_KEY (or DRY_RUN=1) it sends nothing and prints who it
   would have emailed — which is how it is safe to run before setup.

   --test-to=you@example.com sends one real message now (subject marked
   [Test]) through the same call, ignoring who is due, so the key and sender
   can be proved without waiting for a day where a status is missing.
-------------------------------------------------------------------*/
import { readFileSync, writeFileSync } from 'node:fs';

const TZ = 'Africa/Nairobi';
const APP_URL = process.env.APP_URL || 'https://mwanzia-faith.github.io/Reload_FB/';
const SENDER_EMAIL = (process.env.SENDER_EMAIL || 'frontbelttechnologiesltd@gmail.com').trim();
const SENDER_NAME = (process.env.SENDER_NAME || 'Front Belt').trim();
const KEY = (process.env.BREVO_API_KEY || '').trim();
const DRY = !KEY || process.env.DRY_RUN === '1' || process.argv.includes('--dry-run');
const STATE_PATH = process.env.REMINDER_STATE || '.reminder-state.json';

/* ---------- firebase config (public by design, so no secret needed) ---------- */
function firebaseConfig() {
  const src = readFileSync(new URL('../assets/firebase-config.js', import.meta.url), 'utf8');
  const pick = (name) => {
    const m = src.match(new RegExp(name + "\\s*:\\s*[\"']([^\"']+)[\"']"));
    return m ? m[1] : '';
  };
  return { apiKey: pick('apiKey'), projectId: pick('projectId') };
}

/* ---------- reading Firestore's REST shape ---------- */
function value(f) {
  if (!f) return null;
  if ('stringValue' in f) return f.stringValue;
  if ('booleanValue' in f) return f.booleanValue;
  if ('integerValue' in f) return Number(f.integerValue);
  if ('doubleValue' in f) return Number(f.doubleValue);
  if ('timestampValue' in f) return f.timestampValue;
  if ('arrayValue' in f) return (f.arrayValue.values || []).map(value);
  if ('nullValue' in f) return null;
  return null;
}
function fieldsOf(doc) {
  const out = {};
  const f = (doc.fields || {});
  for (const k of Object.keys(f)) out[k] = value(f[k]);
  return out;
}

async function publishedListings(cfg) {
  const url = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents:runQuery?key=${cfg.apiKey}`;
  const body = {
    structuredQuery: {
      from: [{ collectionId: 'clinics' }],
      where: { fieldFilter: { field: { fieldPath: 'published' }, op: 'EQUAL', value: { booleanValue: true } } }
    }
  };
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Firestore answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const rows = await res.json();
  return rows.filter((r) => r.document).map((r) => Object.assign({ id: r.document.name.split('/').pop() }, fieldsOf(r.document)));
}

/* ---------- dates, in the timezone the partners live in ---------- */
const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' });
const minuteFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const DAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const dayKey = (d) => dateFmt.format(d);                 // 2026-11-24
const weekday = (d) => DAY[dayFmt.format(d)];            // 0..6
const minuteOf = (d) => { const p = minuteFmt.format(d).split(':').map(Number); return p[0] * 60 + p[1]; };

function workDays(c) {
  const d = Array.isArray(c.openDays) ? c.openDays.map(Number).filter((n) => n >= 0 && n <= 6) : [];
  return d.length ? d : [0, 1, 2, 3, 4, 5, 6];
}

/* a listing is due at all when it is open today and today has no status yet */
function isDue(c, now) {
  if (String(c.category || '') !== 'health') return false;
  if (c.reviewState && c.reviewState !== 'approved') return false;
  if (c.remindOn === false) return false;
  if (!c.remindEmail) return false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.remindEmail))) return false;
  if (!workDays(c).includes(weekday(now))) return false;
  if (!c.lastStatusAt) return true;
  return dayKey(new Date(c.lastStatusAt)) !== dayKey(now);
}

/* ---------- the partner's own times ----------
   8:00–18:00 stands in for a listing saved before these times existed, so
   it keeps being reminded and only starts choosing its hours afterwards. */
const NOON = 12 * 60;
function isHM(t) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || '')); }
function mins(t) { const p = String(t).split(':'); return Number(p[0]) * 60 + Number(p[1]); }
function remindTimes(c) {
  return {
    open: isHM(c.remindOpen) ? c.remindOpen : '08:00',
    close: isHM(c.remindClose) ? c.remindClose : '18:00'
  };
}
/* The three moments, in the order they fall. Noon only counts while the
   partner is open then: a business opening at 14:00 is not asked at noon
   about a day that has not started. */
function slotsFor(c) {
  const t = remindTimes(c);
  const open = mins(t.open), close = mins(t.close);
  const out = [{ key: 'open', at: open, time: t.open }];
  if (open < NOON && close > NOON) out.push({ key: 'noon', at: NOON, time: '12:00' });
  if (close > open) out.push({ key: 'close', at: close, time: t.close });
  return out.sort((a, b) => a.at - b.at);
}

/* which nudge is this run? The latest one whose time has already passed,
   and nothing outside 05:00–23:00 — a run that only starts at midnight is
   not worth sending. */
function dueSlot(c, now) {
  const m = minuteOf(now);
  if (m < 5 * 60 || m > 22 * 60 + 59) return null;
  let pick = null;
  for (const s of slotsFor(c)) if (m >= s.at) pick = s;
  return pick;
}

/* ---------- the once-a-day guard, per listing ----------
   Several scheduled runs offer each nudge, and GitHub can be late, so the
   same nudge must not reach a partner twice. */
function readState() {
  try {
    const raw = JSON.parse(readFileSync(STATE_PATH, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}
function sentToday(state, day, id, slot) {
  const d = state[day];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  const slots = d[id];
  return Array.isArray(slots) && slots.includes(slot);
}
function recordSend(state, day, id, slot) {
  const cutoff = Date.now() - 4 * 86400000;
  const next = {};
  for (const d of Object.keys(state)) {
    const t = Date.parse(d + 'T00:00:00Z');
    if (!Number.isNaN(t) && t >= cutoff && state[d] && typeof state[d] === 'object' && !Array.isArray(state[d])) next[d] = state[d];
  }
  const today = next[day] || {};
  const slots = Array.isArray(today[id]) ? today[id].slice() : [];
  if (!slots.includes(slot)) slots.push(slot);
  today[id] = slots;
  next[day] = today;
  try {
    writeFileSync(STATE_PATH, JSON.stringify(next));
  } catch (err) {
    console.error(`could not write ${STATE_PATH} (${err.message}) — a later run today may repeat this nudge`);
  }
}

/* ---------- the email ---------- */
function clockText(t) {
  const p = String(t).split(':');
  const h = Number(p[0]);
  return (h % 12 || 12) + ':' + p[1] + ' ' + (h < 12 ? 'am' : 'pm');
}

function emailFor(c, slot) {
  const t = remindTimes(c);
  const name = c.name || 'your business';
  const link = APP_URL.replace(/\/$/, '') + '/#/partner';
  const subject = slot.key === 'open'
    ? `Has ${name} opened today?`
    : slot.key === 'noon'
      ? `Still no status for ${name} today`
      : `No status for ${name} today — did it open?`;
  const greeting = slot.key === 'open' ? 'Hello,' : 'Hello again,';
  /* the name is escaped separately, so a business called "Kariuki & Sons"
     cannot break the HTML of its own reminder */
  const opening = slot.key === 'open'
    ? ` — you told us you open at ${clockText(t.open)}, and today's status is still missing. It shows "not updated today" to everyone searching near it. It takes under a minute to fix:`
    : slot.key === 'noon'
      ? ` — it is past noon and today's status is still missing, so it still shows "not updated today" to everyone searching near it. It takes under a minute to fix:`
      : ` — this is the time you told us you close, and today's status was never updated. It still shows "not updated today" to everyone searching near it. It takes under a minute to fix:`;
  const closedNote = slot.key === 'close'
    ? 'If you did open today, tap "Open now" (it stays for the whole day) or "Closed today" — either one is one tap, and tomorrow starts from a clean status.'
    : 'If you are not opening today and it is normally a working day, tap "Closed today" — it is one tap and customers stop wondering.';
  const later = slot.key === 'open'
    ? `We will write again at noon and at ${clockText(t.close)} only if today's status is still missing then.`
    : slot.key === 'noon'
      ? `We will write once more at ${clockText(t.close)} only if today's status is still missing then.`
      : '';
  const text = [
    greeting,
    '',
    name + opening,
    '',
    `1. Open your console: ${link}`,
    '2. Tap "Open now" or "Closed today"',
    '',
    closedNote,
    ...(later ? ['', later] : []),
    '',
    'Days you tick as closed in your console are never counted as missed, and this reminder is not sent on them.',
    '',
    '— Front Belt',
    'You are getting this because your listing asked for an email reminder. Turn it off in your console under Daily reminder.'
  ].join('\n');
  const html = `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;line-height:1.55;color:#1b2733;max-width:520px">
  <p>${greeting}</p>
  <p><strong>${escapeHtml(name)}</strong>${escapeHtml(opening)}</p>
  <p style="margin:22px 0"><a href="${link}" style="background:#12305A;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">Open my console</a></p>
  <p>${closedNote}</p>
  ${later ? `<p style="color:#5b6b7a;font-size:14px">${escapeHtml(later)}</p>` : ''}
  <p style="color:#5b6b7a;font-size:14px">Days you tick as closed in your console are never counted as missed, and this reminder is not sent on them.</p>
  <p style="color:#5b6b7a;font-size:14px">&mdash; Front Belt<br>You get this because your listing asked for an email reminder. Turn it off in your console under <em>Daily reminder</em>.</p>
</div>`;
  return { subject, text, html };
}

/* GitHub Actions logs on a public repo are public, so an address is never
   printed in full. */
function maskAddr(e) {
  const parts = String(e || '').split('@');
  return (parts[0] || '').slice(0, 2) + '***@' + (parts[1] || '');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

async function send(c, mail) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'api-key': KEY },
    body: JSON.stringify({
      sender: { name: SENDER_NAME, email: SENDER_EMAIL },
      to: [{ email: String(c.remindEmail).trim(), name: c.name || '' }],
      subject: mail.subject,
      htmlContent: mail.html,
      textContent: mail.text
    })
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json().catch(() => ({}));
}

/* ---------- self-test: the rules that decide who gets an email ---------- */
if (process.argv.includes('--self-test')) {
  const today = new Date();
  const stale = new Date(Date.now() - 2 * 86400000).toISOString();
  const base = { category: 'health', reviewState: 'approved', remindEmail: 'owner@example.co.ke', lastStatusAt: stale };
  const openToday = { openDays: [weekday(today)] };
  const cases = [
    ['two days quiet, open today', Object.assign({}, base, openToday), true],
    ['status already saved today', Object.assign({}, base, openToday, { lastStatusAt: today.toISOString() }), false],
    ['closed today', Object.assign({}, base, { openDays: [(weekday(today) + 1) % 7] }), false],
    ['no working days given (opens every day)', Object.assign({}, base), true],
    ['email reminders switched off', Object.assign({}, base, openToday, { remindOn: false }), false],
    ['no email address', Object.assign({}, base, openToday, { remindEmail: '' }), false],
    ['not a Health listing', Object.assign({}, base, openToday, { category: 'food' }), false],
    ['still waiting for review', Object.assign({}, base, openToday, { reviewState: 'pending' }), false]
  ];
  let bad = 0;
  for (const [label, listing, expected] of cases) {
    const got = isDue(listing, today);
    if (got !== expected) bad++;
    console.log(`${got === expected ? 'ok  ' : 'FAIL'} ${label}: ${got ? 'emailed' : 'skipped'}`);
  }
  /* the clock decides which nudge a run is, so the times matter */
  const at = (h, m) => new Date(Date.UTC(2026, 10, 28, h - 3, m || 0, 0));
  const hours = { remindOpen: '08:00', remindClose: '18:00' };
  const slots = [
    ['06:30 EAT — before opening', at(6, 30), null],
    ['08:00 EAT — opening time', at(8, 0), 'open'],
    ['11:59 EAT — still the opening nudge', at(11, 59), 'open'],
    ['12:00 EAT — noon', at(12, 0), 'noon'],
    ['17:59 EAT — the noon nudge', at(17, 59), 'noon'],
    ['18:00 EAT — closing time', at(18, 0), 'close'],
    ['22:30 EAT — still the closing nudge', at(22, 30), 'close'],
    ['23:15 EAT — too late to send', at(23, 15), null]
  ];
  for (const [label, when, expected] of slots) {
    const got = dueSlot(hours, when);
    const key = got ? got.key : null;
    if (key !== expected) bad++;
    console.log(`${key === expected ? 'ok  ' : 'FAIL'} ${label}: ${key || 'skipped'}`);
  }
  /* a business that opens at 14:00 is not asked at noon */
  const late = { remindOpen: '14:00', remindClose: '20:00' };
  const lateCases = [
    ['late opener · 12:00 — not open yet, no noon nudge', at(12, 0), null],
    ['late opener · 14:00 — opening time', at(14, 0), 'open'],
    ['late opener · 16:00 — the opening nudge is the latest', at(16, 0), 'open'],
    ['late opener · 20:00 — closing time', at(20, 0), 'close']
  ];
  for (const [label, when, expected] of lateCases) {
    const got = dueSlot(late, when);
    const key = got ? got.key : null;
    if (key !== expected) bad++;
    console.log(`${key === expected ? 'ok  ' : 'FAIL'} ${label}: ${key || 'skipped'}`);
  }
  const guard = { '2026-11-28': { c1: ['noon'] } };
  const guardCases = [
    ['the noon nudge already went to this listing', sentToday(guard, '2026-11-28', 'c1', 'noon'), true],
    ['the closing nudge is still allowed', sentToday(guard, '2026-11-28', 'c1', 'close'), false],
    ['another listing is unaffected', sentToday(guard, '2026-11-28', 'c2', 'noon'), false],
    ['a new day starts clean', sentToday(guard, '2026-11-29', 'c1', 'noon'), false]
  ];
  for (const [label, got, expected] of guardCases) {
    if (got !== expected) bad++;
    console.log(`${got === expected ? 'ok  ' : 'FAIL'} ${label}: ${got ? 'already sent' : 'allowed'}`);
  }
  console.log(bad ? `${bad} case(s) wrong` : 'All cases behave as intended.');
  process.exit(bad ? 1 : 0);
}

/* ---------- run ---------- */
const cfg = firebaseConfig();
if (!cfg.apiKey || !cfg.projectId) {
  console.error('No Firebase config found in assets/firebase-config.js — nothing to read.');
  process.exit(1);
}

const now = new Date();
const today = dayKey(now);
console.log(`Front Belt reminders · ${today} (${DAY_LONG[weekday(now)]}) · ${TZ} · ${minuteFmt.format(now)}`);
/* the From line in the log, so every run shows the name and address a partner
   will actually see — and a SENDER_EMAIL secret set to something else is
   visible here instead of being discovered in an inbox */
console.log(`from: ${SENDER_NAME} <${SENDER_EMAIL}>`);

const state = readState();

let listings;
try {
  listings = await publishedListings(cfg);
} catch (err) {
  console.error('Could not read the listings:', err.message);
  process.exit(1);
}

/* --test-to (or TEST_TO in the workflow): one real message now, through the
   same Brevo call the scheduled run uses. It ignores who is due, so the key,
   the sender and the inbox can be proved today instead of waiting for a day
   where the status is missing. */
const testArg = process.argv.find((a) => a.startsWith('--test-to='))
  || (String(process.env.TEST_TO || '').trim() ? '--test-to=' + String(process.env.TEST_TO).trim() : '');
if (testArg) {
  const to = testArg.slice('--test-to='.length).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    console.error('--test-to needs an email address, e.g. --test-to=you@example.com');
    process.exit(1);
  }
  if (!KEY) {
    console.error('No BREVO_API_KEY set here — cannot send the test. Run it from the workflow, where the secret is.');
    process.exit(1);
  }
  const sample = listings.find((c) => String(c.category || '') === 'health') || { name: 'your business' };
  const slot = dueSlot(sample, now) || slotsFor(sample)[0];
  const mail = emailFor(Object.assign({}, sample, { remindEmail: to }), slot);
  mail.subject = `[Test] ${slot.key} reminder — ` + mail.subject;
  try {
    await send({ remindEmail: to, name: sample.name || '' }, mail);
    console.log(`test (${slot.key} copy) sent → ${maskAddr(to)} — check that inbox, including spam.`);
  } catch (err) {
    console.error(`test failed → ${maskAddr(to)}: ${err.message}`);
    process.exit(1);
  }
  process.exit(0);
}

const due = listings
  .filter((c) => isDue(c, now))
  .map((c) => ({ listing: c, slot: dueSlot(c, now) }))
  .filter((x) => x.slot && !sentToday(state, today, x.listing.id, x.slot.key));
console.log(`${listings.length} published listing(s) read, ${due.length} due a reminder now.`);

/* --explain: say why each listing was skipped, which is the question you will
   actually have the first morning nothing arrives */
if (process.argv.includes('--explain')) {
  for (const c of listings) {
    const why = [];
    if (String(c.category || '') !== 'health') why.push('not Health');
    if (c.reviewState && c.reviewState !== 'approved') why.push('not approved (' + c.reviewState + ')');
    if (c.remindOn === false) why.push('email reminders off');
    if (!c.remindEmail) why.push('no reminder email saved');
    if (!workDays(c).includes(weekday(now))) why.push('closed today');
    if (c.lastStatusAt && dayKey(new Date(c.lastStatusAt)) === today) why.push('status already saved today');
    if (!why.length) {
      const s = dueSlot(c, now);
      why.push(s
        ? (sentToday(state, today, c.id, s.key) ? `${s.key} nudge already sent today` : `DUE now (${s.key})`)
        : 'no nudge time has passed yet');
    }
    console.log(`  ${c.name}: ${why.join(', ')}`);
  }
}

if (!due.length) process.exit(0);

if (DRY) {
  console.log(KEY ? 'Dry run requested — nothing sent.' : 'No BREVO_API_KEY set — nothing sent. This is the list it would have emailed:');
  due.forEach(({ listing, slot }) => console.log(`  • ${listing.name} <${maskAddr(listing.remindEmail)}> — ${slot.key} nudge (opening ${remindTimes(listing).open}, closing ${remindTimes(listing).close})`));
  process.exit(0);
}

let failed = 0;
for (const { listing, slot } of due) {
  try {
    await send(listing, emailFor(listing, slot));
    recordSend(state, today, listing.id, slot.key);
    console.log(`sent (${slot.key}) → ${listing.name} <${maskAddr(listing.remindEmail)}>`);
  } catch (err) {
    failed++;
    console.error(`failed (${slot.key}) → ${listing.name} <${maskAddr(listing.remindEmail)}>: ${err.message}`);
  }
}
/* only a nudge that actually reached someone is written down, so a failed
   send is retried by the next scheduled run today */
console.log(`Done. ${due.length - failed} sent, ${failed} failed.`);
process.exit(failed ? 1 : 0);
