/* ============================================================
   Quick QR — print.js
   Print WiFi card: a dialog with the card options and a preview, a scan check
   of the code at its real printed size, and printing with @media print and
   the browser's own Print dialog (which can also save as PDF).
   The card is always black on white, whatever the chosen colors or theme. It
   keeps the code's module and corner shapes, and its logo only if the code
   still scans with it at the printed size.
   It is built only to print, then removed: it is never saved anywhere.
   Network names and passwords are untrusted: they only go in with textContent.
   Depends on: WifiCard, Render, Scan
   Exposes: PrintCard
   ============================================================ */
var PrintCard = (() => {
  'use strict';

  const PX_PER_MM = 96 / 25.4;   // CSS pixels per millimetre
  const CHECK_DPI = 150;         // the scan check draws the code at this print resolution
  const $ = (sel) => document.querySelector(sel);
  let els = null;
  let getWifi = () => null;
  let current = null;            // { wifi, qr, look, logo, fontMm } while the dialog is open
  const MIN_FONT_MM = 1.8;       // text never gets smaller than this on a card

  const el = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  // One card. Sizes are in millimetres so it prints at its real size.
  function buildCard(wifi, qr, opts, lay, look) {
    const card = el('div', `wifi-card size-${lay.size}`);
    card.style.width = `${lay.cardW}mm`;
    card.style.height = `${lay.cardH}mm`;

    const code = el('div', 'wifi-card-qr');
    code.style.width = `${lay.qrMm}mm`;
    code.style.height = `${lay.qrMm}mm`;
    const img = el('img');
    img.alt = 'QR code to join the WiFi network';
    // Vector, black on white, so it prints sharp at any size.
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(Render.buildSvg(qr, 512, look));
    code.append(img);

    const text = el('div', 'wifi-card-text');
    text.append(el('p', 'wifi-card-kicker', 'WiFi'), el('p', 'wifi-card-ssid', wifi.fields.ssid));
    const details = el('dl', 'wifi-card-details');
    const secured = wifi.fields.security !== 'nopass';
    if (secured && opts.showPassword) {
      details.append(el('dt', '', 'Password'), el('dd', 'wifi-card-password', wifi.fields.password));
    }
    details.append(el('dt', '', 'Security'), el('dd', '', WifiCard.securityLabel(wifi.fields.security)));
    if (wifi.fields.hidden) details.append(el('dt', '', 'Network'), el('dd', '', 'Hidden (type the name to join)'));
    text.append(details);
    const key = secured && opts.showPassword ? WifiCard.confusables(wifi.fields.password) : [];
    if (key.length) text.append(el('p', 'wifi-card-key', key.join(' · ')));
    text.append(el('p', 'wifi-card-hint', 'Point your phone’s camera at the code to join.'));

    card.append(code, text);
    return card;
  }

  // Long network names or passwords: step the text down until the card's
  // content fits (the printed cards use the same size).
  function fitText(card) {
    const text = card.querySelector('.wifi-card-text');
    let size = parseFloat(getComputedStyle(card).fontSize) / PX_PER_MM;
    const overflows = () => card.scrollHeight > card.clientHeight + 1 || text.scrollWidth > text.clientWidth + 1;
    while (overflows() && size > MIN_FONT_MM) {
      size = Math.max(MIN_FONT_MM, size - 0.1);
      card.style.fontSize = `${size.toFixed(2)}mm`;
    }
    return card.style.fontSize ? size : null;
  }

  function options() {
    return {
      size: els.size.value,
      paper: els.paper.value,
      several: els.several.checked,
      showPassword: els.showPassword.checked,
    };
  }

  // Draw the code at its printed size and read it back like a phone would.
  function scansAt(lay, look) {
    const { qr, wifi } = current;
    const px = Math.round((lay.qrMm / 25.4) * CHECK_DPI);
    const canvas = document.createElement('canvas');
    const box = Render.drawToCanvas(canvas, qr, px, look);
    const verdict = Scan.check(canvas.getContext('2d').getImageData(0, 0, px, px), {
      payload: wifi.payload, tooSmall: box.module < Render.MIN_SCAN_MODULE,
    });
    return verdict.status === 'ok';
  }

  // The look for this card size: with the logo if the code still scans with
  // it when printed, otherwise without. Returns { look, advice, logoLeftOff }.
  function checkPrintedSize(lay) {
    const count = current.qr.getModuleCount();
    const plain = current.look;
    if (current.logo) {
      const withLogo = { ...plain, logo: current.logo };
      if (scansAt(lay, withLogo)) return { look: withLogo, advice: WifiCard.sizeAdvice(lay.qrMm, count, true), logoLeftOff: false };
      return { look: plain, advice: WifiCard.sizeAdvice(lay.qrMm, count, scansAt(lay, plain)), logoLeftOff: true };
    }
    return { look: plain, advice: WifiCard.sizeAdvice(lay.qrMm, count, scansAt(lay, plain)), logoLeftOff: false };
  }

  function update() {
    if (!current) return;
    const opts = options();
    const lay = WifiCard.layout(opts);
    els.paperField.hidden = !(opts.size === 'page' || opts.several);
    const single = WifiCard.layout({ ...opts, several: false });
    els.several.disabled = opts.size === 'page' || !single.canTile;
    if (els.several.disabled) els.several.checked = false;
    els.severalNote.textContent = opts.size === 'page'
      ? 'A full page is one card per sheet.'
      : single.canTile
        ? `${single.tileCount} cards fit on one ${WifiCard.PAPERS[opts.paper].label} sheet${opts.several ? ', with cut lines between them' : ''}.`
        : 'Only one card of this size fits on a sheet.';

    // Which look prints: checked first, because the logo may have to be left off.
    const { look, advice, logoLeftOff } = checkPrintedSize(lay);
    current.printLook = look;

    // The preview shows one card, scaled to fit the dialog.
    const card = buildCard(current.wifi, current.qr, opts, lay, look);
    const avail = Math.max(120, els.previewWrap.clientWidth - 2);
    const scale = Math.min(1, avail / (lay.cardW * PX_PER_MM), 420 / (lay.cardH * PX_PER_MM));
    card.style.transform = `scale(${scale})`;
    card.style.transformOrigin = 'top left';
    els.preview.replaceChildren(card);
    current.fontMm = fitText(card);
    els.preview.style.width = `${lay.cardW * PX_PER_MM * scale}px`;
    els.preview.style.height = `${lay.cardH * PX_PER_MM * scale}px`;

    els.check.textContent = advice.message + (logoLeftOff
      ? ' The logo is left off this card: at this size the code doesn’t scan with it.'
      : '');
    els.check.dataset.kind = advice.ok && !logoLeftOff ? 'ok' : 'warn';
  }

  function open() {
    const wifi = getWifi();
    if (!wifi) return;
    const style = Render.normalizeStyle(wifi.style);
    current = {
      wifi,
      qr: Render.createQr(wifi.payload, wifi.ecl || 'M'),
      look: WifiCard.cardStyle(style),
      logo: style.logo,
    };
    els.dialog.showModal();
    update();
  }

  function close() {
    current = null;
    els.preview.replaceChildren();
    if (els.dialog.open) els.dialog.close();
  }

  // Fill the print area, print, and remove it all again afterwards.
  function print() {
    if (!current) return;
    const opts = options();
    const lay = WifiCard.layout(opts);
    const sheet = el('div', `print-sheet${lay.several ? ' tiled' : ''}`);
    if (lay.several) {
      sheet.style.gridTemplateColumns = `repeat(${lay.cols}, ${lay.cardW}mm)`;
      sheet.style.gridAutoRows = `${lay.cardH}mm`;
    }
    for (let i = 0; i < lay.perPage; i++) {
      const card = buildCard(current.wifi, current.qr, opts, lay, current.printLook);
      if (lay.several) card.classList.add('cut');
      if (current.fontMm) card.style.fontSize = `${current.fontMm}mm`;
      sheet.append(card);
    }
    els.area.replaceChildren(sheet);
    els.pageStyle.textContent = `@page { ${lay.page}; }`;
    document.documentElement.classList.add('printing-card');
    window.print();
  }

  // Batch mode's print sheet: several codes per page (50 × 60 mm labels),
  // each with its caption, and cut lines between them. Uses the same printing
  // as the card. items: [{ src (an image URL), caption }]. Returns the layout.
  function printSheet(items, { paper = WifiCard.defaultPaper(navigator.language) } = {}) {
    const lay = WifiCard.layout({ size: 'label', paper, several: true });
    const sheets = [];
    for (let i = 0; i < items.length; i += lay.perPage) {
      const sheet = el('div', 'print-sheet tiled');
      sheet.style.gridTemplateColumns = `repeat(${lay.cols}, ${lay.cardW}mm)`;
      sheet.style.gridAutoRows = `${lay.cardH}mm`;
      for (const item of items.slice(i, i + lay.perPage)) {
        const tile = el('div', 'batch-tile cut');
        const img = el('img');
        img.alt = item.caption || '';
        img.src = item.src;
        img.style.width = `${lay.qrMm}mm`;
        img.style.height = `${lay.qrMm}mm`;
        tile.append(img);
        // Captions come from the user's file: only ever as text.
        if (item.caption) tile.append(el('p', 'batch-tile-caption', item.caption));
        sheet.append(tile);
      }
      sheets.push(sheet);
    }
    els.area.replaceChildren(...sheets);
    els.pageStyle.textContent = `@page { ${lay.page}; }`;
    document.documentElement.classList.add('printing-card');
    window.print();
    return { pages: sheets.length, perPage: lay.perPage, paper };
  }

  function cleanUp() {
    document.documentElement.classList.remove('printing-card');
    els.area.replaceChildren();
    els.pageStyle.textContent = '';
  }

  function init({ button, getWifi: get }) {
    getWifi = get;
    els = {
      button,
      dialog: $('#cardDialog'),
      size: $('#cardSize'),
      paper: $('#cardPaper'),
      paperField: $('#cardPaperField'),
      several: $('#cardSeveral'),
      severalNote: $('#cardSeveralNote'),
      showPassword: $('#cardShowPassword'),
      preview: $('#cardPreview'),
      previewWrap: $('#cardPreviewWrap'),
      check: $('#cardCheck'),
      print: $('#cardPrint'),
      area: $('#printArea'),
      pageStyle: $('#printPage'),
    };
    els.paper.value = WifiCard.defaultPaper(navigator.language);
    button.addEventListener('click', open);
    [els.size, els.paper, els.several, els.showPassword].forEach((c) => c.addEventListener('change', update));
    els.print.addEventListener('click', print);
    els.dialog.addEventListener('close', () => { current = null; els.preview.replaceChildren(); button.focus(); });
    window.addEventListener('afterprint', cleanUp);
  }

  return { init, open, close, print, printSheet, cleanUp };
})();
