/* ============================================================
   Quick QR — pwa.js
   The app as an installed, offline app: the decisions, without the page.
   - canUseServiceWorker: only over https or on this computer (localhost).
     Opened from disk (file://) there is none, quietly.
   - forReload / fromReload: Create mode's code, kept in sessionStorage
     across the reload into a new version. Never a WiFi password: it is
     removed before anything is stored, and the page asks for it again. What
     comes back is checked like any stored data (Library.check).
   Pure: no document, no window. Uses Library (global).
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

  // sessionStorage key for the code kept across the reload into a new version.
  const RELOAD_KEY = 'quickqr-reload-code';

  const hasPassword = (code) => !!(code && code.type === 'wifi' && code.fields &&
    code.fields.security !== 'nopass' && typeof code.fields.password === 'string' && code.fields.password);

  /**
   * Only what makes the code: no id, name or dates (it isn't a saved code).
   * passwordOmitted lets a WiFi code without its password pass the checks.
   */
  const essentials = ({ type, fields, fg, bg, size, ecl, style, logo, passwordOmitted }) =>
    ({ type, fields, fg, bg, size, ecl, style, logo, ...(passwordOmitted ? { passwordOmitted: true } : {}) });

  /**
   * The code to keep across the reload, as text, or null when there is
   * nothing to keep. A WiFi password is always left out; `passwordRemoved`
   * tells the page to ask for it again.
   */
  function forReload(code) {
    if (!code || typeof code !== 'object') return null;
    const record = Library.check({ ...code, name: '' }, { rememberWifiPasswords: false });
    if (!record) return null;
    return JSON.stringify({ v: 1, passwordRemoved: hasPassword(code), code: essentials(record) });
  }

  /** The kept code, checked again: { code, passwordRemoved }, or null. Never throws. */
  function fromReload(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return null;
    }
    if (!data || typeof data !== 'object' || data.v !== 1 || !data.code || typeof data.code !== 'object') return null;
    // A password that somehow got into the stored copy is dropped here too.
    const record = Library.check({ ...data.code, name: '' }, { rememberWifiPasswords: false });
    if (!record) return null;
    const passwordRemoved = record.type === 'wifi' && record.fields.security !== 'nopass' &&
      (data.passwordRemoved === true || hasPassword(data.code));
    return { code: essentials(record), passwordRemoved };
  }

  return { canUseServiceWorker, RELOAD_KEY, forReload, fromReload };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Pwa;
