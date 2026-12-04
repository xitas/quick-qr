// Scan tests: build real codes with the app's code, draw them the way the app
// does, and read them back with two independent readers (jsQR and ZXing).
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { QrTypes, Render } = require('../helpers/app.js');
const { fakeCanvas, decodeBoth } = require('../helpers/pixels.js');
const { ECLS, CAPACITY, canvasPixels, assertScans, text, sizeSweep } = require('../helpers/scan-tools.js');
const recorded = require('../fixtures/recorded-payloads.json');

// One recorded case of each type here; every case is in tests/slow/scan-samples.test.js.
describe('every QR type scans (canvas and SVG, both readers)', () => {
  const firstOfEach = recorded.cases.filter((x, i, all) => x.status === 'ok' && !x.renderError &&
    all.findIndex((y) => y.type === x.type && y.status === 'ok' && !y.renderError) === i);
  for (const c of firstOfEach) {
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
  // One level and payload here; all of them are in tests/slow/scan-samples.test.js.
  test('level H', async () => {
    await assertScans(payloads[1], { ecl: 'H' });
  });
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
  // The mixed sample here; each script on its own is in tests/slow/scan-samples.test.js.
  test('mixed', async () => {
    await assertScans(samples.mixed, { ecl: 'L' });
  });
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
  // Every level fits its maximum and refuses one byte more. Reading the
  // maximum back at each level is in tests/slow/scan-samples.test.js.
  test('the maximum fits at every level, and one more byte is refused', () => {
    for (const ecl of ECLS) {
      assert.equal(Render.createQr(text(CAPACITY[ecl]), ecl).getModuleCount(), 177);
      assert.throws(() => Render.createQr(text(CAPACITY[ecl] + 1), ecl));
    }
  });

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
