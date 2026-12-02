/* ------------------------------------------------------------------
   Front Belt — the installed app follows the live site

   The app carries its own copy of the site, so it opens instantly and
   keeps working without a connection. The cost used to be that a change
   to the website reached an installed app only when a new build shipped.

   This file removes that cost. On launch — and again whenever the app
   comes back to the foreground — it asks the website which version it is
   serving. If that differs from the copy inside the app, the app reloads
   itself from the website. So every change to the site is on the phone
   the next time the app is opened, with no new build.

   With no connection, or with the site unreachable, nothing happens: the
   copy inside the app carries on as before.

   This file only ships inside the app (mobile/scripts/copy-web.mjs
   copies it into the build). The website is untouched.
-------------------------------------------------------------------*/
(function () {
  if (!window.Capacitor || typeof window.Capacitor.isNativePlatform !== 'function') return;
  if (!window.Capacitor.isNativePlatform()) return;

  var LIVE = 'https://mwanzia-faith.github.io/Reload_FB/';
  var LIVE_ORIGIN = 'https://mwanzia-faith.github.io';

  /* Already on the website — nothing to follow. This is also what stops
     the reload from repeating after it has happened once. */
  if (location.origin === LIVE_ORIGIN) return;

  var checking = false;
  var leaving = false;

  function stamp() {
    return '?t=' + Date.now();
  }

  function getVersion(url) {
    return fetch(url, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (json) {
      return json && json.app ? String(json.app) : '';
    });
  }

  function check() {
    if (checking || leaving) return;
    if (navigator.onLine === false) return;
    checking = true;

    Promise.all([
      getVersion(LIVE + 'assets/version.json' + stamp()),
      getVersion('assets/version.json' + stamp())
    ]).then(function (versions) {
      var live = versions[0];
      var bundled = versions[1];
      if (!live || live === bundled) return;
      leaving = true;
      location.replace(LIVE + '?v=' + encodeURIComponent(live) + (location.hash || ''));
    }).catch(function () {
      /* offline, or the site cannot be reached: keep the copy in the app */
    }).then(function () {
      checking = false;
    });
  }

  check();

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') check();
  });
  window.addEventListener('online', check);
})();
