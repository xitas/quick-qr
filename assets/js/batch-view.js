/* ============================================================
   Quick QR — batch-view.js
   Batch mode's page: paste or upload a CSV, choose the QR type, match the
   columns to its fields, check every row, then download a ZIP of PNG and/or
   SVG files or print a sheet. The files are built in a worker
   (batch-worker.js) where the browser allows it, and in the page a few rows at
   a time otherwise (pages opened from file:// can't start workers from files).
   The data is untrusted and is never saved: it only goes on the page with
   textContent, and nothing here touches storage.
   Depends on: QrTypes, Render, Exporter, Batch, PrintCard
   Exposes: BatchView
   ============================================================ */
var BatchView = (() => {
  'use strict';

  const MAX_FILE_BYTES = 5 * 1024 * 1024;
  const PARSE_DELAY_MS = 300;
  const $ = (sel) => document.querySelector(sel);
  let els = null;
  let getLook = () => null;
  let csv = null;       // { separator, rows } of the current data
  let checked = null;   // Batch.checkRows result for the current choices
  let job = null;       // the build in progress: { cancel() }

  const el = (tag, text) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    return n;
  };

  function setStatus(text, kind = '') {
    els.status.textContent = text;
    els.status.dataset.kind = kind;
  }

  /* ------------------------------------------------------------
   * Data in: paste or upload.
   * ------------------------------------------------------------ */
  let parseTimer;
  function parseLater() {
    clearTimeout(parseTimer);
    parseTimer = setTimeout(parse, PARSE_DELAY_MS);
  }

  function parse() {
    const text = els.text.value;
    if (!text.trim()) {
      csv = null;
      els.setup.hidden = true;
      setStatus('');
      return;
    }
    csv = Batch.parseCsv(text);
    if (csv.rows.length < 2) {
      els.setup.hidden = true;
      setStatus('Add a header row and at least one row of data.', 'info');
      return;
    }
    const sep = { ',': 'commas', ';': 'semicolons', '\t': 'tabs' }[csv.separator];
    const rows = csv.rows.length - 1;
    setStatus(`Read ${rows} row${rows === 1 ? '' : 's'}, separated by ${sep}.`, 'ok');
    els.setup.hidden = false;
    // Keep the chosen type unless this is new data: then the best-matching type.
    if (!els.type.dataset.chosen) els.type.value = bestType(csv.rows[0]);
    buildColumns();
  }

  // The type whose fields match the most column names.
  function bestType(headers) {
    let best = 'text';
    let score = 0;
    for (const type of Object.keys(Batch.FIELDS)) {
      const g = Batch.guessColumns(headers, type);
      const n = Object.values(g.fields).filter((c) => c >= 0).length;
      if (n > score) { best = type; score = n; }
    }
    return best;
  }

  async function readFile(file) {
    if (file.size > MAX_FILE_BYTES) {
      setStatus('That file is over 5 MB. Use a smaller CSV file.', 'error');
      return;
    }
    els.text.value = await file.text();
    delete els.type.dataset.chosen;
    parse();
  }

  /* ------------------------------------------------------------
   * Columns: a select per field, plus the file name and caption columns.
   * ------------------------------------------------------------ */
  function columnSelect(id, label, chosen) {
    const wrap = el('div');
    wrap.className = 'field';
    const lab = el('label', label);
    lab.htmlFor = id;
    const select = el('select');
    select.id = id;
    select.append(new Option('— none —', '-1'));
    csv.rows[0].forEach((name, i) => select.append(new Option(name.trim() || `Column ${i + 1}`, String(i))));
    select.value = String(chosen);
    select.addEventListener('change', check);
    wrap.append(lab, select);
    return wrap;
  }

  function buildColumns() {
    const type = els.type.value;
    const guess = Batch.guessColumns(csv.rows[0], type);
    const nodes = Batch.FIELDS[type].map((f) => columnSelect(`batchCol-${f.name}`, f.label, guess.fields[f.name]));
    nodes.push(columnSelect('batchCol-name', 'File name (optional)', guess.name));
    nodes.push(columnSelect('batchCol-caption', 'Caption (optional)', guess.caption));
    els.fields.replaceChildren(...nodes);
    check();
  }

  function mapping() {
    const col = (id) => Number(($(`#${id}`) || {}).value ?? -1);
    const fields = {};
    for (const f of Batch.FIELDS[els.type.value]) fields[f.name] = col(`batchCol-${f.name}`);
    return { fields, name: col('batchCol-name'), caption: col('batchCol-caption') };
  }

  /* ------------------------------------------------------------
   * Preview: every row, valid or with its message.
   * ------------------------------------------------------------ */
  function check() {
    if (!csv) return;
    const look = getLook();
    checked = Batch.checkRows(csv.rows, els.type.value, mapping(), { ecl: look ? look.ecl : 'M' });
    const names = Batch.fileNames(checked.rows.filter((r) => r.ok), els.type.value);
    let k = 0;
    const rows = checked.rows.map((r) => {
      const tr = el('tr');
      tr.dataset.ok = String(r.ok);
      tr.append(el('td', String(r.line)), el('td', r.ok ? '✓ Ready' : `⚠ ${r.message}`), el('td', r.ok ? r.summary : ''), el('td', r.ok ? names[k++] : '—'));
      return tr;
    });
    els.tbody.replaceChildren(...rows);
    const { valid, skipped, truncated } = checked;
    let text = `${valid} code${valid === 1 ? '' : 's'} ready`;
    if (skipped) text += `, ${skipped} row${skipped === 1 ? '' : 's'} skipped (see the table)`;
    text += '.';
    if (truncated) text += ` Only the first ${Batch.MAX_ROWS.toLocaleString('en')} rows are used.`;
    els.summary.textContent = text;
    els.zip.disabled = !valid;
    els.print.disabled = !valid;
  }

  /* ------------------------------------------------------------
   * Building the ZIP: in a worker where possible, otherwise in the page.
   * ------------------------------------------------------------ */
  function showProgress(done, total) {
    els.progress.hidden = false;
    els.bar.max = total || 1;
    els.bar.value = done;
    els.progressText.textContent = `${done} of ${total}`;
  }

  function finish(message, kind) {
    job = null;
    els.progress.hidden = true;
    els.zip.disabled = !(checked && checked.valid);
    els.print.disabled = els.zip.disabled;
    setStatus(message, kind);
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function inPage(request) {
    let cancelled = false;
    const makePng = async (qr, size, style) => {
      const canvas = document.createElement('canvas');
      Render.drawToCanvas(canvas, qr, size, style);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      return new Uint8Array(await blob.arrayBuffer());
    };
    const promise = Batch.buildZip(request, {
      makePng, yieldEvery: 5, cancelled: () => cancelled, onProgress: showProgress,
    });
    return { promise, cancel: () => { cancelled = true; } };
  }

  async function inWorker(request) {
    // Throws where workers can't start from a file (pages opened from file://).
    const worker = new Worker('assets/js/batch-worker.js');
    const { logo } = request.style;
    // Pictures can't be sent to a worker, but a bitmap of them can.
    const logoBitmap = logo ? await createImageBitmap(logo.image) : null;
    const style = logo ? { ...request.style, logo: { ...logo, image: null } } : request.style;
    let settle;
    const promise = new Promise((resolve, reject) => {
      settle = { resolve, reject };
      worker.onmessage = (e) => {
        if (e.data.progress) showProgress(...e.data.progress);
        else if (e.data.zip) { worker.terminate(); resolve(e.data.zip); } else if (e.data.error) { worker.terminate(); reject(new Error(e.data.error)); }
      };
      // The worker couldn't load (some browsers report this only now): build in the page instead.
      worker.onerror = (e) => { e.preventDefault(); worker.terminate(); reject(Object.assign(new Error('worker'), { fallback: true })); };
    });
    worker.postMessage({ ...request, style, logoBitmap }, logoBitmap ? [logoBitmap] : []);
    return { promise, cancel: () => { worker.terminate(); settle.resolve(null); } };
  }

  async function makeZip() {
    if (!checked || !checked.valid || job) return;
    const formats = [els.png.checked && 'png', els.svg.checked && 'svg'].filter(Boolean);
    if (!formats.length) {
      setStatus('Choose PNG, SVG or both.', 'error');
      return;
    }
    const look = getLook();
    const request = { rows: checked.rows, type: els.type.value, style: look.style, size: look.size, ecl: look.ecl, formats };
    els.zip.disabled = true;
    els.print.disabled = true;
    showProgress(0, checked.valid);
    setStatus('Making the files…', 'info');
    job = { cancel() {} };
    let run;
    try {
      run = await inWorker(request);
      els.status.dataset.engine = 'worker';
    } catch {
      run = inPage(request);
      els.status.dataset.engine = 'page';
    }
    job = run;
    let zip;
    try {
      zip = await run.promise;
    } catch (err) {
      if (err && err.fallback && job === run) {
        els.status.dataset.engine = 'page';
        job = inPage(request);
        zip = await job.promise.catch(() => undefined);
      }
    }
    if (zip === null) { finish('Cancelled. No file was made.', 'info'); return; }
    if (!zip) { finish('Couldn’t make the ZIP. Please try again.', 'error'); return; }
    downloadBlob(new Blob([zip], { type: 'application/zip' }), `qr-codes-${request.type}.zip`);
    const what = formats.length === 2 ? 'PNG and SVG' : formats[0].toUpperCase();
    finish(`ZIP downloaded: ${checked.valid} code${checked.valid === 1 ? '' : 's'} (${what}).`, 'ok');
  }

  function cancel() {
    if (job) job.cancel();
  }

  // The print sheet: every valid row's code, with its caption (or what it holds).
  function printSheet() {
    if (!checked || !checked.valid) return;
    const look = getLook();
    // Printed codes are always black on white, like the WiFi card.
    const style = WifiCard.cardStyle(look.style);
    const items = checked.rows.filter((r) => r.ok).map((r) => ({
      src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(Render.buildSvg(Render.createQr(r.payload, look.ecl), 512, style)),
      caption: r.caption || r.summary,
    }));
    const sheet = PrintCard.printSheet(items);
    setStatus(`Print sheet: ${items.length} code${items.length === 1 ? '' : 's'} on ${sheet.pages} page${sheet.pages === 1 ? '' : 's'}.`, 'ok');
  }

  function init({ getLook: look }) {
    getLook = look;
    els = {
      text: $('#batchText'),
      choose: $('#batchChoose'),
      file: $('#batchFile'),
      status: $('#batchStatus'),
      setup: $('#batchSetup'),
      type: $('#batchType'),
      fields: $('#batchFields'),
      summary: $('#batchSummary'),
      tbody: $('#batchTable tbody'),
      png: $('#batchPng'),
      svg: $('#batchSvg'),
      zip: $('#batchZip'),
      print: $('#batchPrint'),
      progress: $('#batchProgress'),
      bar: $('#batchProgressBar'),
      progressText: $('#batchProgressText'),
      cancel: $('#batchCancel'),
    };
    for (const [type, t] of Object.entries(QrTypes.TYPES)) els.type.append(new Option(t.label, type));
    els.text.addEventListener('input', () => { delete els.type.dataset.chosen; parseLater(); });
    els.choose.addEventListener('click', () => els.file.click());
    els.file.addEventListener('change', () => {
      const file = els.file.files[0];
      els.file.value = '';
      if (file) readFile(file);
    });
    els.type.addEventListener('change', () => { els.type.dataset.chosen = '1'; buildColumns(); });
    els.zip.addEventListener('click', makeZip);
    els.print.addEventListener('click', printSheet);
    els.cancel.addEventListener('click', cancel);
  }

  // Create mode's style, size or level changed: recheck (the level sets how much fits).
  const refresh = () => { if (csv && !els.setup.hidden) check(); };

  return { init, parse, refresh, cancel, readFile };
})();
