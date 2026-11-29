// Scan tests: build real codes with the app's code, draw them the way the app
// does, and read them back with two independent readers (jsQR and ZXing).
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { QrTypes, Render } = require('../helpers/app.js');
const { fakeCanvas, decodeBoth } = require('../helpers/pixels.js');
const { QZ, ECLS, CAPACITY, canvasPixels, svgPixels, assertScans, text, sizeSweep } = require('../helpers/scan-tools.js');
const recorded = require('../fixtures/recorded-payloads.json');

describe('every QR type scans (canvas and SVG, both readers)', () => {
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
    'WIFI:T:WPA;S:My\\;Net;P:p\\\\a\\:ss;;',
    'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nTEL;TYPE=CELL:+15551234567\r\nEND:VCARD',
  ];
  for (const ecl of ECLS) {
    test(`level ${ecl}`, async () => {
      for (const p of payloads) await assertScans(p, { ecl });
    });
  }
});

describe('text in several scripts scans as UTF-8', () => {
  const samples = {
    accents: 'Crème brûlée à la façon de Zoë — São Paulo, Ångström',
    emoji: 'QR 😀👍🏽🇵🇰 ✓ ★ family: 👨‍👩‍👧',
    urdu: 'اردو ایک خوبصورت زبان ہے۔ شکریہ!',
    chinese: '二维码生成器，完全在浏览器中运行。',
    japanese: 'こんにちは、カタカナ、漢字',
    cyrillic: 'Привет, мир! Ёжик',
    hindi: 'नमस्ते दुनिया',
    mixed: 'Hello سلام 你好 Привет 😀',
  };
  for (const [name, s] of Object.entries(samples)) {
    test(name, async () => {
      for (const ecl of ['L', 'H']) await assertScans(s, { ecl });
    });
  }
});

describe('colors', () => {
  test('dark colored foreground on a light background', async () => {
    await assertScans('https://example.com', { fg: '#1a3d7c', bg: '#fff5e0' });
  });

  test('light on dark (inverted) scans with readers that try inverting', async () => {
    await assertScans('https://example.com', { fg: '#ffffff', bg: '#000000' });
  });
});

describe('data near the maximum length', () => {
  for (const ecl of ECLS) {
    test(`level ${ecl}: ${CAPACITY[ecl]} bytes fit and scan; one more byte is refused`, async () => {
      const max = text(CAPACITY[ecl]);
      const qr = Render.createQr(max, ecl);
      assert.equal(qr.getModuleCount(), 177);
      assert.throws(() => Render.createQr(text(CAPACITY[ecl] + 1), ecl));
      // 4 px per module (sizes that divide evenly) so this checks the data, not the drawing.
      const size = (177 + QZ * 2) * 4;
      const canvas = await decodeBoth(canvasPixels(qr, size));
      assert.equal(canvas.zxing, max);
      assert.equal(canvas.jsqr, max);
      const svg = await decodeBoth(svgPixels(qr, size));
      assert.equal(svg.zxing, max);
      assert.equal(svg.jsqr, max);
    });
  }

  test('multi-byte text is limited by bytes, not characters', async () => {
    const zh = '码'.repeat(Math.floor(CAPACITY.L / 3)); // 3 bytes each in UTF-8
    const qr = Render.createQr(zh, 'L');
    assert.throws(() => Render.createQr(zh + '码', 'L'));
    const { zxing } = await decodeBoth(canvasPixels(qr, 740));
    assert.equal(zxing, zh);
  });
});

// A few sizes here; every slider step is in tests/slow (npm run test:slow).
sizeSweep('quick sample', [128, 160, 288, 512, 960, 1024], [20, 1200, CAPACITY.M]);

describe('history thumbnails', () => {
  test('a WiFi thumbnail saved without the password scans as the network without it', async () => {
    const payload = QrTypes.wifiPayload({ ssid: 'Home', security: 'WPA', password: 'hunter2pass', hidden: false }, { includePassword: false });
    const canvas = fakeCanvas();
    Render.drawToCanvas(canvas, Render.createQr(payload, 'M'), 128, '#000000', '#ffffff');
    const d = await decodeBoth({ data: canvas.data, width: 128, height: 128 });
    assert.equal(d.zxing, 'WIFI:T:WPA;S:Home;;');
    assert.equal(d.jsqr, 'WIFI:T:WPA;S:Home;;');
  });
});
