/* ============================================================
   Quick QR — jsqr-capture.js
   Keeps the source of the bundled jsQR library, so scan.js can run it in a
   Web Worker built from a Blob URL. A worker file can't be started from
   file://, and in Chromium a Blob worker can't importScripts a file://
   script either, so the worker gets jsQR's code as text instead.
   How: jsQR.js is a UMD bundle. This file defines a temporary AMD `define`
   just before jsQR.js runs; jsQR.js calls it with its factory, a
   self-contained function. The factory is kept, run once to create the
   page's own `jsQR`, and `define` is removed again.
   Must load right before assets/vendor/jsqr/jsQR.js.
   Exposes: JsqrCapture
   ============================================================ */
var JsqrCapture = (() => {
  'use strict';

  const capture = { factory: null };

  function define(deps, factory) {
    // Remove the loader first, so nothing else ever sees an AMD environment.
    if (window.define === define) delete window.define;
    capture.factory = factory;
    window.jsQR = factory();
  }
  define.amd = true;
  window.define = define;

  return capture;
})();
