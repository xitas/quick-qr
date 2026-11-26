/* ============================================================
   Quick QR — render.js
   Uses the bundled qrcode-generator library (global `qrcode`) only to compute
   the QR module grid. All drawing (canvas + SVG) is done here so colors,
   size and quiet zone are fully under our control.
   The matrix, layout, capacity and SVG parts don't touch document or window;
   drawToCanvas only touches the canvas it is given.
   Exposes: Render
   ============================================================ */
var Render = (() => {
  'use strict';

  const QUIET_ZONE = 4;            // blank modules around the code (QR spec minimum)
  const MIN_SCAN_MODULE = 3;       // modules smaller than this many pixels may not scan
  const SIZE_STEP = 32;            // the size slider's step
  const MIN_SIZE = 128;            // the size slider's minimum
  const MAX_SIZE = 1024;           // the size slider's maximum

  // Most bytes each error correction level holds (version 40, byte mode).
  const CAPACITY = { L: 2953, M: 2331, Q: 1663, H: 1273 };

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

  const utf8Length = (s) => new TextEncoder().encode(s).length;
  const versionOf = (count) => (count - 17) / 4;

  // How full the code is at this error correction level, as a whole percent.
  // Never shows 100% unless it is completely full, or 0% when there is data.
  function capacity(payload, ecl) {
    const bytes = utf8Length(payload);
    const max = CAPACITY[ecl];
    let percent = Math.round((bytes / max) * 100);
    if (percent >= 100 && bytes < max) percent = 99;
    if (percent === 0 && bytes > 0) percent = 1;
    return { bytes, max, percent };
  }

  // Message for data that doesn't fit. At level L shortening is the only fix,
  // so say roughly how many characters are over.
  function tooMuchDataMessage(payload, ecl) {
    if (ecl !== 'L') {
      return 'That’s too much data for one QR code. Shorten it, or choose a lower error-correction level.';
    }
    const bytes = utf8Length(payload);
    const chars = Array.from(payload).length || 1;
    const over = Math.max(1, Math.ceil((bytes - CAPACITY.L) / (bytes / chars)));
    return `That’s too much data for one QR code. Shorten it by about ${over} character${over === 1 ? '' : 's'}.`;
  }

  // Where modules go on a square image of `size` pixels.
  // Every module is a whole number of pixels, so all modules are the same width.
  // The leftover pixels go into the quiet zone, split evenly between the sides.
  // If even 1 px modules don't fit, modules are scaled with rounded edges instead
  // (even: false); such a code is far too dense to scan and the app warns about it.
  function layout(count, size) {
    const module = Math.floor(size / (count + QUIET_ZONE * 2));
    if (module >= 1) {
      return { module, offset: Math.floor((size - count * module) / 2), even: true };
    }
    if (count <= size) {
      // Shrink the quiet zone rather than lose the even grid.
      return { module: 1, offset: Math.floor((size - count) / 2), even: true };
    }
    return { module: size / count, offset: 0, even: false };
  }

  // Smallest slider size that gives every module at least `min` pixels
  // with the full quiet zone, or null if no allowed size does.
  function sizeForModule(count, min = MIN_SCAN_MODULE) {
    const size = Math.max(MIN_SIZE, Math.ceil((min * (count + QUIET_ZONE * 2)) / SIZE_STEP) * SIZE_STEP);
    return size <= MAX_SIZE ? size : null;
  }

  // Draw onto a canvas at the exact pixel size, using layout() above.
  // Returns the layout so callers can report the module size.
  function drawToCanvas(canvas, qr, size, fg, bg) {
    const count = qr.getModuleCount();
    const box = layout(count, size);
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = fg;
    // Edges are rounded so that, in the uneven fallback, there are no hairline
    // gaps between modules. In the even case they are already whole pixels.
    const edge = (i) => box.offset + Math.round(i * box.module);
    for (let r = 0; r < count; r++) {
      const y0 = edge(r);
      const y1 = edge(r + 1);
      for (let c = 0; c < count; c++) {
        if (!qr.isDark(r, c)) continue;
        const x0 = edge(c);
        ctx.fillRect(x0, y0, edge(c + 1) - x0, y1 - y0);
      }
    }
    return box;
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

  return {
    QUIET_ZONE, MIN_SCAN_MODULE, SIZE_STEP, MIN_SIZE, MAX_SIZE, CAPACITY,
    setupLibrary, createQr, utf8Length, versionOf, capacity, tooMuchDataMessage,
    layout, sizeForModule, drawToCanvas, buildSvg,
  };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Render;
