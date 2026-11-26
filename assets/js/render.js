/* ============================================================
   Quick QR — render.js
   Uses the bundled qrcode-generator library (global `qrcode`) only to compute
   the QR module grid. All drawing (canvas + SVG) is done here so colors,
   size and quiet zone are fully under our control.
   The matrix and SVG parts don't touch document or window; drawToCanvas
   only touches the canvas it is given.
   Exposes: Render
   ============================================================ */
var Render = (() => {
  'use strict';

  const QUIET_ZONE = 4;            // blank modules around the code (QR spec minimum)

  // True when the QR library loaded. Also switches it to UTF-8 encoding.
  function setupLibrary() {
    if (typeof qrcode !== 'function') return false;
    // Encode text as UTF-8 so accents, emoji and non-Latin scripts scan correctly.
    qrcode.stringToBytes = (s) => Array.from(new TextEncoder().encode(s));
    return true;
  }

  // Build the module matrix. typeNumber 0 = smallest version that fits.
  // Throws if the data is too long for any QR version.
  function createQr(payload, ecl) {
    const qr = qrcode(0, ecl);
    qr.addData(payload, 'Byte');
    qr.make();
    return qr;
  }

  // Draw onto a canvas at exact pixel size. Module edges are rounded to whole
  // pixels so there are no hairline gaps between modules at any size.
  function drawToCanvas(canvas, qr, size, fg, bg) {
    const count = qr.getModuleCount();
    const cell = size / (count + QUIET_ZONE * 2);
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = fg;
    for (let r = 0; r < count; r++) {
      const y0 = Math.round((r + QUIET_ZONE) * cell);
      const y1 = Math.round((r + QUIET_ZONE + 1) * cell);
      for (let c = 0; c < count; c++) {
        if (!qr.isDark(r, c)) continue;
        const x0 = Math.round((c + QUIET_ZONE) * cell);
        const x1 = Math.round((c + QUIET_ZONE + 1) * cell);
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
  }

  // Vector version: one <path> of 1×1 squares in module units, scaled by viewBox.
  function buildSvg(qr, size, fg, bg) {
    const count = qr.getModuleCount();
    const total = count + QUIET_ZONE * 2;
    let d = '';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) d += `M${c + QUIET_ZONE} ${r + QUIET_ZONE}h1v1h-1z`;
      }
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">` +
      `<rect width="${total}" height="${total}" fill="${bg}"/>` +
      `<path d="${d}" fill="${fg}"/></svg>\n`;
  }

  return { QUIET_ZONE, setupLibrary, createQr, drawToCanvas, buildSvg };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Render;
