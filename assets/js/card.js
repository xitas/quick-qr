/* ============================================================
   Quick QR — card.js
   The printable WiFi card: sizes, page layout, the printed size of the
   code's modules, and the key for characters that are easy to confuse.
   Pure logic: no document, no window, so it runs in Node.
   Exposes: WifiCard
   ============================================================ */
var WifiCard = (() => {
  'use strict';

  // Card sizes in millimetres, and how big the code is on each.
  const SIZES = {
    business: { label: 'Business card (85 × 55 mm)', w: 85, h: 55, qr: 36 },
    a6: { label: 'A6 (105 × 148 mm)', w: 105, h: 148, qr: 74 },
    page: { label: 'Full page', w: null, h: null, qr: 140 },
    // Batch mode's print sheet: a code with its caption under it.
    label: { label: 'Label (50 × 60 mm)', w: 50, h: 60, qr: 44 },
  };

  const PAPERS = {
    a4: { label: 'A4', w: 210, h: 297, css: 'A4' },
    letter: { label: 'Letter', w: 215.9, h: 279.4, css: 'letter' },
  };

  // Most printers can't print right to the edge of a sheet.
  const SHEET_MARGIN = 6;

  // Modules smaller than this on paper are hard for phones to read.
  const MIN_MODULE_MM = 0.5;

  // Letter paper is used in the US, Canada, Mexico and a few other places.
  const LETTER_REGIONS = ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'GT', 'PR'];
  function defaultPaper(locale) {
    const region = (/[-_]([A-Za-z]{2})\b/.exec(String(locale || '')) || [])[1];
    return region && LETTER_REGIONS.includes(region.toUpperCase()) ? 'letter' : 'a4';
  }

  // How to lay out the print: the @page rule, card size and how many per page.
  //   size     'business' | 'a6' | 'page'
  //   paper    'a4' | 'letter' (used for the full page and for sheets)
  //   several  tile as many cards as fit on the paper, with cut lines
  function layout({ size = 'business', paper = 'a4', several = false } = {}) {
    const s = SIZES[size] || SIZES.business;
    const p = PAPERS[paper] || PAPERS.a4;
    if (size === 'page') {
      return { size, paper, several: false, cardW: p.w, cardH: p.h, qrMm: s.qr, cols: 1, rows: 1, perPage: 1,
        page: `size: ${p.css}; margin: 0` };
    }
    const fit = (paperMm, cardMm) => Math.max(0, Math.floor((paperMm - 2 * SHEET_MARGIN + 0.001) / cardMm));
    // Try the sheet upright and turned sideways, and use whichever fits more.
    const upright = { cols: fit(p.w, s.w), rows: fit(p.h, s.h), orientation: '' };
    const sideways = { cols: fit(p.h, s.w), rows: fit(p.w, s.h), orientation: ' landscape' };
    const best = sideways.cols * sideways.rows > upright.cols * upright.rows ? sideways : upright;
    const { cols, rows } = best;
    const canTile = cols * rows >= 2;
    if (several && canTile) {
      return { size, paper, several: true, cardW: s.w, cardH: s.h, qrMm: s.qr, cols, rows, perPage: cols * rows,
        page: `size: ${p.css}${best.orientation}; margin: ${SHEET_MARGIN}mm` };
    }
    // One card on a page of its own size (good for PDFs and card printers).
    return { size, paper, several: false, cardW: s.w, cardH: s.h, qrMm: s.qr, cols: 1, rows: 1, perPage: 1,
      page: `size: ${s.w}mm ${s.h}mm; margin: 0`, canTile, tileCount: cols * rows };
  }

  // The printed width of one module, in millimetres (the code has a 4-module
  // quiet zone on each side).
  const moduleMm = (qrMm, moduleCount) => qrMm / (moduleCount + 8);

  // Advice about the printed size. `scans` is whether the code, drawn at its
  // printed size, read back correctly.
  function sizeAdvice(qrMm, moduleCount, scans = true) {
    const mm = moduleMm(qrMm, moduleCount);
    const shown = mm.toFixed(2);
    if (!scans) {
      return { ok: false, mm, message: `The code didn’t scan at this printed size (${shown} mm per module). Choose a bigger card size.` };
    }
    if (mm < MIN_MODULE_MM) {
      return { ok: false, mm, message: `The code is small on this card (${shown} mm per module), so some phones may not scan it. Choose a bigger card size.` };
    }
    return { ok: true, mm, message: `Scans at this printed size (${shown} mm per module).` };
  }

  // Characters that look alike in many fonts, explained for whoever types
  // the password in, in the order they appear.
  const CONFUSABLE = {
    0: '0 = zero', O: 'O = capital o', o: 'o = small o',
    1: '1 = one', l: 'l = small L', I: 'I = capital i', '|': '| = vertical bar',
    5: '5 = five', S: 'S = capital s', 2: '2 = two', Z: 'Z = capital z', 8: '8 = eight', B: 'B = capital b',
  };
  // Only explain a character when one it can be mistaken for could also be meant.
  const GROUPS = [['0', 'O', 'o'], ['1', 'l', 'I', '|'], ['5', 'S'], ['2', 'Z'], ['8', 'B']];
  function confusables(password) {
    const seen = [];
    for (const ch of String(password || '')) {
      if (CONFUSABLE[ch] && !seen.includes(ch)) seen.push(ch);
    }
    return seen.filter((ch) => GROUPS.some((g) => g.includes(ch))).map((ch) => CONFUSABLE[ch]);
  }

  function securityLabel(security) {
    if (security === 'nopass') return 'None (open network)';
    if (security === 'WEP') return 'WEP';
    return 'WPA / WPA2 / WPA3';
  }

  // The card's look: the code's module and corner shapes, but always black on
  // white with the standard margin. No gradient, corner color or transparency,
  // and the logo only if the print check says it still scans (print.js).
  function cardStyle(style) {
    const s = style || {};
    return {
      fg: '#000000', bg: '#ffffff', quiet: 4,
      modules: s.modules, eyeFrame: s.eyeFrame, eyeBall: s.eyeBall,
    };
  }

  return { SIZES, PAPERS, SHEET_MARGIN, MIN_MODULE_MM, defaultPaper, layout, moduleMm, sizeAdvice, confusables, securityLabel, cardStyle };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = WifiCard;
