/* ============================================================
   Quick QR — pwa.js
   The app as an installed, offline app: the decisions, without the page.
   - canUseServiceWorker: only over https or on this computer (localhost).
     Opened from disk (file://) there is none, quietly.
   Pure: no document, no window. Uses nothing.
   Exposes: Pwa
   ============================================================ */
var Pwa = (() => {
  'use strict';

  const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])$/;

  /** Whether to register the service worker, from the page's address and the browser's support. */
  function canUseServiceWorker(loc, supported) {
    if (!supported || !loc) return false;
    return loc.protocol === 'https:' || (loc.protocol === 'http:' && LOCAL_HOSTS.test(loc.hostname));
  }

  return { canUseServiceWorker };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Pwa;
