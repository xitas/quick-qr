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

  /* ------------------------------------------------------------
   * Scan check: does the drawn code read back as exactly its payload?
   * ------------------------------------------------------------ */

  // Pixels with transparency as they look on a white surface. Transparent
  // codes need a light surface to scan, and decoders read a transparent pixel
  // as black, so the scan check and the reader put them on white first.
  function onWhite({ data, width, height }) {
    const out = new Uint8ClampedArray(data.length);
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      out[i] = data[i] * a + 255 * (1 - a);
      out[i + 1] = data[i + 1] * a + 255 * (1 - a);
      out[i + 2] = data[i + 2] * a + 255 * (1 - a);
      out[i + 3] = 255;
    }
    return { data: out, width, height };
  }

  // Read like a typical phone scanner: dark-on-light only, no inverting.
  const readLikeAPhone = (imageData) => read(imageData, 'dontInvert');

  const REASONS = {
    inverted: 'light-on-dark colors',
    contrast: 'low contrast',
    module: 'modules too small',
    eyes: 'a corner frame and center that don’t match',
  };

  // The result to show. `decoded` is the text read back (null if none);
  // the flags describe the drawing, so a failure can name its likely reason.
  // `logo` is the error correction level when the code has a logo, so a failure
  // can suggest the fix: raise the level to H, or (at H) a smaller logo.
  function verdict({ decoded, payload, inverted = false, lowContrast = false, tooSmall = false, mixedEyes = false, logo = null }) {
    if (decoded === payload) return { status: 'ok', reason: null, message: 'Scans correctly' };
    if (typeof decoded === 'string') return { status: 'mismatch', reason: null, message: 'Reads as different text' };
    if (logo && !inverted && !lowContrast && !tooSmall) {
      const fix = logo === 'H' ? 'smaller-logo' : 'ecl-h';
      const advice = fix === 'ecl-h' ? 'Use error correction H' : 'Make the logo smaller';
      return { status: 'unreadable', reason: 'logo', fix, message: `Couldn’t read this code with the logo. ${advice}.` };
    }
    const reason = inverted ? 'inverted' : lowContrast ? 'contrast' : tooSmall ? 'module' : mixedEyes ? 'eyes' : null;
    return {
      status: 'unreadable',
      reason,
      message: reason ? `Couldn’t read this code. Likely reason: ${REASONS[reason]}.` : 'Couldn’t read this code.',
    };
  }

  // Decode the pixels and judge them in one step (pure, used by the tests and
  // by the main-thread fallback).
  const check = (imageData, context) => verdict({ ...context, decoded: readLikeAPhone(imageData) });

  // Runs one job at a time and keeps only the newest waiting job, so quick
  // changes never queue up. A result is delivered only if no newer request or
  // cancel() came after it, so a stale check can't overwrite a newer one.
  // `run(job)` returns a promise of the result.
  function createChecker(run) {
    let latest = 0;
    let running = false;
    let waiting = null;

    async function pump() {
      if (running || !waiting) return;
      const { id, job, done } = waiting;
      waiting = null;
      running = true;
      try {
        const result = await run(job);
        if (id === latest) done(result);
      } catch { /* a failed check shows nothing */ }
      running = false;
      pump();
    }

    return {
      request(job, done) {
        waiting = { id: ++latest, job, done };
        pump();
      },
      cancel() {
        latest++;
        waiting = null;
      },
      get busy() { return running || !!waiting; },
    };
  }

  // Source for the worker. With jsQR's factory source (see jsqr-capture.js)
  // it needs no files at all, so it also runs from file://; otherwise it
  // loads the script by URL.
  function workerSource(factorySource, scriptUrl) {
    const load = factorySource
      ? `self.jsQR = (${factorySource})();`
      : `importScripts(${JSON.stringify(String(scriptUrl))});`;
    return `${load}
self.onmessage = function (e) {
  var m = e.data, text = null;
  try {
    var r = self.jsQR(new Uint8ClampedArray(m.buffer), m.width, m.height, { inversionAttempts: 'dontInvert' });
    text = r ? r.data : null;
  } catch (err) { text = null; }
  self.postMessage({ id: m.id, text: text });
};
self.postMessage({ ready: true });
`;
  }

  // Decodes like readLikeAPhone(), off the main thread when it can: in a Web
  // Worker from a Blob URL, or, if a worker can't start, in idle time on the
  // main thread. `engine` says which one is in use.
  function createBackgroundDecoder() {
    let worker = null;
    let broken = false;
    let nextId = 0;
    const pending = new Map();

    const idle = (fn) => (typeof requestIdleCallback === 'function'
      ? requestIdleCallback(fn, { timeout: 1000 })
      : setTimeout(fn, 30));
    const onMain = (imageData) => new Promise((resolve) => idle(() => resolve(readLikeAPhone(imageData))));

    function fail() {
      broken = true;
      if (worker) worker.terminate();
      worker = null;
      for (const { imageData, resolve } of pending.values()) onMain(imageData).then(resolve);
      pending.clear();
    }

    function start() {
      if (worker || broken) return;
      try {
        const factory = typeof JsqrCapture !== 'undefined' && JsqrCapture.factory ? JsqrCapture.factory.toString() : null;
        const script = document.querySelector('script[src*="jsqr/jsQR.js"]');
        const url = URL.createObjectURL(new Blob([workerSource(factory, script && script.src)], { type: 'text/javascript' }));
        worker = new Worker(url);
        worker.onmessage = (e) => {
          if (e.data && e.data.ready) { URL.revokeObjectURL(url); return; }
          const job = pending.get(e.data.id);
          if (!job) return;
          pending.delete(e.data.id);
          job.resolve(e.data.text);
        };
        worker.onerror = (e) => { if (e.preventDefault) e.preventDefault(); fail(); };
      } catch {
        broken = true;
        worker = null;
      }
    }

    return {
      get engine() { start(); return worker ? 'worker' : 'idle'; },
      decode(imageData) {
        start();
        if (!worker) return onMain(imageData);
        return new Promise((resolve) => {
          const id = ++nextId;
          pending.set(id, { imageData, resolve });
          // Copied, not transferred, so the main thread can retry if the worker fails.
          worker.postMessage({ id, buffer: imageData.data.buffer, width: imageData.width, height: imageData.height });
        });
      },
    };
  }

  return {
    MAX_SIDE, decode, decodeCanvas,
    verdict, check, onWhite, createChecker, workerSource, createBackgroundDecoder,
  };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Scan;
