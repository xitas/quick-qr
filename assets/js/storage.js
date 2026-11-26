/* ============================================================
   Quick QR — storage.js
   Safe localStorage wrapper and history read/write.
   The keys must not change, or people lose their saved theme and history.
   Depends on: QrTypes
   Exposes: Store
   ============================================================ */
var Store = (() => {
  'use strict';

  const KEYS = {
    theme: 'quickqr-theme',
    history: 'quickqr-history',
  };
  const HISTORY_LIMIT = 10;

  // localStorage can throw (private mode, blocked site data) — never let that break the app.
  const get = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const set = (key, value) => { try { localStorage.setItem(key, value); return true; } catch { return false; } };
  const remove = (key) => { try { localStorage.removeItem(key); } catch { /* ignore */ } };

  // Saved data is untrusted: keep only entries of a known type with a PNG thumbnail.
  function loadHistory() {
    try {
      const list = JSON.parse(get(KEYS.history) || '[]');
      return Array.isArray(list)
        ? list.filter((e) => e && QrTypes.TYPES[e.type] && typeof e.thumb === 'string' && e.thumb.startsWith('data:image/png'))
        : [];
    } catch {
      return [];
    }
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

  const clearHistory = () => remove(KEYS.history);

  return { KEYS, HISTORY_LIMIT, get, set, remove, loadHistory, addToHistory, clearHistory };
})();
