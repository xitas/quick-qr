/* ============================================================
   Quick QR — pwa.js
   The app as an installed, offline app: the decisions, without the page.
   - canUseServiceWorker: only over https or on this computer (localhost).
     Opened from disk (file://) there is none, quietly.
   - forReload / fromReload: Create mode's code, kept in sessionStorage
     across the reload into a new version. Never a WiFi password: it is
     removed before anything is stored, and the page asks for it again. What
     comes back is checked like any stored data (Library.check).
   - launchAction: the manifest's shortcuts (?action=scan opens Read mode
     with the camera, ?action=wifi a new WiFi code).
   - fileKind: where a file opened with the installed app goes: an image to
     Read mode, a .csv file to Batch, a library .json file to Import.
   - isIOS: iPhone and iPad, where installing is Share, Add to Home Screen.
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

  /* ------------------------------------------------------------
   * Shortcuts and opened files.
   * ------------------------------------------------------------ */
  const ACTIONS = {
    scan: { mode: 'read', camera: true },
    wifi: { mode: 'create', type: 'wifi' },
  };

  /** The shortcut in an address or its query (?action=…), or null. */
  function launchAction(address) {
    if (typeof address !== 'string') return null;
    // The query only: a share link's hash can hold anything.
    const hash = address.indexOf('#');
    const before = hash < 0 ? address : address.slice(0, hash);
    const q = before.indexOf('?');
    if (q < 0) return null;
    const params = new URLSearchParams(before.slice(q + 1));
    const action = params.get('action');
    return Object.prototype.hasOwnProperty.call(ACTIONS, action) ? { action, ...ACTIONS[action] } : null;
  }

  const IMAGE_TYPES = /^image\/(png|jpeg|webp|gif|bmp)$/i;
  const IMAGE_NAMES = /\.(png|jpe?g|webp|gif|bmp)$/i;

  /** Where an opened file goes: 'image' (Read), 'csv' (Batch), 'library' (Import), or null. */
  function fileKind(file) {
    if (!file || typeof file.name !== 'string') return null;
    const type = typeof file.type === 'string' ? file.type : '';
    if (IMAGE_TYPES.test(type) || (!type && IMAGE_NAMES.test(file.name))) return 'image';
    if (/\.csv$/i.test(file.name) || /^text\/csv$/i.test(type)) return 'csv';
    if (/\.json$/i.test(file.name) || /^application\/json$/i.test(type)) return 'library';
    if (IMAGE_NAMES.test(file.name)) return 'image';
    return null;
  }

  /** iPhone and iPad (an iPad says it is a Mac, but has a touch screen). */
  function isIOS(userAgent, platform, maxTouchPoints) {
    return /iPad|iPhone|iPod/.test(userAgent || '') || (platform === 'MacIntel' && maxTouchPoints > 1);
  }

  return { canUseServiceWorker, RELOAD_KEY, forReload, fromReload, launchAction, fileKind, isIOS };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Pwa;
