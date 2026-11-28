/* ============================================================
   Quick QR — read.js
   The Create / Read switch, and Read mode: read a QR code from an image
   (upload, drag and drop, or paste) and show what it contains.
   Images are read on this device only. They are never uploaded or saved.
   Decoded text is untrusted: it is only ever put on the page as plain text
   (textContent), links are never opened automatically, and only http(s)
   links can be opened at all.
   Depends on: QrParse, Scan, Store
   Exposes: Reader
   ============================================================ */
var Reader = (() => {
  'use strict';

  const MAX_IMAGE_SIDE = 1600;   // phone photos are shrunk to this before decoding
  const NOT_FOUND = 'No QR code found. Try a sharper, closer photo with the whole code in view.';

  const $ = (sel) => document.querySelector(sel);
  let els = null;
  let hooks = {};
  let readToken = 0;             // the newest read; older ones are ignored when they finish
  let current = null;            // { text, parsed } of the result on screen

  /* ------------------------------------------------------------
   * Mode: Create or Read. The inline <head> script applies the saved mode
   * before first paint (html[data-mode]); CSS shows the matching sections.
   * ------------------------------------------------------------ */
  const getMode = () => (document.documentElement.dataset.mode === 'read' ? 'read' : 'create');

  function setMode(mode, { save = true } = {}) {
    const next = mode === 'read' ? 'read' : 'create';
    const prev = getMode();
    document.documentElement.dataset.mode = next;
    els.modeRadios.forEach((r) => { r.checked = r.value === next; });
    if (save) Store.set(Store.KEYS.mode, next);
    if (prev !== next && hooks.onModeChange) hooks.onModeChange(next, prev);
  }

  /* ------------------------------------------------------------
   * Small helpers
   * ------------------------------------------------------------ */
  function setStatus(text, kind = '') {
    els.status.textContent = text;
    els.status.dataset.kind = kind;
  }

  let actionTimer;
  function announce(text, kind = 'ok') {
    els.actionStatus.textContent = text;
    els.actionStatus.dataset.kind = kind;
    clearTimeout(actionTimer);
    actionTimer = setTimeout(() => { els.actionStatus.textContent = ''; }, 3000);
  }

  async function copyText(text, what) {
    try {
      await navigator.clipboard.writeText(text);
      announce(`${what} copied`);
    } catch {
      announce('Couldn’t copy. Select the text and copy it yourself.', 'error');
    }
  }

  function button(label, onClick, className = 'btn') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function download(text, name, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /* ------------------------------------------------------------
   * Images: respect the photo's rotation, and shrink big photos.
   * ------------------------------------------------------------ */
  async function loadImage(blob) {
    if (typeof createImageBitmap === 'function') {
      try {
        // 'from-image' applies the rotation stored in a phone photo's EXIF data.
        return await createImageBitmap(blob, { imageOrientation: 'from-image' });
      } catch { /* not supported here, or not an image: try an <img> */ }
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode(); // <img> applies the EXIF rotation by default
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function imageToCanvas(blob) {
    const source = await loadImage(blob);
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    if (!w || !h) throw new Error('empty image');
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    if (source.close) source.close();
    return canvas;
  }

  function showPreview(canvas) {
    els.preview.width = canvas.width;
    els.preview.height = canvas.height;
    els.preview.getContext('2d').drawImage(canvas, 0, 0);
    els.preview.hidden = false;
  }

  // Read a QR code from an image file or pasted image.
  async function readImage(blob) {
    const token = ++readToken;
    if (hooks.onReadStart) hooks.onReadStart();
    hideResult();
    els.preview.hidden = true;
    if (!blob || (blob.type && !/^image\//i.test(blob.type))) {
      setStatus('That file isn’t an image. Choose a photo or screenshot of a QR code.', 'error');
      return;
    }
    setStatus('Reading the image…', 'info');
    let canvas;
    try {
      canvas = await imageToCanvas(blob);
    } catch {
      if (token === readToken) setStatus('Couldn’t open that image. Try a PNG or JPEG.', 'error');
      return;
    }
    if (token !== readToken) return;
    showPreview(canvas);
    const text = await Scan.decodeCanvas(canvas);
    if (token !== readToken) return;
    if (text === null) {
      setStatus(NOT_FOUND, 'warn');
      return;
    }
    showResult(text);
  }

  /* ------------------------------------------------------------
   * The result. Every value goes on the page with textContent.
   * ------------------------------------------------------------ */
  function hideResult() {
    current = null;
    els.result.hidden = true;
  }

  function showLink(link) {
    const parts = link.parts;
    const nodes = [];
    if (parts) {
      const before = document.createElement('span');
      before.className = 'link-rest';
      before.textContent = parts.before;
      const host = document.createElement('strong');
      host.className = 'link-host';
      host.textContent = parts.host;
      const after = document.createElement('span');
      after.className = 'link-rest';
      after.textContent = parts.after;
      nodes.push(before, host, after);
    } else {
      const all = document.createElement('span');
      all.textContent = link.href;
      nodes.push(all);
    }
    els.link.replaceChildren(...nodes);
    els.link.hidden = false;
  }

  function fieldRow(row) {
    const dt = document.createElement('dt');
    dt.textContent = row.label;
    const dd = document.createElement('dd');
    if (!row.secret) {
      const value = document.createElement('span');
      value.className = 'field-value';
      value.textContent = row.value;
      dd.append(value);
      return [dt, dd];
    }
    // Secrets (the WiFi password) start hidden, with Show and Copy.
    const value = document.createElement('span');
    value.className = 'field-value secret';
    value.textContent = '••••••••';
    const show = button('Show', () => {
      const shown = show.getAttribute('aria-pressed') === 'true';
      value.textContent = shown ? '••••••••' : row.value;
      value.classList.toggle('revealed', !shown);
      show.textContent = shown ? 'Show' : 'Hide';
      show.setAttribute('aria-pressed', String(!shown));
    }, 'btn small');
    show.setAttribute('aria-pressed', 'false');
    show.setAttribute('aria-label', `Show ${row.label.toLowerCase()}`);
    const copy = button('Copy', () => copyText(row.value, row.label), 'btn small');
    copy.setAttribute('aria-label', `Copy ${row.label.toLowerCase()}`);
    dd.append(value, show, copy);
    return [dt, dd];
  }

  function showResult(text) {
    const parsed = QrParse.parse(text);
    const view = QrParse.describe(parsed);
    current = { text, parsed };

    els.title.textContent = view.title;
    if (view.link) showLink(view.link);
    else els.link.hidden = true;

    els.warnings.replaceChildren(...view.warnings.map((w) => {
      const p = document.createElement('p');
      p.className = 'message';
      p.dataset.kind = 'warn';
      p.textContent = w;
      return p;
    }));
    els.fields.replaceChildren(...view.rows.flatMap(fieldRow));
    els.fields.hidden = view.rows.length === 0;

    const actions = [];
    if (view.link && view.link.canOpen) {
      // Never opened automatically: only when the user clicks.
      const a = document.createElement('a');
      a.className = 'btn primary';
      a.href = view.link.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'Open link';
      actions.push(a);
    }
    if (view.vcf) {
      actions.push(button('Download .vcf', () => {
        download(view.vcf, view.vcfName, 'text/vcard;charset=utf-8');
        announce('Contact downloaded');
      }));
    }
    if (hooks.extraActions) actions.push(...hooks.extraActions(parsed));
    els.actions.replaceChildren(...actions);
    els.actions.hidden = actions.length === 0;

    els.raw.textContent = text;
    els.result.hidden = false;
    setStatus(`QR code found: ${view.title}`, 'ok');
  }

  /* ------------------------------------------------------------
   * Ways in: choose a file, drag and drop, paste.
   * ------------------------------------------------------------ */
  const firstImage = (list) => Array.from(list || []).find((f) => !f.type || /^image\//i.test(f.type)) || (list && list[0]) || null;

  function wireInputs() {
    els.choose.addEventListener('click', () => els.file.click());
    els.file.addEventListener('change', () => {
      const file = els.file.files[0];
      els.file.value = ''; // so choosing the same file again still reads it
      if (file) readImage(file);
    });

    const zone = els.view;
    ['dragenter', 'dragover'].forEach((type) => zone.addEventListener(type, (e) => {
      e.preventDefault();
      els.drop.classList.add('dragging');
    }));
    ['dragleave', 'dragend'].forEach((type) => zone.addEventListener(type, (e) => {
      if (!zone.contains(e.relatedTarget)) els.drop.classList.remove('dragging');
    }));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      els.drop.classList.remove('dragging');
      const file = firstImage(e.dataTransfer && e.dataTransfer.files);
      if (file) readImage(file);
      else setStatus('Drop an image file, such as a photo or screenshot of a QR code.', 'error');
    });
    // In Read mode, a file dropped anywhere else mustn't make the browser open it.
    ['dragover', 'drop'].forEach((type) => window.addEventListener(type, (e) => {
      if (getMode() === 'read') e.preventDefault();
    }));

    document.addEventListener('paste', (e) => {
      if (getMode() !== 'read') return;
      const data = e.clipboardData;
      const file = data && (firstImage(data.files) ||
        Array.from(data.items || []).filter((i) => i.kind === 'file').map((i) => i.getAsFile()).find(Boolean));
      if (file) {
        e.preventDefault();
        readImage(file);
      } else if (!(e.target && e.target.closest && e.target.closest('input, textarea'))) {
        setStatus('There’s no image on the clipboard. Copy an image of a QR code, then paste.', 'error');
      }
    });
  }

  function init(options = {}) {
    hooks = options;
    els = {
      modeRadios: Array.from(document.querySelectorAll('input[name="mode"]')),
      view: $('#readView'),
      drop: $('#dropZone'),
      choose: $('#chooseImage'),
      file: $('#readFile'),
      preview: $('#readPreview'),
      status: $('#readStatus'),
      result: $('#readResult'),
      title: $('#readTitle'),
      link: $('#readLink'),
      warnings: $('#readWarnings'),
      fields: $('#readFields'),
      actions: $('#readActions'),
      raw: $('#readRaw'),
      copyRaw: $('#copyRaw'),
      actionStatus: $('#readActionStatus'),
    };
    els.modeRadios.forEach((r) => r.addEventListener('change', () => { if (r.checked) setMode(r.value); }));
    els.copyRaw.addEventListener('click', () => { if (current) copyText(current.text, 'Text'); });
    wireInputs();
    setMode(getMode(), { save: false });
  }

  return { init, setMode, getMode, readImage, showResult, setStatus, NOT_FOUND };
})();
