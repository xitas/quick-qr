/* ============================================================
   Quick QR — library.js
   Saved codes: the record format, its version and migrations, checking
   records (stored ones, and imported files, which are untrusted), library
   export and import, and searching and sorting.
   WiFi passwords follow the history rule: left out unless the user turned
   on "Remember WiFi passwords in history".
   Pure: no document, no window. Uses QrTypes, Render, Logo, Batch (globals).
   Exposes: Library
   ============================================================ */
var Library = (() => {
  'use strict';

  const VERSION = 1;                 // the record format; bump it with a migration
  const FILE_FORMAT = 'quick-qr-library';
  const MAX_NAME = 100;
  const MAX_TEXT = 4000;             // longest field value kept (codes hold less anyway)
  const MAX_LOGO_CHARS = 1500000;    // a logo's data: URL, after shrinking
  const MAX_CODES = 2000;

  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
  const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const isKnownType = (t) => typeof t === 'string' && own(QrTypes.TYPES, t);

  const cleanName = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '');
  const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  /* ------------------------------------------------------------
   * Migrations: each turns a record of one version into the next. Records
   * without a version are the first format (version 1).
   * ------------------------------------------------------------ */
  const MIGRATIONS = {
    // 1: { 2: (r) => ({ ...r, v: 2, … }) } — none yet.
  };
  function migrate(record) {
    if (!isPlainObject(record)) return null;
    let r = { ...record };
    if (r.v === undefined) r.v = 1;
    while (Number.isInteger(r.v) && r.v < VERSION) {
      const step = MIGRATIONS[r.v];
      if (!step) return null;
      r = step(r);
    }
    return r.v === VERSION ? r : null;   // a newer format than this page knows
  }

  /* ------------------------------------------------------------
   * Checking a record. Anything unexpected is dropped or set to its default,
   * and a record that doesn't make a valid code is refused (null).
   * ------------------------------------------------------------ */
  function cleanFields(type, raw) {
    if (!isPlainObject(raw)) return null;
    const fields = {};
    for (const f of Batch.FIELDS[type]) {
      const v = own(raw, f.name) ? raw[f.name] : undefined;
      if (f.kind === 'checkbox') fields[f.name] = v === true;
      else if (f.kind === 'select') fields[f.name] = f.options.includes(v) ? v : f.options[0];
      else fields[f.name] = typeof v === 'string' ? v.slice(0, MAX_TEXT) : '';
    }
    return fields;
  }

  // A logo from storage or a file: a PNG data URL, or an SVG one that is
  // cleaned again (Logo.clean) before use.
  function cleanLogo(raw) {
    if (!isPlainObject(raw) || typeof raw.href !== 'string' || raw.href.length > MAX_LOGO_CHARS) return null;
    let href = raw.href;
    let width = Number(raw.width);
    let height = Number(raw.height);
    if (/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(href)) {
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(href.slice(href.indexOf(',') + 1)), (c) => c.charCodeAt(0)));
      } catch {
        return null;
      }
      try {
        const cleaned = Logo.clean(text);
        href = Logo.svgDataUrl(cleaned.svg);
        width = cleaned.width;
        height = cleaned.height;
      } catch {
        return null;
      }
    } else if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(href)) {
      return null;
    }
    const logo = Render.normalizeStyle({ logo: { href, width, height, size: raw.size, pad: raw.pad } }).logo;
    return logo && { href: logo.href, width: logo.width, height: logo.height, size: logo.size, pad: logo.pad };
  }

  /**
   * A checked record, or null. `options.rememberWifiPasswords` keeps a WiFi
   * password; otherwise it's dropped (and the record says so).
   */
  function check(input, { rememberWifiPasswords = false } = {}) {
    const r = migrate(input);
    if (!r || !isKnownType(r.type)) return null;
    const fields = cleanFields(r.type, r.fields);
    if (!fields) return null;
    let passwordOmitted = r.passwordOmitted === true;
    if (r.type === 'wifi' && !rememberWifiPasswords && fields.password) {
      fields.password = '';
      passwordOmitted = true;
    }
    // The content must make a code. A WiFi code saved without its password
    // is checked as the network alone.
    const built = QrTypes.TYPES[r.type].build(fields);
    const withoutPassword = r.type === 'wifi' && passwordOmitted && fields.security !== 'nopass';
    if (built.status !== 'ok' && !(withoutPassword && QrTypes.TYPES.wifi.build({ ...fields, security: 'nopass' }).status === 'ok')) return null;
    const size = Number(r.size);
    const style = Render.styleDiff(isPlainObject(r.style) ? r.style : {});
    const out = {
      v: VERSION,
      id: typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r.id) ? r.id : newId(),
      name: cleanName(r.name) || cleanName(built.summary) || QrTypes.TYPES[r.type].label,
      type: r.type,
      fields,
      fg: isHex(r.fg) ? r.fg.toLowerCase() : '#000000',
      bg: isHex(r.bg) ? r.bg.toLowerCase() : '#ffffff',
      size: Number.isInteger(size) && size >= Render.MIN_SIZE && size <= Render.MAX_SIZE ? size : 512,
      ecl: ['L', 'M', 'Q', 'H'].includes(r.ecl) ? r.ecl : 'M',
      style,
      logo: cleanLogo(r.logo),
      created: Number.isFinite(r.created) && r.created > 0 ? Math.floor(r.created) : Date.now(),
      updated: Number.isFinite(r.updated) && r.updated > 0 ? Math.floor(r.updated) : Date.now(),
    };
    // A logo needs a level that can make up for it.
    if (out.logo && !Render.maxLogoSize(out.ecl)) out.ecl = 'H';
    if (passwordOmitted && r.type === 'wifi' && fields.security !== 'nopass') out.passwordOmitted = true;
    return out;
  }

  // A new record from the code in Create mode.
  function make(code, { name, rememberWifiPasswords = false, now = Date.now(), id = newId() } = {}) {
    return check({ ...code, name, id, v: VERSION, created: now, updated: now }, { rememberWifiPasswords });
  }

  // What makes two records the same code (the id and times don't count).
  const sameKey = (r) => JSON.stringify([r.name, r.type, r.fields, r.fg, r.bg, r.size, r.ecl, r.style, r.logo && r.logo.href, r.logo && r.logo.size, r.logo && r.logo.pad]);

  // A copy with a new id and name.
  function duplicate(record, { now = Date.now(), existingNames = [] } = {}) {
    const names = new Set(existingNames.map((n) => n.toLowerCase()));
    let name = cleanName(`${record.name} (copy)`);
    for (let n = 2; names.has(name.toLowerCase()); n++) name = cleanName(`${record.name} (copy ${n})`);
    return { ...record, id: newId(), name, created: now, updated: now };
  }

  /* ------------------------------------------------------------
   * Search and sort.
   * ------------------------------------------------------------ */
  const SORTS = ['newest', 'name', 'type'];
  function view(records, { query = '', sort = 'newest' } = {}) {
    const q = String(query).trim().toLowerCase();
    const label = (r) => QrTypes.TYPES[r.type].label;
    const list = q ? records.filter((r) => `${r.name} ${label(r)}`.toLowerCase().includes(q)) : records.slice();
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    if (sort === 'name') list.sort((a, b) => byName(a, b) || b.created - a.created);
    else if (sort === 'type') list.sort((a, b) => label(a).localeCompare(label(b)) || byName(a, b));
    else list.sort((a, b) => b.created - a.created || byName(a, b));
    return list;
  }

  /* ------------------------------------------------------------
   * Export and import (.json). Passwords stay out unless the option is on;
   * the file says which. Imported files are untrusted: every record goes
   * through check(), and anything invalid is skipped and counted.
   * ------------------------------------------------------------ */
  function exportJson(records, { rememberWifiPasswords = false, now = new Date() } = {}) {
    const codes = records.map((r) => check(r, { rememberWifiPasswords })).filter(Boolean);
    return JSON.stringify({
      format: FILE_FORMAT,
      version: VERSION,
      exported: now.toISOString(),
      includesWifiPasswords: rememberWifiPasswords,
      note: rememberWifiPasswords
        ? 'This file includes WiFi passwords. Keep it private.'
        : 'WiFi passwords are not included.',
      codes,
    }, null, 2);
  }

  // { records, skipped } from a file's text, or { error } if it isn't a library file.
  function parseImport(text, { rememberWifiPasswords = false } = {}) {
    let data;
    try {
      data = JSON.parse(String(text).replace(/^﻿/, ''));
    } catch {
      return { error: 'That file isn’t a Quick QR library (it isn’t valid JSON).' };
    }
    if (!isPlainObject(data) || data.format !== FILE_FORMAT || !Array.isArray(data.codes)) {
      return { error: 'That file isn’t a Quick QR library.' };
    }
    if (!Number.isInteger(data.version) || data.version > VERSION) {
      return { error: 'That library was made by a newer version of Quick QR.' };
    }
    const records = [];
    let skipped = 0;
    for (const raw of data.codes.slice(0, MAX_CODES)) {
      const r = check(raw, { rememberWifiPasswords });
      if (r) records.push(r); else skipped++;
    }
    skipped += Math.max(0, data.codes.length - MAX_CODES);
    return { records, skipped };
  }

  // Imported records added to the library: exact duplicates of a saved code
  // (or of each other) are skipped; ids that are already used get new ones.
  function merge(existing, incoming) {
    const keys = new Set(existing.map(sameKey));
    const ids = new Set(existing.map((r) => r.id));
    const added = [];
    let duplicates = 0;
    for (const r of incoming) {
      const key = sameKey(r);
      if (keys.has(key)) { duplicates++; continue; }
      keys.add(key);
      const id = ids.has(r.id) ? newId() : r.id;
      ids.add(id);
      added.push({ ...r, id });
    }
    return { added, duplicates };
  }

  return {
    VERSION, FILE_FORMAT, MAX_NAME, MAX_CODES, SORTS, MIGRATIONS,
    migrate, check, make, duplicate, view, exportJson, parseImport, merge, cleanName, sameKey,
  };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Library;
