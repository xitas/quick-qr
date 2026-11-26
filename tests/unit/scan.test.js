// Scan tests: build real codes with the app's code, draw them the way the app
// does, and read them back with two independent readers (jsQR and ZXing).
'use strict';

const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const { QrTypes, Render } = require('../helpers/app.js');
const { fakeCanvas, svgToPixels, decodeBoth, decodeZXing, decodeJsQR } = require('../helpers/pixels.js');
const recorded = require('../fixtures/recorded-payloads.json');

const QZ = Render.QUIET_ZONE;
const ECLS = ['L', 'M', 'Q', 'H'];
const SIZES = [];
for (let s = 128; s <= 1024; s += 32) SIZES.push(s); // every step the size slider allows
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

describe('the full size range, 128 to 1024 px', () => {
  // Lengths chosen to give small, medium, dense and maximum versions at level M.
  const LENGTHS = [20, 150, 500, 1200, CAPACITY.M];
  const results = [];

  before(async () => {
    for (const len of LENGTHS) {
      const payload = text(len);
      const qr = Render.createQr(payload, 'M');
      const n = qr.getModuleCount();
      for (const size of SIZES) {
        const px = canvasPixels(qr, size);
        results.push({
          len, n, size,
          cell: size / (n + QZ * 2),
          even: size % (n + QZ * 2) === 0,
          zxing: (await decodeZXing(px)) === payload,
          jsqr: decodeJsQR(px) === payload,
        });
      }
    }
  });

  const describeFailures = (list) =>
    list.map((r) => `${r.len} chars (${r.n} modules) at ${r.size}px = ${r.cell.toFixed(2)} px/module`).join('\n');

  test('ZXing reads every code whose modules are at least 2.5 px', () => {
    const failed = results.filter((r) => r.cell >= 2.5 && !r.zxing);
    assert.equal(failed.length, 0, describeFailures(failed));
  });

  test('both readers read small codes at every size', () => {
    const failed = results.filter((r) => r.len <= 150 && !(r.zxing && r.jsqr));
    assert.equal(failed.length, 0, describeFailures(failed));
  });

  test('canvas and SVG both scan at the smallest and largest sizes', async () => {
    for (const size of [128, 1024]) await assertScans('https://example.com/size-check', { size });
  });

  test('every size and length the app allows either scans or shows a warning', { todo: 'dense codes at small sizes have modules under ~1.5 px and the app gives no warning' }, () => {
    const failed = results.filter((r) => !r.zxing);
    assert.equal(failed.length, 0, 'Unscannable with no warning:\n' + describeFailures(failed));
  });

  test('jsQR reads dense codes at every size where modules are 2 px or more', { todo: 'uneven module widths (rounding) break jsQR on dense codes; even sizes scan fine' }, () => {
    const failed = results.filter((r) => r.cell >= 2 && !r.jsqr);
    assert.equal(failed.length, 0, describeFailures(failed));
  });

  test('sizes that divide evenly scan with both readers (shows the rounding is the cause)', async () => {
    const payload = text(CAPACITY.M);
    const qr = Render.createQr(payload, 'M');
    for (const k of [2, 3, 5]) {
      const d = await decodeBoth(canvasPixels(qr, (177 + QZ * 2) * k));
      assert.equal(d.jsqr, payload, `${k} px/module`);
      assert.equal(d.zxing, payload, `${k} px/module`);
    }
  });
});
