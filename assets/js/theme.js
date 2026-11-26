/* ============================================================
   Quick QR — theme.js
   Light / dark theme switching (remembers the user's choice).
   The saved theme is first applied by the inline script in index.html's
   <head>, so there's no flash of the wrong theme before this file runs.
   Depends on: Store
   Exposes: Theme
   ============================================================ */
var Theme = (() => {
  'use strict';

  let button = null;
  let darkQuery = null;

  const effectiveTheme = () =>
    document.documentElement.dataset.theme || (darkQuery.matches ? 'dark' : 'light');

  function updateButton() {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    button.setAttribute('aria-label', `Switch to ${next} mode`);
    button.title = `Switch to ${next} mode`;
  }

  function toggle() {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    Store.set(Store.KEYS.theme, next);
    updateButton();
  }

  // Wire up the toggle button and keep its label in sync with the system theme.
  function init(toggleButton) {
    button = toggleButton;
    darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    button.addEventListener('click', toggle);
    darkQuery.addEventListener('change', updateButton);
    updateButton();
  }

  return { init, effectiveTheme };
})();
