/* ============================================================
   Quick QR — pwa-view.js
   Offline use and updates.
   - Registers the service worker (sw.js) over https or on localhost. Opened
     from disk (file://) it does nothing, quietly, and the page works as
     before, just without offline use.
   - When a new version is ready, says so with Reload and Not now. Nothing
     reloads by itself. Before reloading, Create mode's code is kept in
     sessionStorage (never a WiFi password: Pwa.forReload) and comes back
     after the reload; if the WiFi password was removed, the page asks for it.
   - Install app, where the browser offers installing (hidden once
     installed); on iPhone and iPad it says how (Share, Add to Home Screen).
   - The installed app's shortcuts (?action=scan, ?action=wifi) and files
     opened with it (launchQueue): images go to Read mode, .csv files to
     Batch and library .json files to Import, through the same checks as an
     upload.
   Depends on: Pwa, Reader, BatchView, SavedView
   Exposes: PwaView
   ============================================================ */
var PwaView = (() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  let els = null;
  let hooks = {};
  let waitingWorker = null;
  let reloading = false;
  let lastFocus = null; // where the user was before reaching the update bar

  // Reading navigator.serviceWorker can throw where storage is blocked (Firefox), so only `in` here.
  const supported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

  const session = {
    get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { sessionStorage.setItem(key, value); return true; } catch { return false; } },
    remove(key) { try { sessionStorage.removeItem(key); } catch { /* blocked */ } },
  };

  function note(text, kind = 'info') {
    els.note.textContent = text;
    els.note.dataset.kind = kind;
  }

  /* ------------------------------------------------------------
   * Install app.
   * ------------------------------------------------------------ */
  let installPrompt = null;
  const IOS_TIP = 'Tap Share, then Add to Home Screen.';
  const overHttp = () => /^https?:$/.test(location.protocol);
  const isInstalled = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const isIOS = () => Pwa.isIOS(navigator.userAgent, navigator.platform, navigator.maxTouchPoints);

  function syncInstall() {
    const wasShown = !els.install.hidden;
    els.install.hidden = !overHttp() || isInstalled() || !(installPrompt || isIOS());
    // Focus doesn't vanish with the button.
    if (wasShown && els.install.hidden && document.activeElement === document.body) {
      const theme = document.querySelector('input[name="theme"]:checked');
      if (theme) theme.focus();
    }
  }

  async function installApp() {
    if (installPrompt) {
      const prompt = installPrompt;
      installPrompt = null; // each offer can be used once
      els.install.focus();
      try {
        prompt.prompt();
        await prompt.userChoice;
      } catch { /* closed */ }
      syncInstall();
      return;
    }
    if (isIOS()) note(IOS_TIP);
  }

  function initInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault(); // the page's own button instead of the browser's banner
      installPrompt = e;
      syncInstall();
    });
    window.addEventListener('appinstalled', () => {
      installPrompt = null;
      syncInstall();
      note('Quick QR is installed.', 'ok');
    });
    els.install.addEventListener('click', installApp);
    syncInstall();
  }

  /* ------------------------------------------------------------
   * Shortcuts, and files opened with the installed app.
   * ------------------------------------------------------------ */
  let startupHref = null; // the shortcut this page was opened with, already applied

  function applyAction(act) {
    if (!act) return;
    Reader.setMode(act.mode);
    if (act.type) hooks.newCode(act.type);
    if (act.camera) Reader.startCamera();
  }

  function startupAction() {
    const act = Pwa.launchAction(location.href);
    if (!act) return;
    startupHref = location.href;
    // Drop ?action= from the address, so reloading doesn't start the camera again.
    try {
      history.replaceState(history.state, '', location.pathname + location.hash);
    } catch { /* not allowed here */ }
    applyAction(act);
  }

  function openFile(file) {
    const kind = Pwa.fileKind(file);
    if (kind === 'image') {
      Reader.setMode('read');
      Reader.readImage(file);
    } else if (kind === 'csv') {
      Reader.setMode('batch');
      BatchView.readFile(file);
    } else if (kind === 'library') {
      Reader.setMode('create');
      SavedView.importFile(file);
    } else {
      note('Quick QR can’t open that file. Open an image of a QR code, a .csv file or a Quick QR library (.json).', 'error');
    }
  }

  function initLaunchQueue() {
    const queue = window.launchQueue;
    if (!queue || typeof queue.setConsumer !== 'function') return;
    queue.setConsumer(async (params) => {
      if (!params) return;
      if (params.files && params.files.length) {
        let file = null;
        try { file = await params.files[0].getFile(); } catch { /* unreadable */ }
        if (file) openFile(file);
        else note('That file couldn’t be opened.', 'error');
        return;
      }
      // A shortcut used while the app is open (launch_handler: focus-existing).
      // The launch that opened this page was handled already.
      if (params.targetURL && params.targetURL === startupHref) { startupHref = null; return; }
      startupHref = null;
      applyAction(Pwa.launchAction(params.targetURL));
    });
  }

  /* ------------------------------------------------------------
   * A new version is ready.
   * ------------------------------------------------------------ */
  function showUpdate(worker) {
    waitingWorker = worker;
    els.bar.hidden = false;
    // Set after showing, so screen readers announce it.
    els.text.textContent = 'A new version is available.';
  }

  function hideUpdate() {
    els.bar.hidden = true;
    els.text.textContent = '';
    if (lastFocus && lastFocus.isConnected) lastFocus.focus();
  }

  /** Keep Create mode's code for after the reload. A logo too big for sessionStorage is left out. */
  async function keepCode() {
    let code = null;
    try { code = await hooks.getCode(); } catch { /* nothing to keep */ }
    const text = Pwa.forReload(code);
    if (!text) { session.remove(Pwa.RELOAD_KEY); return; }
    if (!session.set(Pwa.RELOAD_KEY, text) && code && code.logo) {
      const smaller = Pwa.forReload({ ...code, logo: null });
      if (smaller) session.set(Pwa.RELOAD_KEY, smaller);
    }
  }

  async function reloadForUpdate() {
    els.reload.disabled = true;
    await keepCode();
    if (!waitingWorker) { location.reload(); return; }
    reloading = true;
    // The new version takes over; controllerchange then reloads the page.
    waitingWorker.postMessage({ type: 'skip-waiting' });
  }

  /** After the reload: the kept code comes back, checked again, and the key is removed. */
  function restoreCode() {
    const text = session.get(Pwa.RELOAD_KEY);
    if (text === null) return;
    session.remove(Pwa.RELOAD_KEY);
    const kept = Pwa.fromReload(text);
    if (kept) hooks.openCode(kept.code, { passwordRemoved: kept.passwordRemoved });
  }

  function registerWorker() {
    if (!Pwa.canUseServiceWorker(location, supported())) return;
    let sw;
    try {
      sw = navigator.serviceWorker;
    } catch {
      return;
    }
    // Relative, so on GitHub Pages it is /quick-qr/sw.js with the scope /quick-qr/.
    sw.register('sw.js', { scope: './' }).then((reg) => {
      // A new version waits; it's offered only when this page already runs on an older one.
      const offer = (w) => { if (w && sw.controller) showUpdate(w); };
      offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); });
      });
      // Look for a new version now and then, and when the page comes back into view.
      const check = () => reg.update().catch(() => {});
      setInterval(check, 60 * 60 * 1000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    }).catch(() => { /* no offline use; everything else works */ });
    sw.addEventListener('controllerchange', () => {
      if (reloading) location.reload();
    });
  }

  function init(options) {
    hooks = options;
    els = {
      bar: $('#updateBar'),
      text: $('#updateText'),
      reload: $('#updateReload'),
      later: $('#updateLater'),
      install: $('#installApp'),
      note: $('#installNote'),
    };
    document.addEventListener('focusin', (e) => { if (!els.bar.contains(e.target)) lastFocus = e.target; });
    els.reload.addEventListener('click', reloadForUpdate);
    els.later.addEventListener('click', hideUpdate);
    restoreCode();
    startupAction();
    initInstall();
    initLaunchQueue();
    registerWorker();
  }

  return { init };
})();
