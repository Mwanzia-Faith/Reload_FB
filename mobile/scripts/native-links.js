/* ------------------------------------------------------------------
   Front Belt — handing a tap to the phone

   The site is built for a browser, where a link with target="_blank"
   opens a tab and a tel: link opens the dialler. Inside the app there
   are no tabs, so anything that is not a page of Front Belt itself is
   passed to the phone: the dialler, WhatsApp, the map app, the browser
   for a partner's website.

   This file only ships inside the app (mobile/scripts/copy-web.mjs
   copies it into the build). The website is untouched.
-------------------------------------------------------------------*/
(function () {
  if (!window.Capacitor || typeof window.Capacitor.isNativePlatform !== 'function') return;
  if (!window.Capacitor.isNativePlatform()) return;

  var HANDLED_BY_PHONE = /^(tel:|mailto:|sms:|geo:|whatsapp:|market:)/i;

  function openOutside(url) {
    var opened = false;
    try { opened = !!window.open(url, '_system'); } catch (err) { opened = false; }
    if (!opened) { try { window.location.href = url; } catch (err) {} }
  }

  document.addEventListener('click', function (event) {
    var node = event.target;
    while (node && node.nodeType !== 1) node = node.parentNode;
    while (node && node.tagName !== 'A') node = node.parentNode;
    if (!node) return;

    var href = node.getAttribute('href');
    if (!href) return;

    /* Routes inside Front Belt are hash links — leave them to the app. */
    if (href.charAt(0) === '#') return;
    if (href.indexOf('javascript:') === 0) return;

    var absolute;
    try { absolute = new URL(href, window.location.href); } catch (err) { return; }

    var isPhoneScheme = HANDLED_BY_PHONE.test(href);
    var isOurOwnPage = absolute.origin === window.location.origin && !isPhoneScheme;
    if (isOurOwnPage && !node.target) return;

    event.preventDefault();
    openOutside(absolute.href);
  }, true);
})();
