/* ============================================================
   Quick QR — theme.js
   System / Light / Dark theme switch. System is the default and follows the
   device setting live. The choice is saved under quickqr-theme as "light" or
   "dark"; System removes the key, so choices saved by older versions still work.
   The inline script in index.html's <head> applies the theme before first
   paint; this file keeps it up to date afterwards.
   Depends on: Store
   Exposes: Theme
   ============================================================ */
var Theme = (() => {
  'use strict';

  const CHOICES = ['system', 'light', 'dark'];
  let darkQuery = null;
  let radios = [];

  function savedChoice() {
    const t = Store.get(Store.KEYS.theme);
    return t === 'light' || t === 'dark' ? t : 'system';
  }

  const resolve = (choice) =>
    (choice === 'system' ? (darkQuery && darkQuery.matches ? 'dark' : 'light') : choice);

  // Set the active theme on <html>, and keep color-scheme and theme-color in step.
  function apply(choice) {
    const theme = resolve(choice);
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.themeChoice = choice;
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.content = theme;
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor && themeColor.dataset[theme]) themeColor.content = themeColor.dataset[theme];
    radios.forEach((r) => { r.checked = r.value === choice; });
  }

  function choose(choice) {
    if (!CHOICES.includes(choice)) return;
    if (choice === 'system') Store.remove(Store.KEYS.theme);
    else Store.set(Store.KEYS.theme, choice);
    apply(choice);
  }

  // Wire up the radio buttons (name="theme") inside `group`.
  function init(group) {
    radios = Array.from(group.querySelectorAll('input[name="theme"]'));
    darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    radios.forEach((r) => r.addEventListener('change', () => { if (r.checked) choose(r.value); }));
    darkQuery.addEventListener('change', () => { if (savedChoice() === 'system') apply('system'); });
    apply(savedChoice());
  }

  return { init, choose, savedChoice, resolve };
})();
