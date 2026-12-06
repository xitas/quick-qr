/* ============================================================
   Quick QR — saved-view.js
   The Saved list: codes kept on purpose (unlike Recent, which is automatic).
   Save asks for a name in a dialog of our own (never the browser's prompt).
   The list has thumbnails, names and types, search, sort, and Open, Rename,
   Duplicate and Delete (with Undo). Names come from the user and from
   imported files: they only go on the page with textContent.
   Depends on: Library, LibraryDB, Render, QrTypes
   Exposes: SavedView
   ============================================================ */
var SavedView = (() => {
  'use strict';

  const THUMB = 112;          // drawn at this size, shown at 56 px
  const UNDO_MS = 10000;      // how long Undo stays offered after a delete
  const $ = (sel) => document.querySelector(sel);
  let els = null;
  let hooks = {};
  let records = [];
  let warnedStorage = false;
  const thumbs = new Map();   // record id + updated → data URL

  const el = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  // The note under the heading. `action` adds a button (Undo).
  let noteTimer;
  function note(text, kind = 'info', action = null) {
    clearTimeout(noteTimer);
    els.note.replaceChildren(document.createTextNode(text));
    els.note.dataset.kind = kind;
    if (action) {
      const btn = el('button', 'link-btn', action.label);
      btn.type = 'button';
      btn.addEventListener('click', action.run);
      els.note.append(' ', btn);
      noteTimer = setTimeout(() => { if (els.note.contains(btn)) note(''); }, UNDO_MS);
    }
  }

  function storageWarning() {
    if (warnedStorage || LibraryDB.persistent) return;
    warnedStorage = true;
    note('This browser won’t let the page store saved codes (site data is blocked), so they last only until you close the page.', 'warn');
  }

  /* ------------------------------------------------------------
   * The name dialog, for Save and Rename. Resolves with the name, or null.
   * ------------------------------------------------------------ */
  function askName({ title, button, value, help = '' }) {
    return new Promise((resolve) => {
      els.dialogTitle.textContent = title;
      els.dialogOk.textContent = button;
      els.dialogNote.textContent = help;
      els.nameInput.value = value;
      const done = () => {
        els.dialog.removeEventListener('close', done);
        const name = Library.cleanName(els.nameInput.value);
        resolve(els.dialog.returnValue === 'ok' && name ? name : null);
      };
      els.dialog.returnValue = '';
      els.dialog.addEventListener('close', done);
      els.dialog.showModal();
      els.nameInput.select();
    });
  }

  /* ------------------------------------------------------------
   * Thumbnails, drawn in each code's own style (and logo).
   * ------------------------------------------------------------ */
  const loadImage = (src) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

  async function thumbOf(record) {
    const key = `${record.id}:${record.updated}`;
    if (thumbs.has(key)) return thumbs.get(key);
    const fields = { ...record.fields };
    const built = QrTypes.TYPES[record.type].build(fields);
    // A WiFi code saved without its password is shown as the network alone.
    const payload = built.status === 'ok' ? built.payload : QrTypes.wifiPayload(fields, { includePassword: false });
    const style = { ...record.style, fg: record.fg, bg: record.bg };
    if (record.logo) style.logo = { ...record.logo, image: await loadImage(record.logo.href) };
    const canvas = document.createElement('canvas');
    try {
      Render.drawToCanvas(canvas, Render.createQr(payload, record.ecl), THUMB, style);
    } catch {
      return '';
    }
    const url = canvas.toDataURL('image/png');
    thumbs.set(key, url);
    return url;
  }

  /* ------------------------------------------------------------
   * The list.
   * ------------------------------------------------------------ */
  function render() {
    const list = Library.view(records, { query: els.search.value, sort: els.sort.value });
    const items = list.map((r) => {
      const li = el('li', 'saved-item');
      li.dataset.id = r.id;
      const img = el('img');
      img.alt = '';
      img.width = 56;
      img.height = 56;
      thumbOf(r).then((url) => { if (url) img.src = url; });
      const name = el('p', 'saved-name', r.name);
      const type = el('p', 'saved-type', QrTypes.TYPES[r.type].label + (r.logo ? ' · with logo' : '') + (r.passwordOmitted ? ' · password not saved' : ''));
      const actions = el('div', 'saved-actions');
      for (const [label, run] of [['Open', () => open(r)], ['Rename', () => rename(r)], ['Duplicate', () => duplicate(r)], ['Delete', () => remove(r)]]) {
        const btn = el('button', 'link-btn', label);
        btn.type = 'button';
        btn.setAttribute('aria-label', `${label} “${r.name}”`);
        btn.addEventListener('click', run);
        actions.append(btn);
      }
      li.append(img, name, type, actions);
      return li;
    });
    els.list.replaceChildren(...items);
    els.empty.hidden = records.length > 0;
    els.empty.textContent = 'Codes you save show up here. They stay in this browser.';
    if (records.length && !list.length) {
      els.empty.hidden = false;
      els.empty.textContent = 'No saved codes match your search.';
    }
  }

  async function refresh() {
    try {
      records = await LibraryDB.all({ rememberWifiPasswords: hooks.rememberWifi() });
    } catch {
      records = [];
    }
    storageWarning();
    render();
  }

  /* ------------------------------------------------------------
   * Actions.
   * ------------------------------------------------------------ */
  async function save() {
    const code = await hooks.getCode();
    if (!code) return;
    const name = await askName({ title: 'Save code', button: 'Save', value: Library.cleanName(code.summary) || QrTypes.TYPES[code.type].label,
      help: code.type === 'wifi' && code.fields.password && !hooks.rememberWifi()
        ? 'The WiFi password won’t be saved. Turn on “Remember WiFi passwords in history” to keep it.' : '' });
    if (!name) return;
    const record = Library.make(code, { name, rememberWifiPasswords: hooks.rememberWifi() });
    if (!record) { note('This code couldn’t be saved.', 'error'); return; }
    const first = records.length === 0;
    await LibraryDB.put(record);
    // Ask the browser to keep these codes even when it's short of space.
    if (first) LibraryDB.askToPersist();
    await refresh();
    note(`Saved “${record.name}”.`, 'ok');
  }

  function open(record) {
    hooks.openRecord(record);
    note(`Opened “${record.name}”.`, 'ok');
  }

  async function rename(record) {
    const name = await askName({ title: 'Rename code', button: 'Rename', value: record.name });
    if (!name || name === record.name) return;
    await LibraryDB.put({ ...record, name, updated: Date.now() });
    await refresh();
    note(`Renamed to “${name}”.`, 'ok');
  }

  async function duplicate(record) {
    const copy = Library.duplicate(record, { existingNames: records.map((r) => r.name) });
    await LibraryDB.put(copy);
    await refresh();
    note(`Made a copy: “${copy.name}”.`, 'ok');
  }

  async function remove(record) {
    await LibraryDB.remove(record.id);
    await refresh();
    note(`Deleted “${record.name}”.`, 'info', {
      label: 'Undo',
      run: async () => {
        await LibraryDB.put(record);
        await refresh();
        note(`Restored “${record.name}”.`, 'ok');
      },
    });
  }

  /* ------------------------------------------------------------
   * Export and import (.json). An imported file is untrusted: every record
   * is checked again (Library.parseImport) and SVG logos are cleaned again.
   * ------------------------------------------------------------ */
  const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

  function exportLibrary() {
    if (!records.length) { note('There are no saved codes to export yet.', 'info'); return; }
    const remember = hooks.rememberWifi();
    const json = Library.exportJson(records, { rememberWifiPasswords: remember });
    const d = new Date();
    const pad = (v) => String(v).padStart(2, '0');
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `quick-qr-library-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const count = `${records.length} code${records.length === 1 ? '' : 's'}`;
    const hasWifi = records.some((r) => r.type === 'wifi');
    note(remember && hasWifi
      ? `Exported ${count}. This file includes WiFi passwords: keep it private.`
      : `Exported ${count}.${hasWifi ? ' WiFi passwords aren’t included.' : ''}`, remember && hasWifi ? 'warn' : 'ok');
  }

  async function importLibrary(file) {
    if (file.size > MAX_IMPORT_BYTES) { note('That file is over 20 MB, too large for a library.', 'error'); return; }
    const parsed = Library.parseImport(await file.text(), { rememberWifiPasswords: hooks.rememberWifi() });
    if (parsed.error) { note(parsed.error, 'error'); return; }
    const { added, duplicates } = Library.merge(records, parsed.records);
    if (added.length) await LibraryDB.putMany(added);
    await refresh();
    const parts = [`Imported ${added.length} code${added.length === 1 ? '' : 's'}.`];
    if (parsed.skipped) parts.push(`Skipped ${parsed.skipped} that ${parsed.skipped === 1 ? 'wasn’t' : 'weren’t'} valid.`);
    if (duplicates) parts.push(`${duplicates} ${duplicates === 1 ? 'was' : 'were'} already saved.`);
    note(parts.join(' '), parsed.skipped ? 'warn' : 'ok');
  }

  function init(options) {
    hooks = options;
    els = {
      save: $('#saveCode'),
      note: $('#savedNote'),
      search: $('#savedSearch'),
      sort: $('#savedSort'),
      list: $('#savedList'),
      empty: $('#savedEmpty'),
      dialog: $('#nameDialog'),
      dialogTitle: $('#nameDialogTitle'),
      dialogOk: $('#nameDialogOk'),
      dialogNote: $('#nameDialogNote'),
      nameInput: $('#codeName'),
    };
    els.save.addEventListener('click', save);
    const file = $('#savedImportFile');
    $('#savedExport').addEventListener('click', exportLibrary);
    $('#savedImport').addEventListener('click', () => file.click());
    file.addEventListener('change', () => {
      const f = file.files[0];
      file.value = '';
      if (f) importLibrary(f);
    });
    els.search.addEventListener('input', render);
    els.sort.addEventListener('change', render);
    refresh();
  }

  return { init, refresh, save, importFile: importLibrary, get records() { return records.slice(); } };
})();
