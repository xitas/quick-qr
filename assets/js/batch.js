/* ============================================================
   Quick QR — batch.js
   Batch mode's logic: reading CSV files, matching their columns to a QR
   type's fields, checking each row with the same rules as Create mode,
   naming the files, and building them into a ZIP.
   Batch data is never saved anywhere.
   Pure: no document, no window. Uses QrTypes, Render and Exporter (globals).
   Exposes: Batch
   ============================================================ */
var Batch = (() => {
  'use strict';

  const MAX_ROWS = 1000;

  /* ------------------------------------------------------------
   * CSV. Quoted fields may hold the separator, line breaks and "" for a
   * quote. A byte order mark is skipped. The separator is a comma, a
   * semicolon (Excel uses it where the comma is the decimal mark) or a tab,
   * whichever the first line has most of outside quotes.
   * ------------------------------------------------------------ */
  const SEPARATORS = [',', ';', '\t'];

  function detectSeparator(text) {
    const counts = { ',': 0, ';': 0, '\t': 0 };
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') quoted = !quoted;
      else if (!quoted && (ch === '\n' || ch === '\r')) break;
      else if (!quoted && ch in counts) counts[ch]++;
    }
    let best = ',';
    for (const sep of SEPARATORS) if (counts[sep] > counts[best]) best = sep;
    return best;
  }

  // { separator, rows } — rows of strings. Lines with nothing on them are left out.
  function parseCsv(input, separator) {
    const text = String(input == null ? '' : input).replace(/^﻿/, '');
    const sep = SEPARATORS.includes(separator) ? separator : detectSeparator(text);
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    let sawQuote = false; // a quoted field, even an empty one, makes the line count
    const endRow = () => {
      row.push(field);
      if (row.length > 1 || row[0] !== '' || sawQuote) rows.push(row);
      row = [];
      field = '';
      sawQuote = false;
    };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
        } else {
          field += ch;
        }
      } else if (ch === '"' && field === '') {
        quoted = true;
        sawQuote = true;
      } else if (ch === sep) {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        endRow();
      } else if (ch === '\n') {
        endRow();
      } else {
        field += ch;
      }
    }
    if (field !== '' || row.length || sawQuote) endRow();
    return { separator: sep, rows };
  }

  /* ------------------------------------------------------------
   * The fields of each type (as in the Create panels), and matching CSV
   * columns to them by name.
   * ------------------------------------------------------------ */
  const text = (name, label, alias = []) => ({ name, label, kind: 'text', alias });
  const FIELDS = {
    text: [text('content', 'Text or URL', ['url', 'link', 'text', 'website', 'content', 'value', 'data'])],
    wifi: [
      text('ssid', 'Network name (SSID)', ['ssid', 'network', 'networkname', 'wifi', 'wlan', 'name']),
      { name: 'security', label: 'Security', kind: 'select', options: ['WPA', 'WEP', 'nopass'], alias: ['security', 'encryption', 'auth', 'type'] },
      text('password', 'Password', ['password', 'pass', 'pwd', 'key', 'passphrase']),
      { name: 'hidden', label: 'Hidden network', kind: 'checkbox', alias: ['hidden'] },
    ],
    phone: [text('phone', 'Phone number', ['phone', 'tel', 'telephone', 'mobile', 'number', 'cell'])],
    email: [
      text('email', 'Email address', ['email', 'mail', 'emailaddress', 'to']),
      text('subject', 'Subject', ['subject', 'title']),
      text('body', 'Message', ['body', 'message', 'text']),
    ],
    vcard: [
      text('first', 'First name', ['first', 'firstname', 'givenname', 'forename']),
      text('last', 'Last name', ['last', 'lastname', 'surname', 'familyname']),
      text('phone', 'Phone', ['phone', 'tel', 'telephone', 'mobile', 'cell']),
      text('email', 'Email', ['email', 'mail', 'emailaddress']),
      text('company', 'Company', ['company', 'organization', 'organisation', 'org', 'employer']),
      text('title', 'Job title', ['title', 'jobtitle', 'position', 'role']),
      text('url', 'Website', ['url', 'website', 'web', 'homepage', 'site']),
      text('street', 'Street', ['street', 'address', 'streetaddress']),
      text('city', 'City', ['city', 'town', 'locality']),
      text('region', 'State or region', ['region', 'state', 'province', 'county']),
      text('postal', 'Postal code', ['postal', 'postalcode', 'zip', 'zipcode', 'postcode']),
      text('country', 'Country', ['country']),
      text('note', 'Note', ['note', 'notes', 'comment']),
    ],
    sms: [
      text('phone', 'Phone number', ['phone', 'tel', 'mobile', 'number', 'to']),
      text('message', 'Message', ['message', 'text', 'body', 'sms']),
    ],
    geo: [
      text('lat', 'Latitude', ['lat', 'latitude']),
      text('lng', 'Longitude', ['lng', 'lon', 'long', 'longitude']),
      text('name', 'Name', ['name', 'label', 'place', 'title']),
    ],
    event: [
      text('title', 'Title', ['title', 'summary', 'event', 'name']),
      { name: 'allDay', label: 'All day', kind: 'checkbox', alias: ['allday', 'wholeday'] },
      text('startDate', 'Start date (YYYY-MM-DD)', ['startdate', 'start', 'date', 'from']),
      text('startTime', 'Start time (HH:MM)', ['starttime', 'time']),
      text('endDate', 'End date (YYYY-MM-DD)', ['enddate', 'end', 'to', 'until']),
      text('endTime', 'End time (HH:MM)', ['endtime']),
      text('location', 'Location', ['location', 'place', 'venue', 'where']),
      text('description', 'Description', ['description', 'details', 'notes', 'note']),
    ],
  };
  // Extra columns: the file name and a caption for each code.
  const NAME_ALIASES = ['filename', 'file', 'filenames'];
  const CAPTION_ALIASES = ['caption', 'label'];

  const squash = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

  // A guess at which column (index, or -1) holds each field, from the header
  // names: an exact field name or label first, then the other usual names.
  // A column is used for one field only.
  function guessColumns(headers, type) {
    const heads = headers.map(squash);
    const used = new Set();
    const pick = (candidates) => {
      for (const c of candidates) {
        const i = heads.findIndex((h, k) => h && h === c && !used.has(k));
        if (i !== -1) { used.add(i); return i; }
      }
      return -1;
    };
    const fields = {};
    // Exact field names and labels first, then the file name and caption
    // columns, then the looser names: so "Name" goes to the field called
    // name, and "Label" is a caption only if no field wants it.
    for (const f of FIELDS[type]) fields[f.name] = pick([squash(f.name), squash(f.label)]);
    const name = pick(NAME_ALIASES);
    const caption = pick(CAPTION_ALIASES);
    for (const f of FIELDS[type]) if (fields[f.name] === -1) fields[f.name] = pick(f.alias.map(squash));
    return { fields, name, caption };
  }

  /* ------------------------------------------------------------
   * Rows: the fields from each CSV row, built and checked like Create mode.
   * ------------------------------------------------------------ */
  const TRUE = /^(1|y|yes|true|x|on|ja|oui|si|sí)$/i;

  function fieldValue(field, raw) {
    const v = String(raw == null ? '' : raw).trim();
    if (field.kind === 'checkbox') return TRUE.test(v);
    if (field.kind === 'select') {
      if (!v) return field.options[0];
      const lower = v.toLowerCase();
      if (field.name === 'security') {
        if (/^(none|open|nopass|no|off)$/.test(lower)) return 'nopass';
        if (/^wep$/.test(lower)) return 'WEP';
        if (/^wpa[23]?(\/wpa[23])*$|^wpa[- ]?(psk|personal)$|^sae$/.test(lower)) return 'WPA';
      }
      return field.options.find((o) => o.toLowerCase() === lower) || v;
    }
    return v;
  }

  /**
   * Check every row. `mapping` is { fields: { name: column }, name, caption }.
   * Returns { rows: [...], valid, skipped, truncated } where each row is
   * { line, ok, message, payload, summary, name, caption }.
   * `line` is the row's number in the file (the header is line 1).
   */
  function checkRows(csvRows, type, mapping, { ecl = 'M', header = true } = {}) {
    const data = csvRows.slice(header ? 1 : 0);
    const truncated = data.length > MAX_ROWS;
    const rows = data.slice(0, MAX_ROWS).map((cells, i) => {
      const line = i + (header ? 2 : 1);
      const fields = {};
      for (const f of FIELDS[type]) {
        const col = mapping.fields[f.name];
        fields[f.name] = fieldValue(f, col >= 0 ? cells[col] : '');
      }
      const cell = (col) => (col >= 0 && cells[col] != null ? String(cells[col]).trim() : '');
      const base = { line, name: cell(mapping.name), caption: cell(mapping.caption) };
      let res;
      try {
        res = QrTypes.TYPES[type].build(fields);
      } catch {
        res = { status: 'invalid', message: 'This row couldn’t be read.' };
      }
      if (res.status !== 'ok') {
        return { ...base, ok: false, message: res.message || 'This row is empty.' };
      }
      if (Render.utf8Length(res.payload) > Render.CAPACITY[ecl]) {
        return { ...base, ok: false, message: Render.tooMuchDataMessage(res.payload, ecl) };
      }
      return { ...base, ok: true, message: '', payload: res.payload, summary: res.summary };
    });
    const valid = rows.filter((r) => r.ok).length;
    return { rows, valid, skipped: rows.length - valid, truncated };
  }

  // File names for the valid rows (without extension): the name column if
  // there is one, otherwise made from the content; repeats get -2, -3, …
  function fileNames(rows, type) {
    const bases = rows.map((r) => Exporter.cleanFileName(r.name || '', '') || Exporter.defaultFileName(type, r.summary));
    return Exporter.uniqueNames(bases);
  }

  /* ------------------------------------------------------------
   * Building the files. Runs in a worker where the browser allows (or in the
   * page, a few rows at a time). `makePng(qr, size, style)` draws and encodes
   * a PNG (Uint8Array); the caller provides it, since it needs a canvas.
   * ------------------------------------------------------------ */
  async function buildZip({ rows, type, style, size, ecl, formats }, { makePng, onProgress = () => {}, cancelled = () => false, yieldEvery = 0 }) {
    const valid = rows.filter((r) => r.ok);
    const names = fileNames(valid, type);
    const files = [];
    for (let i = 0; i < valid.length; i++) {
      if (cancelled()) return null;
      const qr = Render.createQr(valid[i].payload, ecl);
      if (formats.includes('png')) files.push({ name: `${names[i]}.png`, data: await makePng(qr, size, style), compress: false });
      if (formats.includes('svg')) files.push({ name: `${names[i]}.svg`, data: new TextEncoder().encode(Render.buildSvg(qr, size, style)), compress: true });
      onProgress(i + 1, valid.length);
      // In the page, give it a moment now and then so it stays responsive.
      if (yieldEvery && (i + 1) % yieldEvery === 0) await new Promise((r) => setTimeout(r, 0));
    }
    if (cancelled()) return null;
    return Exporter.zip(files);
  }

  return { MAX_ROWS, SEPARATORS, FIELDS, detectSeparator, parseCsv, guessColumns, fieldValue, checkRows, fileNames, buildZip };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Batch;
