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

  /* ------------------------------------------------------------
   * Style: everything about how a code looks, in one object. The canvas and
   * the SVG are both drawn from it, so the PNG and the SVG always match.
   * Styles come from the page and from saved history (untrusted), so
   * normalizeStyle() keeps only known values and fills in the defaults.
   * ------------------------------------------------------------ */
  const DEFAULT_STYLE = Object.freeze({
    fg: '#000000',
    bg: '#ffffff',
    quiet: QUIET_ZONE,           // blank modules around the code
  });
  const MAX_QUIET = 8;

  const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

  function normalizeStyle(input) {
    const s = input && typeof input === 'object' ? input : {};
    const quiet = Number(s.quiet);
    return {
      fg: isHex(s.fg) ? s.fg.toLowerCase() : DEFAULT_STYLE.fg,
      bg: isHex(s.bg) ? s.bg.toLowerCase() : DEFAULT_STYLE.bg,
      quiet: Number.isInteger(quiet) && quiet >= 0 && quiet <= MAX_QUIET ? quiet : DEFAULT_STYLE.quiet,
    };
  }

  // The settings history saves: only those that differ from the default, and
  // never the colors (entries keep fg and bg separately, as they always have).
  function styleDiff(style) {
    const n = normalizeStyle(style);
    const diff = {};
    for (const key of Object.keys(DEFAULT_STYLE)) {
      if (key === 'fg' || key === 'bg') continue;
      if (JSON.stringify(n[key]) !== JSON.stringify(DEFAULT_STYLE[key])) diff[key] = n[key];
    }
    return diff;
  }

  // drawToCanvas and buildSvg take a style object, or (older callers) a
  // foreground and background color.
  const styleFrom = (style, bg) => normalizeStyle(typeof style === 'string' ? { fg: style, bg } : style);

  // Where modules go on a square image of `size` pixels.
  // Every module is a whole number of pixels, so all modules are the same width.
  // The leftover pixels go into the quiet zone, split evenly between the sides.
  // If even 1 px modules don't fit, modules are scaled with rounded edges instead
  // (even: false); such a code is far too dense to scan and the app warns about it.
  function layout(count, size, quiet = QUIET_ZONE) {
    const module = Math.floor(size / (count + quiet * 2));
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
  function sizeForModule(count, min = MIN_SCAN_MODULE, quiet = QUIET_ZONE) {
    const size = Math.max(MIN_SIZE, Math.ceil((min * (count + quiet * 2)) / SIZE_STEP) * SIZE_STEP);
    return size <= MAX_SIZE ? size : null;
  }

  /* ------------------------------------------------------------
   * The drawing plan: what to draw, in module units, with the quiet zone
   * included (the code starts at `quiet`). Both outputs follow it:
   * drawToCanvas paints it and buildSvg writes it out.
   *   background: a color, or null for none
   *   layers: [{ fill, cells, d }], painted in order
   *     fill:  { color }
   *     cells: [x, y] of whole 1×1 squares (crisp on the canvas)
   *     d:     extra SVG path data, in the same units
   * ------------------------------------------------------------ */
  function plan(qr, styleInput) {
    const style = normalizeStyle(styleInput);
    const count = qr.getModuleCount();
    const q = style.quiet;
    const cells = [];
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) cells.push([c + q, r + q]);
      }
    }
    return {
      style,
      count,
      quiet: q,
      total: count + q * 2,
      background: style.bg,
      layers: [{ fill: { color: style.fg }, cells, d: '' }],
    };
  }

  // Draw onto a canvas at the exact pixel size, using layout() above.
  // Returns the layout so callers can report the module size.
  function drawToCanvas(canvas, qr, size, styleOrFg, bg) {
    const p = plan(qr, styleFrom(styleOrFg, bg));
    const box = layout(p.count, size, p.quiet);
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (p.background) {
      ctx.fillStyle = p.background;
      ctx.fillRect(0, 0, size, size);
    }
    // Edges are rounded so that, in the uneven fallback, there are no hairline
    // gaps between modules. In the even case they are already whole pixels.
    // The plan counts from the quiet zone's corner; the layout from the code's.
    const edge = (i) => box.offset + Math.round((i - p.quiet) * box.module);
    for (const layer of p.layers) {
      ctx.fillStyle = layer.fill.color;
      for (const [x, y] of layer.cells) {
        const x0 = edge(x);
        const y0 = edge(y);
        ctx.fillRect(x0, y0, edge(x + 1) - x0, edge(y + 1) - y0);
      }
    }
    return box;
  }

  // Vector version: a <path> per layer in module units, scaled by the viewBox.
  function buildSvg(qr, size, styleOrFg, bg) {
    const p = plan(qr, styleFrom(styleOrFg, bg));
    const t = p.total;
    let body = p.background ? `<rect width="${t}" height="${t}" fill="${p.background}"/>` : '';
    for (const layer of p.layers) {
      let d = '';
      for (const [x, y] of layer.cells) d += `M${x} ${y}h1v1h-1z`;
      d += layer.d;
      if (d) body += `<path d="${d}" fill="${layer.fill.color}"/>`;
    }
    return `<?xml version="1.0" encoding="UTF-8"?>
` +
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${t} ${t}" shape-rendering="crispEdges">` +
      `${body}</svg>
`;
  }

  return {
    QUIET_ZONE, MAX_QUIET, MIN_SCAN_MODULE, SIZE_STEP, MIN_SIZE, MAX_SIZE, CAPACITY, DEFAULT_STYLE,
    setupLibrary, createQr, utf8Length, versionOf, capacity, tooMuchDataMessage,
    normalizeStyle, styleDiff, plan, layout, sizeForModule, drawToCanvas, buildSvg,
  };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Render;
