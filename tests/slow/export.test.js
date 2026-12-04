// PDF exports read back after pdf.js renders them: shaped codes, a caption,
// and codes embedded as an image (gradients and logos). The quick case is in
// tests/unit/export.test.js.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { Render } = require('../helpers/app.js');
const { decodeBoth } = require('../helpers/pixels.js');
const { openPdf, pdfToPixels } = require('../helpers/pdf.js');
const Exporter = require(path.join(__dirname, '..', '..', 'assets', 'js', 'export.js'));

describe('PDF exports (full)', () => {
  const qr = Render.createQr('https://example.com/pdf-test', 'M');
  const payload = 'https://example.com/pdf-test';

  test('a flat code is vector shapes, a page the size of the code, and reads back with both readers', async () => {
    for (const style of [{}, { modules: 'connected', eyeFrame: 'circle', eyeBall: 'dot', fg: '#1a3d7c' }, { modules: 'rounded', transparent: true, eyeColor: '#444444' }]) {
      const vector = Render.vectorParts(qr, 512, style);
      assert.equal(vector.raster, false);
      const bytes = Exporter.pdf({ sizePt: 141.73, vector });
      assert.doesNotMatch(Buffer.from(bytes).toString('latin1'), /\/Image/);
      const info = await openPdf(bytes);
      assert.deepEqual([info.pages, Math.round(info.width * 100) / 100, Math.round(info.height * 100) / 100], [1, 141.73, 141.73]);
      assert.deepEqual(await decodeBoth(await pdfToPixels(bytes, 600)), { jsqr: payload, zxing: payload }, JSON.stringify(style));
    }
  });

  test('a caption goes under the code: the page grows, and the text is there', async () => {
    const bytes = Exporter.pdf({ sizePt: 144, vector: Render.vectorParts(qr, 512, {}), caption: 'Guest WiFi — Café' });
    const info = await openPdf(bytes);
    assert.ok(info.height > 144);
    assert.equal(info.text, 'Guest WiFi — Café');
    assert.deepEqual(await decodeBoth(await pdfToPixels(bytes, 600)), { jsqr: payload, zxing: payload });
    // Characters the standard font can't show become "?".
    assert.deepEqual(Exporter.winAnsi('a€✓'), [0x61, 0x80, 0x3f]);
  });

  test('gradients and logos are embedded as a high-resolution image, and read back', async () => {
    const c = createCanvas(60, 60);
    c.getContext('2d').fillRect(0, 0, 60, 60);
    const logoPng = c.toBuffer('image/png');
    const logo = { href: 'data:image/png;base64,' + logoPng.toString('base64'), image: await loadImage(logoPng), width: 60, height: 60, size: 0.2, pad: 'circle' };
    const H = Render.createQr(payload, 'H');
    for (const style of [{ gradient: { type: 'linear', to: '#555555', angle: 45 } }, { logo }]) {
      const q = style.logo ? H : qr;
      assert.equal(Render.vectorParts(q, 512, style).raster, true);
      const canvas = createCanvas(1, 1);
      Render.drawToCanvas(canvas, q, 1200, style);
      const jpeg = new Uint8Array(canvas.toBuffer('image/jpeg', 95));
      const bytes = Exporter.pdf({ sizePt: 200, image: { jpeg, width: 1200, height: 1200 } });
      assert.match(Buffer.from(bytes).toString('latin1'), /\/Subtype \/Image \/Width 1200 \/Height 1200 .*\/Filter \/DCTDecode/);
      assert.deepEqual(await decodeBoth(await pdfToPixels(bytes, 700)), { jsqr: payload, zxing: payload }, Object.keys(style)[0]);
    }
  });
});
