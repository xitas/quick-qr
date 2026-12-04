/* ============================================================
   Quick QR — read.js
   The Create / Read / Batch switch, and Read mode: read a QR code from an image
   (upload, drag and drop, or paste) or from the camera, and show what it
   contains. Images and camera frames are read on this device only. They
   are never uploaded, recorded or saved.
   Decoded text is untrusted: it is only ever put on the page as plain text
   (textContent), links are never opened automatically, and only http(s)
   links can be opened at all.
   Depends on: QrParse, Scan, Store, Camera
   Exposes: Reader
   ============================================================ */
var Reader = (() => {
  'use strict';

  const MAX_IMAGE_SIDE = 1600;   // phone photos are shrunk to this before decoding
  const MAX_FRAME_SIDE = 640;    // camera frames are shrunk to this before decoding
  const FRAME_INTERVAL_MS = 100; // about 10 frames a second
  const NOT_FOUND = 'No QR code found. Try a sharper, closer photo with the whole code in view.';

  const $ = (sel) => document.querySelector(sel);
  let els = null;
  let hooks = {};
  let readToken = 0;             // the newest read; older ones are ignored when they finish
  let current = null;            // { text, parsed } of the result on screen

  /* ------------------------------------------------------------
   * Mode: Create, Read or Batch. The inline <head> script applies the saved mode
   * before first paint (html[data-mode]); CSS shows the matching sections.
   * ------------------------------------------------------------ */
  const MODES = ['create', 'read', 'batch'];
  const getMode = () => (MODES.includes(document.documentElement.dataset.mode) ? document.documentElement.dataset.mode : 'create');

  function setMode(mode, { save = true } = {}) {
    const next = MODES.includes(mode) ? mode : 'create';
    const prev = getMode();
    document.documentElement.dataset.mode = next;
    els.modeRadios.forEach((r) => { r.checked = r.value === next; });
    if (save) Store.set(Store.KEYS.mode, next);
    if (next !== 'read') stopCamera();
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
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    // Transparent parts become white, as a code on a light surface would look
    // (otherwise they read as black, and a transparent code can't be read).
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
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
    stopCamera();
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
   * Camera: ask for permission only on click, read about 10 shrunk frames a
   * second, and stop as soon as a code is read. The camera is always
   * released: on a result, on Stop, when leaving Read mode, when the tab is
   * hidden and when the page is closed.
   * ------------------------------------------------------------ */
  let frameTimer = null;
  let cameraList = [];
  let cameraIndex = 0;
  let torchOn = false;

  function stopCamera() {
    clearTimeout(frameTimer);
    frameTimer = null;
    if (!els) return;
    Camera.stop(els.video);
    torchOn = false;
    els.torch.setAttribute('aria-pressed', 'false');
    els.cameraPanel.hidden = true;
    els.startCamera.hidden = false;
  }

  function grabFrame() {
    const v = els.video;
    if (v.readyState < 2 || !v.videoWidth) return null;
    const scale = Math.min(1, MAX_FRAME_SIDE / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0, c.width, c.height);
    return c;
  }

  function scanFrames(token) {
    frameTimer = setTimeout(async () => {
      if (token !== readToken || !Camera.active) return;
      const frame = grabFrame();
      const text = frame ? await Scan.decodeCanvas(frame) : null;
      if (token !== readToken || !Camera.active) return;
      if (text !== null) {
        stopCamera();
        showPreview(frame);
        showResult(text);
        return;
      }
      scanFrames(token);
    }, FRAME_INTERVAL_MS);
  }

  async function startCamera({ deviceId = null } = {}) {
    const blocked = Camera.unavailable({
      protocol: location.protocol,
      hasGetUserMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
    });
    if (blocked) {
      setStatus(Camera.MESSAGES[blocked], 'error');
      return;
    }
    const token = ++readToken;
    hideResult();
    els.preview.hidden = true;
    setStatus('Starting the camera…', 'info');
    let info;
    try {
      info = await Camera.start(els.video, { deviceId });
    } catch (e) {
      if (token === readToken) {
        stopCamera();
        setStatus(Camera.messageFor(e), 'error');
      }
      return;
    }
    if (token !== readToken) { Camera.stop(els.video); return; }
    els.cameraPanel.hidden = false;
    els.startCamera.hidden = true;
    els.torch.hidden = !info.torch;
    setStatus('Point the camera at a QR code.', 'info');
    // Device names are only listed after permission is given.
    cameraList = await Camera.cameras();
    cameraIndex = Math.max(0, cameraList.findIndex((d) => d.deviceId === info.deviceId));
    els.switchCamera.hidden = cameraList.length < 2;
    els.stopCamera.focus();
    scanFrames(token);
  }

  function wireCamera() {
    els.startCamera.addEventListener('click', () => startCamera());
    els.stopCamera.addEventListener('click', () => {
      readToken++;
      stopCamera();
      setStatus('Camera stopped.', 'info');
      els.startCamera.focus();
    });
    els.switchCamera.addEventListener('click', () => {
      if (cameraList.length < 2) return;
      cameraIndex = (cameraIndex + 1) % cameraList.length;
      startCamera({ deviceId: cameraList[cameraIndex].deviceId });
    });
    els.torch.addEventListener('click', async () => {
      try {
        await Camera.setTorch(!torchOn);
        torchOn = !torchOn;
        els.torch.setAttribute('aria-pressed', String(torchOn));
      } catch {
        els.torch.hidden = true;
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && Camera.active) {
        readToken++;
        stopCamera();
        setStatus('The camera was turned off while the page was hidden. Start it again when you’re ready.', 'info');
      }
    });
    window.addEventListener('pagehide', () => stopCamera());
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

    const message = (text, kind) => {
      const p = document.createElement('p');
      p.className = 'message';
      p.dataset.kind = kind;
      p.textContent = text;
      return p;
    };
    els.warnings.replaceChildren(
      ...view.warnings.map((w) => message(w, 'warn')),
      ...(view.notes || []).map((n) => message(n, 'info')),
    );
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
    if (view.ics) {
      actions.push(button('Download .ics', () => {
        const uid = (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`) + '@quick-qr';
        download(QrParse.icsFile(parsed, { uid, now: new Date() }), view.icsName, 'text/calendar;charset=utf-8');
        announce('Event downloaded');
      }));
    }
    if (view.vcf) {
      actions.push(button('Download .vcf', () => {
        download(view.vcf, view.vcfName, 'text/vcard;charset=utf-8');
        announce('Contact downloaded');
      }));
    }
    if (hooks.onCreateFrom) {
      // Switch to Create with the right tab and fields filled in (see app.js).
      actions.push(button('Create a code from this', () => hooks.onCreateFrom(parsed)));
    }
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
      startCamera: $('#startCamera'),
      cameraPanel: $('#cameraPanel'),
      video: $('#cameraVideo'),
      switchCamera: $('#switchCamera'),
      torch: $('#torchButton'),
      stopCamera: $('#stopCamera'),
    };
    els.modeRadios.forEach((r) => r.addEventListener('change', () => { if (r.checked) setMode(r.value); }));
    els.copyRaw.addEventListener('click', () => { if (current) copyText(current.text, 'Text'); });
    wireInputs();
    wireCamera();
    setMode(getMode(), { save: false });
  }

  return { init, setMode, getMode, readImage, showResult, setStatus, startCamera, stopCamera, NOT_FOUND };
})();
