// Rendering PDFs to pixels with pdf.js (pdfjs-dist, a dev dependency), so
// exported PDFs can be read back with the QR readers.
'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createCanvas } = require('@napi-rs/canvas');

const PDFJS = path.dirname(require.resolve('pdfjs-dist/package.json'));
let lib = null;
const load = async () => {
  lib = lib || await import(pathToFileURL(path.join(PDFJS, 'legacy', 'build', 'pdf.mjs')).href);
  return lib;
};

// Open a PDF: { pages, page1: { width, height } in points, text } .
async function openPdf(bytes) {
  const pdfjs = await load();
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: path.join(PDFJS, 'standard_fonts').split(path.sep).join('/') + '/',
    isEvalSupported: false,
    verbosity: 0,
  }).promise;
  const page = await doc.getPage(1);
  const { width, height } = page.getViewport({ scale: 1 });
  const text = (await page.getTextContent()).items.map((i) => i.str).join(' ');
  return { doc, page, pages: doc.numPages, width, height, text };
}

// The first page as RGBA pixels, `widthPx` wide (white behind it).
async function pdfToPixels(bytes, widthPx) {
  const { page, doc } = await openPdf(bytes);
  const viewport = page.getViewport({ scale: widthPx / page.getViewport({ scale: 1 }).width });
  const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport }).promise;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (doc.loadingTask) await doc.loadingTask.destroy();
  return { data: img.data, width: canvas.width, height: canvas.height };
}

module.exports = { openPdf, pdfToPixels };
