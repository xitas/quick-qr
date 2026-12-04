/* ============================================================
   Quick QR — batch-worker.js
   Builds Batch mode's files (PNG and SVG) and the ZIP off the page's main
   thread, so the page never freezes. Started by batch-view.js over http(s);
   pages opened from file:// can't start workers from files, so there the
   same work runs in the page, a few rows at a time.
   Messages in:  { rows, type, style, size, ecl, formats, logoBitmap }
   Messages out: { progress: [done, total] }, then { zip } or { error }
   ============================================================ */
/* global importScripts, Render, Batch */
importScripts('../vendor/qrcode-generator/qrcode.js', 'qr-types.js', 'render.js', 'export.js', 'batch.js');
Render.setupLibrary();

// A PNG of the code, drawn on a canvas that doesn't need a page.
async function makePng(qr, size, style) {
  const canvas = new OffscreenCanvas(size, size);
  Render.drawToCanvas(canvas, qr, size, style);
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

self.onmessage = async (e) => {
  const job = e.data;
  try {
    // The logo's picture comes as an ImageBitmap, which the canvas can draw.
    const style = job.style.logo ? { ...job.style, logo: { ...job.style.logo, image: job.logoBitmap } } : job.style;
    const zip = await Batch.buildZip({ ...job, style }, {
      makePng,
      onProgress: (done, total) => { if (done === total || done % 10 === 0) self.postMessage({ progress: [done, total] }); },
    });
    self.postMessage({ zip }, [zip.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err && err.message || err) });
  }
};
