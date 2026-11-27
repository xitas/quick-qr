/* ============================================================
   Quick QR — scan.js
   Reads QR codes from pixels. Uses the browser's built-in BarcodeDetector
   when it exists and supports QR codes (it is faster), and the bundled jsQR
   library (global `jsQR`) otherwise, or whenever the built-in reader finds
   nothing.
   decode() is pure: no document, no window, so it runs in Node.
   decodeCanvas() is the browser helper on top of it.
   Exposes: Scan
   ============================================================ */
var Scan = (() => {
  'use strict';

  // jsQR's time grows with the number of pixels, so large images are shrunk
  // to about this many pixels on the longest side before decoding.
  const MAX_SIDE = 600;

  // Decode RGBA pixels ({ data, width, height }, like ImageData).
  // Returns the text exactly as encoded (UTF-8 is decoded), or null if no
  // QR code is found. Light-on-dark codes are read too.
  function decode(imageData) {
    return read(imageData, 'attemptBoth');
  }

  function read(imageData, inversionAttempts) {
    if (typeof jsQR !== 'function' || !imageData) return null;
    const { data, width, height } = imageData;
    if (!(width > 0 && height > 0) || !data || data.length < width * height * 4) return null;
    const result = jsQR(data, width, height, { inversionAttempts });
    return result ? result.data : null;
  }

  // The built-in reader, or null. Checked once, since getSupportedFormats is async.
  let detector = null;
  function nativeDetector() {
    if (!detector) {
      detector = (async () => {
        if (typeof BarcodeDetector === 'undefined' || typeof BarcodeDetector.getSupportedFormats !== 'function') return null;
        try {
          const formats = await BarcodeDetector.getSupportedFormats();
          return formats.includes('qr_code') ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
        } catch {
          return null;
        }
      })();
    }
    return detector;
  }

  function newCanvas(width, height) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }

  const pixelsOf = (canvas) =>
    canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);

  // A smoothed, smaller copy, or null if the canvas is already small enough.
  function shrink(canvas, maxSide) {
    const longest = Math.max(canvas.width, canvas.height);
    if (longest <= maxSide) return null;
    const scale = maxSide / longest;
    const small = newCanvas(Math.max(1, Math.round(canvas.width * scale)), Math.max(1, Math.round(canvas.height * scale)));
    const ctx = small.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, small.width, small.height);
    return small;
  }

  // Read a QR code from a canvas. Resolves to the text, or null.
  // Pass { native: false } to skip the built-in reader.
  async function decodeCanvas(canvas, { native = true } = {}) {
    if (!canvas || !canvas.width || !canvas.height) return null;
    if (native) {
      const reader = await nativeDetector();
      if (reader) {
        try {
          const found = await reader.detect(canvas);
          const qr = found.find((c) => c.format === 'qr_code' && typeof c.rawValue === 'string');
          if (qr) return qr.rawValue;
        } catch { /* fall back to jsQR */ }
      }
    }
    // jsQR: a quick try on the shrunk copy, dark-on-light only, since that is
    // most codes. Very dense or light-on-dark codes then get the full size,
    // trying both polarities.
    const small = shrink(canvas, MAX_SIDE);
    if (small) {
      const text = read(pixelsOf(small), 'dontInvert');
      if (text !== null) return text;
    }
    return decode(pixelsOf(canvas));
  }

  return { MAX_SIDE, decode, decodeCanvas };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Scan;
