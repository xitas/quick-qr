/* ============================================================
   Quick QR — library-db.js
   Where saved codes are kept: IndexedDB (database "quickqr", store "codes").
   Records are checked and migrated (Library.check) every time they're read,
   since stored data is untrusted too. Where IndexedDB isn't available
   (blocked site data, some private windows), codes are kept in memory for
   this visit only, and `persistent` says so.
   Depends on: Library
   Exposes: LibraryDB
   ============================================================ */
var LibraryDB = (() => {
  'use strict';

  const DB_NAME = 'quickqr';
  const DB_VERSION = 1;
  const STORE = 'codes';

  let dbPromise = null;
  let memory = null;          // Map of id → record when IndexedDB can't be used
  let asked = false;          // navigator.storage.persist() is asked once

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      let request;
      try {
        if (typeof indexedDB === 'undefined') throw new Error('no IndexedDB');
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch {
        memory = new Map();
        resolve(null);
        return;
      }
      // Later database versions add their upgrade steps here.
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { memory = new Map(); resolve(null); };
      request.onblocked = () => { memory = new Map(); resolve(null); };
    });
    return dbPromise;
  }

  // Run one request in a transaction; resolves with its result.
  async function run(mode, make) {
    const db = await open();
    if (!db) return undefined;
    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(STORE, mode);
      } catch (err) {
        reject(err);
        return;
      }
      const req = make(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  // Every saved code, checked (and migrated); anything that fails the check is left out.
  async function all({ rememberWifiPasswords = false } = {}) {
    await open();
    const raw = memory ? [...memory.values()] : await run('readonly', (s) => s.getAll());
    return (raw || []).map((r) => Library.check(r, { rememberWifiPasswords })).filter(Boolean);
  }

  async function put(record) {
    await open();
    if (memory) { memory.set(record.id, record); return; }
    await run('readwrite', (s) => s.put(record));
  }

  async function putMany(records) {
    await open();
    if (memory) { records.forEach((r) => memory.set(r.id, r)); return; }
    await run('readwrite', (s) => { records.forEach((r) => s.put(r)); return null; });
  }

  async function remove(id) {
    await open();
    if (memory) { memory.delete(id); return; }
    await run('readwrite', (s) => s.delete(id));
  }

  // Ask the browser to keep the saved codes when it's short of space. Asked once,
  // when the first code is saved; the answer doesn't change anything here.
  async function askToPersist() {
    if (asked) return null;
    asked = true;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
    } catch { /* not allowed: fine */ }
    return null;
  }

  return {
    DB_NAME, STORE, open, all, put, putMany, remove, askToPersist,
    get persistent() { return !memory; },
  };
})();
