// Shared by the quick scan tests (tests/unit) and the slow ones (tests/slow).
'use strict';

const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const { QrTypes, Render } = require('./app.js');
const { fakeCanvas, svgToPixels, decodeBoth, decodeZXing, decodeJsQR } = require('./pixels.js');

const QZ = Render.QUIET_ZONE;
const ECLS = ['L', 'M', 'Q', 'H'];
const ALL_SIZES = [];
for (let s = 128; s <= 1024; s += 32) ALL_SIZES.push(s); // every step the size slider allows
// Largest number of bytes each level fits (QR version 40, byte mode).
const CAPACITY = { L: 2953, M: 2331, Q: 1663, H: 1273 };

function canvasPixels(qr, size, fg = '#000000', bg = '#ffffff') {
  const canvas = fakeCanvas();
  Render.drawToCanvas(canvas, qr, size, fg, bg);
  return { data: canvas.data, width: canvas.width, height: canvas.height };
}
const svgPixels = (qr, size, fg = '#000000', bg = '#ffffff') => svgToPixels(Render.buildSvg(qr, size, fg, bg), size);

async function assertScans(payload, { ecl = 'M', size = 512, fg, bg, svg = true } = {}) {
  const qr = Render.createQr(payload, ecl);
  const fromCanvas = await decodeBoth(canvasPixels(qr, size, fg, bg));
  assert.equal(fromCanvas.zxing, payload, `ZXing, canvas, ${ecl}, ${size}px`);
  assert.equal(fromCanvas.jsqr, payload, `jsQR, canvas, ${ecl}, ${size}px`);
  if (svg) {
    const fromSvg = await decodeBoth(svgPixels(qr, size, fg, bg));
    assert.equal(fromSvg.zxing, payload, `ZXing, SVG, ${ecl}, ${size}px`);
    assert.equal(fromSvg.jsqr, payload, `jsQR, SVG, ${ecl}, ${size}px`);
  }
}

// Deterministic mixed text so codes aren't one repeated character.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 ./:-';
const text = (len) => Array.from({ length: len }, (_, i) => ALPHABET[(i * 7 + (i >> 3)) % ALPHABET.length]).join('');


// The size sweep: draw each length at each size, read it back with both
// readers, and check the rules about warnings. npm test runs a few sizes;
// npm run test:slow runs every slider step.
function sizeSweep(title, sizes, lengths) {
  describe(`size range: ${title}`, () => {
    // Lengths chosen to give small, medium, dense and maximum versions at level M.
    const results = [];

    before(async () => {
      for (const len of lengths) {
        const payload = text(len);
        const qr = Render.createQr(payload, 'M');
        const n = qr.getModuleCount();
        for (const size of sizes) {
          const canvas = fakeCanvas();
          const box = Render.drawToCanvas(canvas, qr, size, '#000000', '#ffffff');
          const px = { data: canvas.data, width: canvas.width, height: canvas.height };
          results.push({
            len, n, size, box,
            // The app shows the density warning exactly when this is true.
            warned: box.module < Render.MIN_SCAN_MODULE,
            zxing: (await decodeZXing(px)) === payload,
            jsqr: decodeJsQR(px) === payload,
          });
        }
      }
    });

    const describeFailures = (list) =>
      list.map((r) => `${r.len} chars (${r.n} modules) at ${r.size}px = ${r.box.even ? r.box.module : r.box.module.toFixed(2)} px/module`).join('\n');

    test('every code with modules of 1 px or more scans with both readers', () => {
      const failed = results.filter((r) => r.box.even && !(r.zxing && r.jsqr));
      assert.equal(failed.length, 0, describeFailures(failed));
    });

    test('every code the app does not warn about scans with both readers', () => {
      const failed = results.filter((r) => !r.warned && !(r.zxing && r.jsqr));
      assert.equal(failed.length, 0, describeFailures(failed));
    });

    test('every code that does not scan gets the density warning', () => {
      const failed = results.filter((r) => !(r.zxing && r.jsqr) && !r.warned);
      assert.equal(failed.length, 0, 'Unscannable with no warning:\n' + describeFailures(failed));
      // The only failures left are modules under 1 px, which can't be drawn evenly at all.
      for (const r of results.filter((x) => !(x.zxing && x.jsqr))) assert.equal(r.box.even, false, describeFailures([r]));
    });

    test('the sizes that used to fail with jsQR now scan with both readers', async () => {
      // 1200 chars at 288 px (2 px modules) and the maximum length at 960 px (5 px modules).
      for (const [len, size] of [[1200, 288], [CAPACITY.M, 960], [500, 352], [CAPACITY.M, 400], [1200, 800]]) {
        const payload = text(len);
        const d = await decodeBoth(canvasPixels(Render.createQr(payload, 'M'), size));
        assert.equal(d.jsqr, payload, `jsQR ${len}@${size}`);
        assert.equal(d.zxing, payload, `ZXing ${len}@${size}`);
      }
    });

    test('the suggested size fixes the warning and scans', async () => {
      for (const len of [500, 1200, CAPACITY.M]) {
        const payload = text(len);
        const qr = Render.createQr(payload, 'M');
        const size = Render.sizeForModule(qr.getModuleCount());
        assert.ok(Render.layout(qr.getModuleCount(), size).module >= 3);
        // Both the PNG and the SVG (the SVG lines its modules up with whole pixels too).
        await assertScans(payload, { size });
      }
    });

    test('canvas and SVG both scan at the smallest and largest sizes', async () => {
      for (const size of [128, 1024]) await assertScans('https://example.com/size-check', { size });
    });
  });
}

module.exports = { QZ, ECLS, ALL_SIZES, CAPACITY, canvasPixels, svgPixels, assertScans, text, sizeSweep };
