/* ============================================================
   Quick QR — app.js
   Page UI: wires the form, type tabs, live preview, actions (download,
   copy) and the history list. Payloads, drawing, contrast and storage
   live in the files loaded before this one.
   Depends on: QrTypes, Render, Scan, Contrast, Store, Theme, Reader
   ============================================================ */
(() => {
  'use strict';

  /* ------------------------------------------------------------
   * 1. Config & small helpers
   * ------------------------------------------------------------ */
  const INPUT_DEBOUNCE_MS = 300;   // live preview delay while typing
  const HISTORY_IDLE_MS = 1500;    // wait this long after a valid render before saving to history
  const THUMB_SIZE = 128;          // history thumbnail resolution (shown at 64px)
  const CHECK_SETTLE_MS = 250;     // start the scan check once the preview has settled
  const LOGO_MAX_PX = 512;         // raster logos are redrawn at most this big

  const { TYPES } = QrTypes;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function debounce(fn, ms) {
    let timer;
    const debounced = (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
    debounced.cancel = () => clearTimeout(timer);
    return debounced;
  }

  /* ------------------------------------------------------------
   * 2. DOM references & app state
   * ------------------------------------------------------------ */
  const els = {
    tabs: $$('[role="tab"]'),
    panels: $$('[role="tabpanel"]'),
    form: $('#qrForm'),
    message: $('#formMessage'),
    fg: $('#fgColor'),
    bg: $('#bgColor'),
    fgValue: $('#fgValue'),
    bgValue: $('#bgValue'),
    contrast: $('#contrastWarning'),
    size: $('#sizeRange'),
    sizeOut: $('#sizeOutput'),
    eclRadios: $$('input[name="ecl"]'),
    eclDesc: $('#eclDesc'),
    tipWrap: $('.tip-wrap'),
    canvas: $('#qrCanvas'),
    empty: $('#previewEmpty'),
    emptyText: $('#previewEmptyText'),
    sizeNote: $('#sizeNote'),
    scanCheck: $('#scanCheck'),
    capacity: $('#capacity'),
    capacityBar: $('#capacityBar'),
    capacityText: $('#capacityText'),
    density: $('#densityWarning'),
    densityFix: $('#densityFix'),
    btnPng: $('#downloadPng'),
    btnSvg: $('#downloadSvg'),
    btnJpeg: $('#downloadJpeg'),
    btnWebp: $('#downloadWebp'),
    btnPdf: $('#downloadPdf'),
    btnCopySvg: $('#copySvg'),
    btnSave: $('#saveCode'),
    btnShare: $('#shareLink'),
    fileName: $('#fileName'),
    printSizeFields: $('#printSizeFields'),
    printSize: $('#printSize'),
    printUnit: $('#printUnit'),
    printDpi: $('#printDpi'),
    exportSizeNote: $('#exportSizeNote'),
    exportWarning: $('#exportWarning'),
    pdfCaption: $('#pdfCaption'),
    btnCopy: $('#copyImage'),
    status: $('#actionStatus'),
    historyList: $('#historyList'),
    historyEmpty: $('#historyEmpty'),
    historyNote: $('#historyNote'),
    rememberWifi: $('#rememberWifi'),
    printCard: $('#printCard'),
    clearHistory: $('#clearHistory'),
    themeSwitch: $('#themeSwitch'),
    wifiSecurity: $('#wifi-security'),
    wifiPassword: $('#wifi-password'),
    togglePassword: $('#togglePassword'),
    eyeColorOn: $('#eyeColorOn'),
    eyeColor: $('#eyeColor'),
    eyeColorValue: $('#eyeColorValue'),
    gradientFields: $('#gradientFields'),
    gradientTo: $('#gradientTo'),
    gradientToValue: $('#gradientToValue'),
    angleField: $('#angleField'),
    gradientAngle: $('#gradientAngle'),
    angleOutput: $('#angleOutput'),
    transparent: $('#transparentBg'),
    transparentNote: $('#transparentNote'),
    quiet: $('#quietRange'),
    quietOutput: $('#quietOutput'),
    quietWarning: $('#quietWarning'),
    previewFrame: $('.preview-frame'),
    logoDrop: $('#logoDrop'),
    logoThumb: $('#logoThumb'),
    logoChoose: $('#logoChoose'),
    logoRemove: $('#logoRemove'),
    logoFile: $('#logoFile'),
    logoMessage: $('#logoMessage'),
    logoOptions: $('#logoOptions'),
    logoSize: $('#logoSize'),
    logoSizeOutput: $('#logoSizeOutput'),
    logoSizeHelp: $('#logoSizeHelp'),
    scanFix: $('#scanFix'),
    presets: $('#presets'),
    logoWarning: $('#logoWarning'),
    eclL: $('#ecl-L'),
  };

  const state = {
    type: 'text',
    fg: '#000000',
    bg: '#ffffff',
    size: 512,
    ecl: 'M',
    look: {},        // style settings besides the colors (see Render.normalizeStyle)
    logo: null,      // the logo picture: { href, image, width, height }; kept only in this tab
    eclBeforeLogo: null, // the level the user had before a logo raised it to H
    fileNameEdited: false, // once the user types a file name, it's no longer filled in for them
    current: null,   // last valid render: { qr, payload, summary, fields, box }
    draftId: null,   // history entry being refined by the current edit streak
  };

  let libReady = false;

  // Everything about how the code looks, as one style object for Render.
  const currentStyle = () => Render.normalizeStyle({ ...state.look, fg: state.fg, bg: state.bg });

  /* ------------------------------------------------------------
   * 3. Color contrast warning
   * ------------------------------------------------------------ */
  // Every color the code paints is checked against the background.
  function updateContrastWarning() {
    els.contrast.textContent = Contrast.styleWarning(currentStyle());
  }

  /* ------------------------------------------------------------
   * 4. Form reading/writing & inline messages
   * ------------------------------------------------------------ */
  const panelFor = (type) => els.panels.find((p) => p.dataset.type === type);

  function readFields(type) {
    const fields = {};
    $$('[name]', panelFor(type)).forEach((el) => {
      fields[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    });
    return fields;
  }

  function writeFields(type, fields) {
    $$('[name]', panelFor(type)).forEach((el) => {
      if (el.type === 'checkbox') el.checked = !!fields[el.name];
      else if (fields[el.name] != null) el.value = fields[el.name];
      else if (el.tagName !== 'SELECT') el.value = '';
    });
    syncWifiSecurity();
    syncEvent();
  }

  function showFormMessage(res) {
    $$('[aria-invalid]', els.form).forEach((el) => {
      el.removeAttribute('aria-invalid');
      el.removeAttribute('aria-describedby');
    });

    // Only change the text when it changes, so screen readers announce it once
    // (the first message is already in index.html, so it shows before the scripts run).
    const say = (text) => { if (els.message.textContent !== text) els.message.textContent = text; };
    if (res.status === 'ok') {
      say(res.hint || '');
      els.message.dataset.kind = res.hint ? 'hint' : '';
      return;
    }
    say(res.message);
    els.message.dataset.kind = res.status === 'invalid' ? 'error' : 'info';

    const field = res.field && $(`[name="${res.field}"]`, panelFor(state.type));
    if (field && res.status === 'invalid') {
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', 'formMessage');
    }
  }

  // All-day events have no times. The time zone line names the user's zone and
  // its offset on the start date (it can change with daylight saving).
  function syncEvent() {
    const allDay = $('#event-allday').checked;
    $$('.event-time').forEach((el) => { el.hidden = allDay; });
    $$('.event-time input').forEach((el) => { el.disabled = allDay; });
    const zone = (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'your time zone';
    const date = $('#event-start-date').value;
    const at = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00`) : new Date();
    const mins = -at.getTimezoneOffset();
    const offset = `UTC${mins >= 0 ? '+' : '−'}${String(Math.floor(Math.abs(mins) / 60)).padStart(2, '0')}:${String(Math.abs(mins) % 60).padStart(2, '0')}`;
    $('#eventZone').textContent = allDay
      ? 'All-day events have no times, so they show on the same dates in every time zone.'
      : `Times are in your time zone, ${zone} (${offset}). The code stores them in UTC, so calendars show them at the right time anywhere.`;
  }

  // Password field is irrelevant for open networks.
  function syncWifiSecurity() {
    const open = els.wifiSecurity.value === 'nopass';
    els.wifiPassword.disabled = open;
    els.togglePassword.disabled = open;
  }

  /* ------------------------------------------------------------
   * 5. Live preview: validate → build → draw
   * ------------------------------------------------------------ */
  function setActionsEnabled(enabled) {
    [els.btnPng, els.btnJpeg, els.btnWebp, els.btnSvg, els.btnPdf, els.btnCopy, els.btnCopySvg, els.btnSave, els.btnShare].forEach((b) => { b.disabled = !enabled; });
  }

  function render({ fromHistory = false } = {}) {
    if (!libReady) return;
    // Whatever check is running is for the old drawing now.
    scanChecker.cancel();
    const fields = readFields(state.type);
    let res = TYPES[state.type].build(fields);
    let qr = null;

    if (res.status === 'ok') {
      try {
        qr = Render.createQr(res.payload, state.ecl);
      } catch {
        res = QrTypes.invalid(null, Render.tooMuchDataMessage(res.payload, state.ecl));
      }
    }

    showFormMessage(res);
    setActionsEnabled(!!qr);
    els.printCard.disabled = !(qr && state.type === 'wifi');
    els.canvas.hidden = !qr;
    els.empty.hidden = !!qr;

    if (!qr) {
      state.current = null;
      state.draftId = null;
      saveHistoryLater.cancel();
      els.emptyText.textContent = res.status === 'invalid'
        ? 'Fix the highlighted input to see your code'
        : 'Your QR code will appear here';
      els.sizeNote.textContent = '';
      els.capacity.hidden = true;
      setText(els.logoWarning, '');
      updateExport();
      showDensity(false);
      checkLater.cancel();
      showScanCheck(null);
      return;
    }

    const style = currentStyle();
    const box = Render.drawToCanvas(els.canvas, qr, state.size, style);
    els.canvas.classList.toggle('upscaled', state.size < 320);
    els.canvas.setAttribute('aria-label', `QR code for ${TYPES[state.type].label}: ${res.summary}`);
    const n = qr.getModuleCount();
    const perModule = box.even ? `${box.module} px per module` : 'modules under 1 px';
    els.sizeNote.textContent = `${state.size} × ${state.size} px · ${perModule}`;
    showCapacity(res.payload, n);
    setText(els.logoWarning, Render.logoWarning(style, n));
    showDensity(box.module < Render.MIN_SCAN_MODULE, Render.sizeForModule(n, Render.MIN_SCAN_MODULE, style.quiet));
    state.current = { qr, payload: res.payload, summary: res.summary, fields, box, style };
    if (!state.fileNameEdited) els.fileName.value = Exporter.defaultFileName(state.type, res.summary);
    updateExport();
    els.scanCheck.setAttribute('aria-busy', 'true');
    checkLater();

    if (!fromHistory) saveHistoryLater();
  }

  const renderDebounced = debounce(render, INPUT_DEBOUNCE_MS);

  // How full the code is at the current error correction level.
  function showCapacity(payload, count) {
    const { percent } = Render.capacity(payload, state.ecl);
    els.capacityBar.style.width = `${percent}%`;
    els.capacityText.textContent = `Using ${percent}% · version ${Render.versionOf(count)} · ${count} × ${count} modules`;
    els.capacity.hidden = false;
  }

  // Warn when modules come out too small to scan reliably, and offer the
  // smallest size that fixes it (fixSize is null if no allowed size does).
  function showDensity(tooDense, fixSize = null) {
    const text = tooDense
      ? 'This code is too dense for this size and may not scan. Use a larger size or less data.'
      : '';
    if (els.density.textContent !== text) els.density.textContent = text;
    els.densityFix.hidden = !(tooDense && fixSize);
    if (tooDense && fixSize) {
      els.densityFix.textContent = `Use ${fixSize} px`;
      els.densityFix.dataset.size = String(fixSize);
    }
  }

  /* ------------------------------------------------------------
   * 5b. Scan check: read the drawn code back and compare it with the payload.
   *     Runs after the preview settles, in a Web Worker (or in idle time if a
   *     worker can't start), so typing never stutters. It's advice only and
   *     never blocks a download.
   * ------------------------------------------------------------ */
  const scanDecoder = Scan.createBackgroundDecoder();
  let checksRun = 0;
  const scanChecker = Scan.createChecker(async ({ image, context }) => {
    checksRun++;
    els.scanCheck.dataset.runs = String(checksRun);
    const decoded = await scanDecoder.decode(image);
    return Scan.verdict({ ...context, decoded });
  });

  function startScanCheck() {
    const cur = state.current;
    if (!cur) return;
    // The pixels of the real output: the PNG at the chosen size and colors.
    let image = els.canvas.getContext('2d').getImageData(0, 0, els.canvas.width, els.canvas.height);
    // A transparent code is read as it would be on a light surface.
    if (cur.style.transparent) image = Scan.onWhite(image);
    const context = {
      payload: cur.payload,
      ...Contrast.styleFlags(cur.style),
      tooSmall: cur.box.module < Render.MIN_SCAN_MODULE,
      logo: cur.style.logo ? state.ecl : null,
    };
    els.scanCheck.dataset.engine = scanDecoder.engine;
    scanChecker.request({ image, context }, showScanCheck);
  }
  const checkLater = debounce(startScanCheck, CHECK_SETTLE_MS);

  // Only change the text when the result changes, so screen readers announce
  // it once rather than after every redraw.
  function showScanCheck(result) {
    els.scanCheck.removeAttribute('aria-busy');
    const text = result ? result.message : '';
    const kind = !result ? '' : result.status === 'ok' ? 'ok' : 'warn';
    if (els.scanCheck.textContent !== text) els.scanCheck.textContent = text;
    els.scanCheck.dataset.kind = kind;
    els.scanCheck.dataset.status = result ? result.status : '';
    els.scanCheck.dataset.reason = (result && result.reason) || '';
    // A logo that stops the code scanning: offer the fix.
    const fix = result && result.fix;
    els.scanFix.hidden = !fix;
    if (fix) {
      els.scanFix.textContent = fix === 'ecl-h' ? 'Use error correction H' : 'Make the logo smaller';
      els.scanFix.dataset.fix = fix;
    }
  }

  /* ------------------------------------------------------------
   * 6. Type tabs (click + arrow-key navigation)
   * ------------------------------------------------------------ */
  function selectType(type, { focus = false } = {}) {
    els.tabs.forEach((tab) => {
      const selected = tab.dataset.type === type;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focus) tab.focus();
      if (selected) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    els.panels.forEach((panel) => { panel.hidden = panel.dataset.type !== type; });
    state.type = type;
    state.draftId = null;
    state.fileNameEdited = false;
    renderDebounced.cancel();
    render();
  }

  els.tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => selectType(tab.dataset.type));
    tab.addEventListener('keydown', (e) => {
      const n = els.tabs.length;
      const next = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      selectType(els.tabs[next].dataset.type, { focus: true });
    });
  });

  /* ------------------------------------------------------------
   * 7. Customization controls (colors, size, error correction)
   * ------------------------------------------------------------ */
  const ECL_INFO = {
    L: 'Low: recovers about 7% damage. Smallest code, fine for screens.',
    M: 'Medium: recovers about 15% damage. A good default.',
    Q: 'Quartile: recovers about 25% damage. Good for print that may get scuffed.',
    H: 'High: recovers about 30% damage. Best for rough surfaces or a logo overlay.',
  };

  // Style choices are radio groups named after the style setting they hold.
  const STYLE_RADIOS = ['modules', 'eyeFrame', 'eyeBall'];
  const radiosNamed = (name) => $$(`input[type="radio"][name="${name}"]`);

  function readLook() {
    const look = { ...state.look };
    for (const name of STYLE_RADIOS) {
      const on = radiosNamed(name).find((r) => r.checked);
      if (on) look[name] = on.value;
    }
    // Only the centers that scan with the chosen frame are offered; if the one
    // picked isn't, the nearest one that is takes its place.
    const balls = Render.eyeBallsFor(look.eyeFrame);
    radiosNamed('eyeBall').forEach((r) => {
      const offered = balls.includes(r.value);
      r.disabled = !offered;
      // Hidden with its label, so no unlabeled radio is left for screen readers.
      r.hidden = !offered;
      r.nextElementSibling.hidden = !offered;
    });
    look.eyeBall = Render.normalizeStyle({ eyeFrame: look.eyeFrame, eyeBall: look.eyeBall }).eyeBall;
    radiosNamed('eyeBall').forEach((r) => { r.checked = r.value === look.eyeBall; });

    look.eyeColor = els.eyeColorOn.checked ? els.eyeColor.value : null;
    els.eyeColor.disabled = !els.eyeColorOn.checked;
    els.eyeColorValue.textContent = els.eyeColorOn.checked ? els.eyeColor.value : 'Foreground';

    // Fill: solid, or a gradient from the foreground to the second color.
    const fill = (radiosNamed('fill').find((r) => r.checked) || {}).value || 'solid';
    look.gradient = fill === 'solid' ? null
      : fill === 'radial' ? { type: 'radial', to: els.gradientTo.value }
        : { type: 'linear', to: els.gradientTo.value, angle: Number(els.gradientAngle.value) };
    els.gradientFields.hidden = fill === 'solid';
    els.angleField.hidden = fill !== 'linear';
    els.gradientToValue.textContent = els.gradientTo.value;
    els.angleOutput.textContent = `${els.gradientAngle.value}°`;

    look.transparent = els.transparent.checked;
    els.bg.disabled = look.transparent;
    look.quiet = Number(els.quiet.value);
    els.quietOutput.textContent = `${look.quiet} module${look.quiet === 1 ? '' : 's'}`;

    // Logo: the picture, its size (capped for the error correction level) and its pad.
    const ecl = checkedEcl();
    const cap = Render.maxLogoSize(ecl) * 100;
    if (cap && state.logo) {
      els.logoSize.max = String(cap);
      if (Number(els.logoSize.value) > cap) els.logoSize.value = String(cap);
    }
    const pad = (radiosNamed('logoPad').find((r) => r.checked) || {}).value || 'square';
    look.logo = state.logo ? { ...state.logo, size: Number(els.logoSize.value) / 100, pad } : null;
    els.logoSizeOutput.textContent = `${els.logoSize.value}%`;
    els.logoSizeHelp.textContent = cap ? `Of the code’s width. Up to ${cap}% at error correction ${ecl}, so the code still scans.` : '';
    // Low error correction can't make up for a logo at all.
    els.eclL.disabled = !!state.logo;
    return look;
  }

  /* ------------------------------------------------------------
   * Presets: a row of small examples. Each sets the whole look (colors,
   * shapes, gradient, margin) in one click; the logo stays as it is.
   * ------------------------------------------------------------ */
  const PRESET_THUMB = 88; // drawn at this size, shown at 44 px

  function buildPresets() {
    const sample = Render.createQr('https://example.com', 'M');
    els.presets.replaceChildren(...Render.PRESETS.map((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset';
      btn.dataset.preset = preset.id;
      btn.setAttribute('aria-pressed', 'false');
      const canvas = document.createElement('canvas');
      Render.drawToCanvas(canvas, sample, PRESET_THUMB, { ...preset.style, quiet: 1 });
      const img = document.createElement('img');
      img.src = canvas.toDataURL('image/png');
      img.alt = '';
      const name = document.createElement('span');
      name.textContent = preset.name;
      btn.append(img, name);
      btn.addEventListener('click', () => applyPreset(preset));
      return btn;
    }));
  }

  function applyPreset(preset) {
    const { fg, bg, logo: _logo, ...look } = preset.style;
    state.look = { ...look };
    writeLook(look);
    els.fg.value = fg;
    els.bg.value = bg;
    readCustomization();
    render();
    announce(`Style “${preset.name}” applied`);
  }

  // Mark the preset the current look matches, if any.
  function syncPresets() {
    const match = Render.presetOf(currentStyle());
    els.presets.querySelectorAll('.preset').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(!!match && btn.dataset.preset === match.id));
    });
  }

  function writeLook(look) {
    for (const name of STYLE_RADIOS) radiosNamed(name).forEach((r) => { r.checked = r.value === look[name]; });
    els.eyeColorOn.checked = !!look.eyeColor;
    if (look.eyeColor) els.eyeColor.value = look.eyeColor;
    const fill = look.gradient ? look.gradient.type : 'solid';
    radiosNamed('fill').forEach((r) => { r.checked = r.value === fill; });
    if (look.gradient) els.gradientTo.value = look.gradient.to;
    if (look.gradient && look.gradient.type === 'linear') els.gradientAngle.value = look.gradient.angle;
    els.transparent.checked = look.transparent;
    els.quiet.value = look.quiet;
  }

  const checkedEcl = () => (els.eclRadios.find((r) => r.checked) || {}).value || 'M';
  function setEcl(ecl) {
    els.eclRadios.forEach((r) => { r.checked = r.value === ecl; });
  }

  function readCustomization() {
    state.look = readLook();
    state.fg = els.fg.value;
    state.bg = els.bg.value;
    state.size = Number(els.size.value);
    state.ecl = (els.eclRadios.find((r) => r.checked) || {}).value || 'M';
    els.fgValue.textContent = state.fg;
    els.bgValue.textContent = state.bg;
    els.sizeOut.textContent = `${state.size} px`;
    els.eclDesc.textContent = ECL_INFO[state.ecl];
    updateContrastWarning();
    const style = currentStyle();
    setText(els.transparentNote, style.transparent ? 'Transparent codes need a light surface behind them to scan.' : '');
    setText(els.quietWarning, style.quiet < Render.QUIET_ZONE
      ? `Some scanners need a margin of ${Render.QUIET_ZONE} modules to find the code. With less, they may not read it.`
      : '');
    els.previewFrame.classList.toggle('transparent', style.transparent);
    syncPresets();
    BatchView.refresh();
  }

  // Only change a message when it changes, so screen readers announce it once.
  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  // `style` is a saved entry's style settings (untrusted); older entries have
  // none, so they load with the default look.
  function writeCustomization({ fg, bg, size, ecl, style }) {
    const { fg: _fg, bg: _bg, ...look } = Render.normalizeStyle(style);
    state.look = look;
    writeLook(look);
    els.fg.value = fg;
    els.bg.value = bg;
    els.size.value = size;
    els.eclRadios.forEach((r) => { r.checked = r.value === ecl; });
    readCustomization();
  }

  // Panel inputs are debounced (typing); appearance controls render immediately.
  function onFormChange(e) {
    if (e.target === els.logoFile) return; // handled by its own listener
    if (e.target.name === 'ecl' && state.logo) state.eclBeforeLogo = null;
    if (e.target === els.rememberWifi) {
      if (e.type === 'change') setRememberWifi(els.rememberWifi.checked);
      return;
    }
    if (e.target === els.wifiSecurity) syncWifiSecurity();
    if (e.target.closest('#panel-event')) syncEvent();
    // A pasted "latitude, longitude" pair fills both Location boxes.
    if ((e.target.id === 'geo-lat' || e.target.id === 'geo-lng') && e.type === 'input') {
      const pair = QrTypes.splitCoordinatePair(e.target.value);
      if (pair) {
        $('#geo-lat').value = pair.lat;
        $('#geo-lng').value = pair.lng;
      }
    }
    if (e.target.closest('[role="tabpanel"]')) {
      renderDebounced();
    } else {
      readCustomization();
      render();
    }
  }
  els.form.addEventListener('input', onFormChange);
  els.form.addEventListener('change', onFormChange);
  els.form.addEventListener('submit', (e) => e.preventDefault());

  // Turning the option off also removes passwords that are already saved.
  function setRememberWifi(on) {
    Store.setRememberWifiPasswords(on);
    if (on) {
      announce('WiFi passwords will be saved in history');
      return;
    }
    state.draftId = null;
    const removed = Store.removeSavedWifiPasswords(thumbFor);
    renderHistory();
    announce(removed ? 'Saved WiFi passwords were removed from history' : 'WiFi passwords won’t be saved in history');
  }

  els.densityFix.addEventListener('click', () => {
    const size = Number(els.densityFix.dataset.size);
    if (!size) return;
    els.size.value = size;
    readCustomization();
    render();
    // The button hides itself, so move focus to the size slider it changed.
    els.size.focus();
    announce(`Size set to ${size} px`);
  });

  els.togglePassword.addEventListener('click', () => {
    const show = els.wifiPassword.type === 'password';
    els.wifiPassword.type = show ? 'text' : 'password';
    els.togglePassword.textContent = show ? 'Hide' : 'Show';
    els.togglePassword.setAttribute('aria-pressed', String(show));
  });

  // Let keyboard users dismiss the tooltip with Escape (WCAG 1.4.13).
  els.tipWrap.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') els.tipWrap.classList.add('dismissed');
  });
  ['mouseleave', 'focusout'].forEach((evt) =>
    els.tipWrap.addEventListener(evt, () => els.tipWrap.classList.remove('dismissed')));

  /* ------------------------------------------------------------
   * 7b. Logo: add by choosing, dropping or pasting a file. The file is
   *     untrusted: its type is read from its bytes, SVGs are cleaned
   *     (Logo.clean) and only ever drawn as images, and raster pictures are
   *     redrawn as a PNG. The logo stays in this tab: it's never saved.
   * ------------------------------------------------------------ */
  const loadImage = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That image couldn’t be opened. Try another file.'));
    img.src = src;
  });

  async function readLogoFile(file) {
    if (file.size > Logo.MAX_FILE_BYTES) throw new Error('That file is over 5 MB. Use a smaller logo.');
    const kind = Logo.sniff(new Uint8Array(await file.slice(0, 2048).arrayBuffer()));
    if (!kind) throw new Error('Use a PNG, JPG, WebP or SVG image for the logo.');
    if (kind === 'svg') {
      const { svg, width, height } = Logo.clean(await file.text());
      const href = Logo.svgDataUrl(svg);
      return { href, image: await loadImage(href), width, height };
    }
    // One format for both downloads, at a sensible size, with no metadata kept.
    const url = URL.createObjectURL(file);
    let img;
    try { img = await loadImage(url); } finally { URL.revokeObjectURL(url); }
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('That image is empty.');
    const scale = Math.min(1, LOGO_MAX_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const href = canvas.toDataURL('image/png');
    return { href, image: await loadImage(href), width: canvas.width, height: canvas.height };
  }

  function logoNote(text, kind = 'ok') {
    els.logoMessage.textContent = text;
    els.logoMessage.dataset.kind = kind;
  }

  function showLogo() {
    const on = !!state.logo;
    els.logoThumb.hidden = !on;
    if (on) els.logoThumb.src = state.logo.href;
    else els.logoThumb.removeAttribute('src');
    els.logoRemove.hidden = !on;
    els.logoChoose.textContent = on ? 'Change logo' : 'Add logo';
    els.logoOptions.hidden = !on;
  }

  async function setLogo(file) {
    let logo;
    try {
      logo = await readLogoFile(file);
    } catch (err) {
      logoNote(err && err.message ? err.message : 'That logo couldn’t be used. Try another file.', 'error');
      return;
    }
    let note = 'Logo added.';
    // A logo covers modules, so the code needs the most error correction.
    // The user's own level comes back when the logo is removed.
    if (!state.logo) {
      const ecl = checkedEcl();
      state.eclBeforeLogo = ecl === 'H' ? null : ecl;
      els.logoSize.value = String(Render.DEFAULT_LOGO * 100);
      if (ecl !== 'H') {
        setEcl('H');
        note = `Logo added. Error correction is now H, so the code still scans with the logo. It goes back to ${ecl} when you remove the logo.`;
      }
    }
    state.logo = logo;
    showLogo();
    logoNote(note);
    readCustomization();
    render();
  }

  function removeLogo() {
    state.logo = null;
    showLogo();
    let note = 'Logo removed.';
    if (state.eclBeforeLogo) {
      setEcl(state.eclBeforeLogo);
      note = `Logo removed. Error correction is back to ${state.eclBeforeLogo}.`;
    }
    state.eclBeforeLogo = null;
    logoNote(note);
    readCustomization();
    render();
    els.logoChoose.focus();
  }

  const imageFile = (list) => Array.from(list || []).find((f) => f && (!f.type || /^image\//i.test(f.type))) || null;

  els.logoChoose.addEventListener('click', () => els.logoFile.click());
  els.logoFile.addEventListener('change', () => {
    const file = els.logoFile.files[0];
    els.logoFile.value = ''; // so choosing the same file again still works
    if (file) setLogo(file);
  });
  els.logoRemove.addEventListener('click', removeLogo);
  ['dragenter', 'dragover'].forEach((type) => els.logoDrop.addEventListener(type, (e) => {
    e.preventDefault();
    els.logoDrop.classList.add('dragging');
  }));
  ['dragleave', 'dragend'].forEach((type) => els.logoDrop.addEventListener(type, (e) => {
    if (!els.logoDrop.contains(e.relatedTarget)) els.logoDrop.classList.remove('dragging');
  }));
  els.logoDrop.addEventListener('drop', (e) => {
    e.preventDefault();
    els.logoDrop.classList.remove('dragging');
    const file = imageFile(e.dataTransfer && e.dataTransfer.files);
    if (file) setLogo(file);
    else logoNote('Drop an image file: PNG, JPG, WebP or SVG.', 'error');
  });
  // Pasting an image in Create mode adds it as the logo (pasting into a text
  // field still pastes text, as usual).
  document.addEventListener('paste', (e) => {
    if (document.documentElement.dataset.mode === 'read') return;
    if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    const data = e.clipboardData;
    const file = data && (imageFile(data.files) ||
      Array.from(data.items || []).filter((i) => i.kind === 'file').map((i) => i.getAsFile()).find(Boolean));
    if (!file) return;
    e.preventDefault();
    setLogo(file);
  });

  els.scanFix.addEventListener('click', () => {
    if (els.scanFix.dataset.fix === 'ecl-h') {
      setEcl('H');
      announce('Error correction set to H');
      readCustomization();
      render();
      $('#ecl-H').focus();
    } else {
      const smaller = Math.max(Render.MIN_LOGO * 100, Number(els.logoSize.value) - 2.5);
      els.logoSize.value = String(smaller);
      announce(`Logo size set to ${els.logoSize.value}%`);
      readCustomization();
      render();
      els.logoSize.focus();
    }
  });

  /* ------------------------------------------------------------
   * 8. Actions: download PNG / SVG, copy to clipboard
   * ------------------------------------------------------------ */
  let statusTimer;
  function announce(text, kind = 'ok') {
    els.status.textContent = text;
    els.status.dataset.kind = kind;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { els.status.textContent = ''; }, 3000);
  }

  // The file name from the name box, cleaned. With the box empty, a time
  // stamp in the user's local time, e.g. qr-text-2026-01-16-03-30-00.png
  function fileName(ext) {
    const typed = els.fileName.value.trim();
    if (typed) return `${Exporter.cleanFileName(typed)}.${ext}`;
    const d = new Date();
    const pad = (v) => String(v).padStart(2, '0');
    const stamp = [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate()),
      pad(d.getHours()), pad(d.getMinutes()), pad(d.getSeconds())].join('-');
    return `qr-${state.type}-${stamp}.${ext}`;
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

  const blobOf = (canvas, type, quality) => new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create image'))), type, quality);
  });
  const canvasBlob = () => blobOf(els.canvas, 'image/png');

  /* ------------------------------------------------------------
   * 8b. Export: the size (the size slider's pixels, or a print size at a
   *     resolution) and each format.
   * ------------------------------------------------------------ */
  const exportMode = () => ($('input[name="exportSize"]:checked') || {}).value || 'pixels';

  // { px, print } where print is Exporter.printSize(...) or null; or { error }.
  function exportSize() {
    if (exportMode() !== 'print') return { px: state.size, print: null };
    const print = Exporter.printSize(els.printSize.value, els.printUnit.value, els.printDpi.value);
    if (!print) return { error: 'Enter a width greater than 0.' };
    if (print.px > Exporter.MAX_PIXELS) return { error: `That’s ${print.px} px wide, more than ${Exporter.MAX_PIXELS} px. Choose a smaller size or a lower resolution.` };
    if (print.px < Exporter.MIN_PIXELS) return { error: `That’s only ${print.px} px wide. Choose a larger size or a higher resolution.` };
    return { px: print.px, print };
  }

  // The note under the size, the printed module size, and whether downloads can go ahead.
  function updateExport() {
    const print = exportMode() === 'print';
    els.printSizeFields.hidden = !print;
    const cur = state.current;
    const size = exportSize();
    let note = '';
    let warning = size.error || '';
    if (!size.error && cur) {
      const n = cur.qr.getModuleCount();
      const box = Render.layout(n, size.px, cur.style.quiet);
      if (print) {
        const mm = (size.print.mm * box.module) / size.px;
        const unit = els.printUnit.value === 'in' ? 'in' : 'cm';
        note = `${els.printSize.value} ${unit} at ${size.print.dpi} DPI: ${size.px} × ${size.px} px, ${mm.toFixed(2)} mm per module.`;
        if (mm < WifiCard.MIN_MODULE_MM) warning = `Modules are only ${mm.toFixed(2)} mm when printed this size, so some phones may not scan it. Print it larger or use less data.`;
      } else {
        note = `${size.px} × ${size.px} px (the size above).`;
      }
    }
    setText(els.exportSizeNote, note);
    setText(els.exportWarning, warning);
    setActionsEnabled(!!cur && !size.error);
  }

  // The code drawn at the export size (the preview itself when it's the same size).
  function exportCanvas(px, { fill = false } = {}) {
    const cur = state.current;
    let canvas = els.canvas;
    if (px !== state.size) {
      canvas = document.createElement('canvas');
      Render.drawToCanvas(canvas, cur.qr, px, cur.style);
    }
    if (!fill) return canvas;
    // JPEG has no transparency: put the code on its background color.
    const flat = document.createElement('canvas');
    flat.width = canvas.width;
    flat.height = canvas.height;
    const ctx = flat.getContext('2d');
    ctx.fillStyle = cur.style.bg;
    ctx.fillRect(0, 0, flat.width, flat.height);
    ctx.drawImage(canvas, 0, 0);
    return flat;
  }

  const physicalSize = (print) => (print ? `${+Number(els.printSize.value).toFixed(3)}${els.printUnit.value === 'in' ? 'in' : 'cm'}` : null);
  const svgText = (size) => Render.buildSvg(state.current.qr, size.px, state.current.style, { physical: physicalSize(size.print) });

  async function exportPng(size) {
    let blob = await blobOf(exportCanvas(size.px), 'image/png');
    // A print size: write its resolution into the file, so print programs use it.
    if (size.print) blob = new Blob([Exporter.pngWithDpi(new Uint8Array(await blob.arrayBuffer()), size.print.dpi)], { type: 'image/png' });
    return blob;
  }

  async function exportPdf(size) {
    const cur = state.current;
    // Points: a print size as is, otherwise the pixels at 96 per inch.
    const sizePt = size.print ? size.print.inches * 72 : size.px * 0.75;
    const caption = els.pdfCaption.value;
    const vector = Render.vectorParts(cur.qr, size.px, cur.style);
    if (!vector.raster) return new Blob([Exporter.pdf({ sizePt, vector, caption })], { type: 'application/pdf' });
    // Gradients and logos: a high-resolution picture of the code instead.
    const px = Math.min(Exporter.MAX_PIXELS, Math.max(size.px, 1200));
    const canvas = exportCanvas(px, { fill: true });
    const jpeg = new Uint8Array(await (await blobOf(canvas, 'image/jpeg', 0.95)).arrayBuffer());
    return new Blob([Exporter.pdf({ sizePt, image: { jpeg, width: canvas.width, height: canvas.height }, caption })], { type: 'application/pdf' });
  }

  const FORMATS = {
    png: { label: 'PNG', make: exportPng },
    jpeg: { label: 'JPEG', ext: 'jpg', make: async (size) => blobOf(exportCanvas(size.px, { fill: true }), 'image/jpeg', 0.92) },
    webp: {
      label: 'WebP',
      make: async (size) => {
        // 0.92: much faster than 1 (Firefox's encoder can take seconds there), and still crisp.
        const blob = await blobOf(exportCanvas(size.px), 'image/webp', 0.92);
        // Browsers that can't write WebP quietly give a PNG instead.
        if (blob.type !== 'image/webp') throw new Error('This browser can’t make WebP files. Use PNG instead.');
        return blob;
      },
    },
    svg: { label: 'SVG', make: async (size) => new Blob([svgText(size)], { type: 'image/svg+xml' }) },
    pdf: { label: 'PDF', make: exportPdf },
  };

  async function download(format) {
    if (!state.current) return;
    const size = exportSize();
    if (size.error) return;
    const f = FORMATS[format];
    try {
      downloadBlob(await f.make(size), fileName(f.ext || format));
      announce(`${f.label} downloaded`);
      commitHistory();
    } catch (err) {
      announce(err && /browser can/.test(err.message) ? err.message : `Couldn’t create the ${f.label}. Please try again.`, 'error');
    }
  }

  els.btnPng.addEventListener('click', () => download('png'));
  els.btnJpeg.addEventListener('click', () => download('jpeg'));
  els.btnWebp.addEventListener('click', () => download('webp'));
  els.btnSvg.addEventListener('click', () => download('svg'));
  els.btnPdf.addEventListener('click', () => download('pdf'));

  ['input', 'change'].forEach((type) => {
    [els.printSize, els.printUnit, els.printDpi].forEach((el) => el.addEventListener(type, updateExport));
    $$('input[name="exportSize"]').forEach((el) => el.addEventListener(type, updateExport));
  });
  // A name the user types (or clears) is kept until the type changes. An
  // empty box gives a time-stamped name.
  els.fileName.addEventListener('input', () => { state.fileNameEdited = true; });

  els.btnCopy.addEventListener('click', async () => {
    if (!state.current) return;
    if (!navigator.clipboard || !navigator.clipboard.write || typeof ClipboardItem === 'undefined') {
      announce('This browser can’t copy images. Use Download PNG instead.', 'error');
      return;
    }
    try {
      // Passing a Promise keeps Safari happy (it requires the write to start within the click).
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': canvasBlob() })]);
      announce('Copied to clipboard');
      commitHistory();
    } catch {
      announce('Couldn’t copy. Your browser may have blocked clipboard access.', 'error');
    }
  });

  els.btnCopySvg.addEventListener('click', async () => {
    if (!state.current) return;
    const size = exportSize();
    if (size.error) return;
    try {
      await navigator.clipboard.writeText(svgText(size));
      announce('SVG code copied');
      commitHistory();
    } catch {
      announce('Couldn’t copy. Your browser may have blocked clipboard access.', 'error');
    }
  });

  /* ------------------------------------------------------------
   * 9. Recent history (localStorage, last 10)
   *    A valid code is saved after a short idle period. While the user keeps
   *    editing the same code, the newest entry is updated in place (a "draft")
   *    instead of filling history with every keystroke. Switching type,
   *    clearing the input, downloading or copying starts a new entry.
   * ------------------------------------------------------------ */
  // Thumbnail for a history entry, in the entry's own colors and style.
  function thumbFor(payload, { fg, bg, ecl, style }) {
    const thumbCanvas = document.createElement('canvas');
    Render.drawToCanvas(thumbCanvas, Render.createQr(payload, ecl), THUMB_SIZE, { ...style, fg, bg });
    return thumbCanvas.toDataURL('image/png');
  }

  function saveHistoryNow() {
    const cur = state.current;
    if (!cur) return;

    const entry = Store.makeEntry({
      type: state.type,
      payload: cur.payload,
      summary: cur.summary,
      fields: cur.fields,
      fg: state.fg,
      bg: state.bg,
      size: state.size,
      ecl: state.ecl,
      style: Render.styleDiff(cur.style),
      logoOmitted: !!cur.style.logo,
    }, { rememberWifiPasswords: Store.rememberWifiPasswords(), thumbFor });

    const saved = Store.addToHistory(entry, state.draftId);
    state.draftId = entry.id;
    renderHistory(saved);
  }

  const saveHistoryLater = debounce(saveHistoryNow, HISTORY_IDLE_MS);

  // Save immediately and "lock" the entry so further edits start a new one.
  function commitHistory() {
    saveHistoryLater.cancel();
    saveHistoryNow();
    state.draftId = null;
  }

  function renderHistory(list = Store.loadHistory()) {
    const items = list.map((entry) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'history-item';
      btn.title = `${TYPES[entry.type].label}: ${entry.summary}`;
      btn.setAttribute('aria-label', `Load ${TYPES[entry.type].label} code: ${entry.summary}`);

      const img = document.createElement('img');
      img.src = entry.thumb;
      img.alt = '';
      img.width = 64;
      img.height = 64;

      const label = document.createElement('span');
      label.className = 'history-label';
      label.textContent = entry.summary;
      if (entry.logoOmitted) {
        const note = document.createElement('span');
        note.className = 'history-note';
        note.textContent = 'Logo not saved';
        label.append(note);
        btn.setAttribute('aria-label', `Load ${TYPES[entry.type].label} code: ${entry.summary} (logo not saved)`);
      }

      btn.append(img, label);
      btn.addEventListener('click', () => loadEntry(entry));
      li.append(btn);
      return li;
    });
    els.historyList.replaceChildren(...items);
    els.historyEmpty.hidden = list.length > 0;
    els.clearHistory.disabled = list.length === 0;
  }

  // Show a type's tab and panel without drawing yet (the caller fills the fields first).
  function showTab(type) {
    els.panels.forEach((panel) => { panel.hidden = panel.dataset.type !== type; });
    els.tabs.forEach((tab) => {
      const selected = tab.dataset.type === type;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    state.type = type;
    state.draftId = null;
  }

  function loadEntry(entry) {
    saveHistoryLater.cancel();
    showTab(entry.type);
    writeFields(entry.type, entry.fields || {});
    // Logos aren't saved. An entry made with one keeps the logo that's on now;
    // one made without a logo takes it off, so the code looks as it was.
    if (entry.logoOmitted) {
      if (!state.logo) logoNote('This code had a logo, which isn’t saved in history. Add it again to use it.', 'info');
    } else if (state.logo) {
      state.logo = null;
      state.eclBeforeLogo = null;
      showLogo();
      logoNote('');
    }
    writeCustomization(entry);
    renderDebounced.cancel();
    render({ fromHistory: true });
    announce('Loaded from history');

    // The password was left out of history: fill in the rest and ask for it.
    if (entry.type === 'wifi' && entry.fields.security !== 'nopass' && !entry.fields.password) {
      showFormMessage({ status: 'empty', field: 'password', message: 'The password wasn’t saved. Type it again.' });
      els.wifiPassword.focus();
    }
  }

  /* ------------------------------------------------------------
   * 9b. Saved codes (saved-view.js): the current code to save, and opening a
   *     saved one back into Create mode, logo and all.
   * ------------------------------------------------------------ */
  const SAVED_LOGO_PX = 256; // raster logos are kept at most this big

  async function currentCode() {
    const cur = state.current;
    if (!cur) return null;
    let logo = null;
    if (state.logo) {
      const { size, pad } = cur.style.logo;
      let { href, width, height } = state.logo;
      // Shrink large raster logos before they're stored.
      if (href.startsWith('data:image/png') && Math.max(width, height) > SAVED_LOGO_PX) {
        const scale = SAVED_LOGO_PX / Math.max(width, height);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(width * scale));
        c.height = Math.max(1, Math.round(height * scale));
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(state.logo.image, 0, 0, c.width, c.height);
        href = c.toDataURL('image/png');
        width = c.width;
        height = c.height;
      }
      logo = { href, width, height, size, pad };
    }
    return {
      type: state.type, fields: { ...cur.fields }, summary: cur.summary,
      fg: state.fg, bg: state.bg, size: state.size, ecl: state.ecl,
      style: Render.styleDiff(cur.style), logo,
    };
  }

  async function openRecord(record, {
    announcement = `Opened “${record.name}”`,
    passwordMessage = 'The password wasn’t saved. Type it again.',
    switchMode = true,
  } = {}) {
    if (switchMode) Reader.setMode('create');
    saveHistoryLater.cancel();
    showTab(record.type);
    writeFields(record.type, record.fields);
    // The saved logo, or none.
    if (record.logo) {
      try {
        const image = await loadImage(record.logo.href);
        state.logo = { href: record.logo.href, image, width: record.logo.width, height: record.logo.height };
        els.logoSize.value = String(record.logo.size * 100);
        radiosNamed('logoPad').forEach((r) => { r.checked = r.value === record.logo.pad; });
      } catch {
        state.logo = null;
      }
    } else {
      state.logo = null;
    }
    state.eclBeforeLogo = null;
    showLogo();
    logoNote('');
    writeCustomization({ fg: record.fg, bg: record.bg, size: record.size, ecl: record.ecl, style: record.style });
    renderDebounced.cancel();
    render({ fromHistory: true });
    announce(announcement);
    if (record.passwordOmitted) {
      showFormMessage({ status: 'empty', field: 'password', message: passwordMessage });
      if (Reader.getMode() === 'create') els.wifiPassword.focus();
    }
  }

  // From Read mode: make a code from what was read. The fields come from
  // QrParse, so building them gives the same payload. A WiFi password is filled
  // in, but history still leaves it out unless the user turned that option on.
  function createFrom(parsed) {
    Reader.setMode('create');
    saveHistoryLater.cancel();
    showTab(parsed.type);
    writeFields(parsed.type, parsed.fields);
    renderDebounced.cancel();
    render();
    const first = $('input:not([type="hidden"]):not(:disabled), textarea, select', panelFor(parsed.type));
    if (first) first.focus();
    announce('Filled in from the code you read');
  }

  els.clearHistory.addEventListener('click', () => {
    saveHistoryLater.cancel();
    Store.clearHistory();
    state.draftId = null;
    els.historyNote.textContent = '';
    renderHistory([]);
    announce('History cleared');
  });

  /* ------------------------------------------------------------
   * 10. Init
   * ------------------------------------------------------------ */
  libReady = Render.setupLibrary();
  if (!libReady) {
    els.emptyText.textContent = 'Couldn’t load the QR code library, so codes can’t be created. Reload the page to try again.';
    setActionsEnabled(false);
  }

  if (libReady) buildPresets();
  Theme.init(els.themeSwitch);
  Reader.init({ onCreateFrom: createFrom });
  // Batch mode uses Create mode's style, size and error correction.
  BatchView.init({ getLook: () => ({ style: currentStyle(), size: state.size, ecl: state.ecl }) });
  SavedView.init({ getCode: currentCode, openRecord, rememberWifi: () => Store.rememberWifiPasswords() });
  // Share links: the current code out, a shared code in (without a logo: links never carry one).
  ShareView.init({
    getCode: currentCode,
    getPng: () => (state.current ? canvasBlob() : Promise.resolve(null)),
    openCode: (code) => openRecord({ ...code, name: '', logo: null }, { announcement: 'Opened the shared code' }),
  });
  // The WiFi card uses the code as it is now (password included: the card is
  // for guests and is never saved).
  PrintCard.init({
    button: els.printCard,
    getWifi: () => (state.type === 'wifi' && state.current
      ? { fields: state.current.fields, payload: state.current.payload, ecl: state.ecl, style: state.current.style }
      : null),
  });

  // Passwords saved by older versions (or while the option was on) are removed
  // unless the user has chosen to keep them. This only happens once, so the
  // note only shows once.
  els.rememberWifi.checked = Store.rememberWifiPasswords();
  if (libReady && !els.rememberWifi.checked && Store.removeSavedWifiPasswords(thumbFor)) {
    els.historyNote.textContent = 'For your privacy, saved WiFi passwords were removed from history.';
  }

  readCustomization();
  syncWifiSecurity();
  syncEvent();
  renderHistory();
  render();

  // Offline use and updates: the service worker (over https or on localhost
  // only), and the code kept across the reload into a new version, which
  // comes back here without its WiFi password.
  PwaView.init({
    getCode: currentCode,
    openCode: (code, { passwordRemoved }) => openRecord({ ...code, name: '', passwordOmitted: passwordRemoved }, {
      announcement: 'Updated to the new version',
      passwordMessage: 'Type the WiFi password again.',
      switchMode: false,
    }),
    // The installed app's "New WiFi code" shortcut.
    newCode: (type) => {
      showTab(type);
      const first = $('input:not([type="hidden"]):not(:disabled), textarea, select', panelFor(type));
      if (first) first.focus();
    },
  });
})();
