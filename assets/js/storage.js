/* ============================================================
   Quick QR — storage.js
   Safe localStorage wrapper and history read/write.
   The keys must not change, or people lose their saved theme and history.
   Saved data is untrusted: anything that doesn't look exactly right is skipped.
   Depends on: QrTypes
   Exposes: Store
   ============================================================ */
var Store = (() => {
  'use strict';

  const KEYS = {
    theme: 'quickqr-theme',
    history: 'quickqr-history',
    rememberWifi: 'quickqr-remember-wifi-passwords',
    mode: 'quickqr-mode',          // "create", "read" or "batch"
    shareNote: 'quickqr-share-note-seen', // "1" once the share privacy note has been shown
  };
  const HISTORY_LIMIT = 10;

  // localStorage can throw (private mode, blocked site data) — never let that break the app.
  const get = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const set = (key, value) => { try { localStorage.setItem(key, value); return true; } catch { return false; } };
  const remove = (key) => { try { localStorage.removeItem(key); } catch { /* ignore */ } };

  // WiFi passwords are kept out of history unless the user turns this on.
  const rememberWifiPasswords = () => get(KEYS.rememberWifi) === '1';
  const setRememberWifiPasswords = (on) => (on ? set(KEYS.rememberWifi, '1') : remove(KEYS.rememberWifi));

  const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

  // An own-property check, so names like "constructor" or "toString" aren't types.
  const isKnownType = (t) => typeof t === 'string' && Object.prototype.hasOwnProperty.call(QrTypes.TYPES, t);

  function isValidEntry(e) {
    return isPlainObject(e) &&
      isKnownType(e.type) &&
      typeof e.id === 'string' &&
      typeof e.key === 'string' &&
      typeof e.summary === 'string' &&
      isPlainObject(e.fields) &&
      isColor(e.fg) && isColor(e.bg) &&
      Number.isFinite(e.size) &&
      ['L', 'M', 'Q', 'H'].includes(e.ecl) &&
      typeof e.thumb === 'string' && e.thumb.startsWith('data:image/png') &&
      // Style settings that differ from the default (older entries have none).
      // Their values are checked again by Render.normalizeStyle before drawing.
      (e.style === undefined || isPlainObject(e.style));
  }

  function loadHistory() {
    try {
      const list = JSON.parse(get(KEYS.history) || '[]');
      return Array.isArray(list) ? list.filter(isValidEntry) : [];
    } catch {
      return [];
    }
  }

  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // Build a history entry. Unless rememberWifiPasswords is on, a WiFi password is
  // left out of the saved fields, the duplicate key and the thumbnail (which is
  // drawn from a payload without the password). `thumbFor(payload, code)` draws
  // it in the code's own colors, style and error correction level.
  // `code.style` holds only the style settings that differ from the default, so
  // a default-style entry looks exactly like one saved before styles existed,
  // and its duplicate key is the same.
  function makeEntry(code, { rememberWifiPasswords: remember = false, thumbFor, id = newId() }) {
    const { type, payload, summary, fg, bg, size, ecl } = code;
    const style = isPlainObject(code.style) && Object.keys(code.style).length ? { ...code.style } : null;
    const fields = { ...code.fields };
    let keyPayload = payload;
    let passwordOmitted = false;
    if (type === 'wifi' && !remember) {
      passwordOmitted = fields.security !== 'nopass' && !!fields.password;
      delete fields.password;
      keyPayload = QrTypes.wifiPayload(fields, { includePassword: false });
    }
    const entry = {
      id,
      key: JSON.stringify(style ? [type, keyPayload, fg, bg, size, ecl, style] : [type, keyPayload, fg, bg, size, ecl]),
      type, fields, fg, bg, size, ecl, summary,
      thumb: thumbFor(keyPayload, code),
    };
    if (style) entry.style = style;
    // A logo is never saved (it can be large or private); the entry says it had one.
    if (code.logoOmitted === true) {
      entry.logoOmitted = true;
      entry.key = JSON.stringify([...JSON.parse(entry.key), 'logo']);
    }
    if (passwordOmitted) entry.passwordOmitted = true;
    return entry;
  }

  // Drop exact duplicates and the in-progress draft, then put the new entry on top.
  // Returns the saved list.
  function addToHistory(entry, draftId) {
    const list = loadHistory().filter((e) => e.key !== entry.key && e.id !== draftId);
    list.unshift(entry);
    const trimmed = list.slice(0, HISTORY_LIMIT);
    set(KEYS.history, JSON.stringify(trimmed));
    return trimmed;
  }

  // Remove WiFi passwords already saved in history (by older versions, or while
  // the option was on). Returns how many entries changed. Entries whose
  // thumbnail can't be redrawn are dropped rather than kept with a password.
  function removeSavedWifiPasswords(thumbFor) {
    const list = loadHistory();
    let changed = 0;
    const cleaned = [];
    for (const e of list) {
      if (e.type !== 'wifi' || !e.fields.password) {
        cleaned.push(e);
        continue;
      }
      changed++;
      try {
        cleaned.push(makeEntry(
          { ...e, payload: QrTypes.wifiPayload(e.fields) },
          { rememberWifiPasswords: false, thumbFor, id: e.id },
        ));
      } catch { /* drop it */ }
    }
    if (changed) set(KEYS.history, JSON.stringify(cleaned));
    return changed;
  }

  const clearHistory = () => remove(KEYS.history);

  return {
    KEYS, HISTORY_LIMIT, get, set, remove,
    rememberWifiPasswords, setRememberWifiPasswords,
    isValidEntry, loadHistory, makeEntry, addToHistory, removeSavedWifiPasswords, clearHistory,
  };
})();
