// The full scan samples (the quick cases are in tests/unit/scan.test.js):
// every recorded case of every type, every error correction level, text in
// each script, and the maximum length read back at every level. Each is drawn
// the way the app does and read back with jsQR and ZXing, canvas and SVG.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { QrTypes, Render } = require('../helpers/app.js');
const { decodeBoth } = require('../helpers/pixels.js');
const { QZ, ECLS, CAPACITY, canvasPixels, svgPixels, assertScans, text } = require('../helpers/scan-tools.js');
const recorded = require('../fixtures/recorded-payloads.json');

describe('every recorded case of every type scans', () => {
  for (const c of recorded.cases.filter((x) => x.status === 'ok' && !x.renderError)) {
    test(`${c.type}: ${c.label}`, async () => {
      const res = QrTypes.TYPES[c.type].build(c.fields);
      assert.equal(res.payload, c.payload);
      await assertScans(res.payload);
    });
  }
});

describe('every error correction level scans', () => {
  const payloads = [
    'https://example.com/some/path?with=query',
    'WIFI:T:WPA;S:My\;Net;P:p\\a\:ss;;',
    'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nTEL;TYPE=CELL:+15551234567\r\nEND:VCARD',
  ];
  for (const ecl of ECLS) {
    test(`level ${ecl}`, async () => {
      for (const p of payloads) await assertScans(p, { ecl });
    });
  }
});

describe('text in each script scans as UTF-8', () => {
  const samples = {
    accents: 'Crème brûlée à la façon de Zoë — São Paulo, Ångström',
    emoji: 'QR 😀👍🏽🇵🇰 ✓ ★ family: 👨‍👩‍👧',
    urdu: 'اردو ایک خوبصورت زبان ہے۔ شکریہ!',
    chinese: '二维码生成器，完全在浏览器中运行。',
    japanese: 'こんにちは、カタカナ、漢字',
    cyrillic: 'Привет, мир! Ёжик',
    hindi: 'नमस्ते दुनिया',
  };
  for (const [name, s] of Object.entries(samples)) {
    test(name, async () => {
      for (const ecl of ['L', 'H']) await assertScans(s, { ecl });
    });
  }
});

describe('the maximum length reads back at every level', () => {
  for (const ecl of ECLS) {
    test(`level ${ecl}: ${CAPACITY[ecl]} bytes`, async () => {
      const max = text(CAPACITY[ecl]);
      const qr = Render.createQr(max, ecl);
      // 4 px per module (sizes that divide evenly) so this checks the data, not the drawing.
      const size = (177 + QZ * 2) * 4;
      assert.deepEqual(await decodeBoth(canvasPixels(qr, size)), { jsqr: max, zxing: max });
      assert.deepEqual(await decodeBoth(svgPixels(qr, size)), { jsqr: max, zxing: max });
    });
  }
});
