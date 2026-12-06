/* ============================================================
   Quick QR — pwa-view.js
   Offline use: registers the service worker (sw.js) over https or on
   localhost. Opened from disk (file://) it does nothing, quietly, and the
   page works as before, just without offline use.
   Depends on: Pwa
   Exposes: PwaView
   ============================================================ */
var PwaView = (() => {
  'use strict';

  // Reading navigator.serviceWorker can throw where storage is blocked (Firefox), so only `in` here.
  const supported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

  function registerWorker() {
    if (!Pwa.canUseServiceWorker(location, supported())) return null;
    let sw;
    try {
      sw = navigator.serviceWorker;
    } catch {
      return null;
    }
    // Relative, so on GitHub Pages it is /quick-qr/sw.js with the scope /quick-qr/.
    return sw.register('sw.js', { scope: './' }).catch(() => null);
  }

  function init() {
    registerWorker();
  }

  return { init };
})();
