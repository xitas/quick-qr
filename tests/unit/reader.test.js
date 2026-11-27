// Scan.decode: the app's own QR reader (bundled jsQR), tested in Node on
// codes the app builds and draws.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { QrTypes, Render, Scan, ROOT } = require('../helpers/app.js');
const { fakeCanvas } = require('../helpers/pixels.js');
const recorded = require('../fixtures/recorded-payloads.json');

function draw(payload, { ecl = 'M', size = 512, fg = '#000000', bg = '#ffffff' } = {}) {
  const canvas = fakeCanvas();
  Render.drawToCanvas(canvas, Render.createQr(payload, ecl), size, fg, bg);
  return { data: canvas.data, width: canvas.width, height: canvas.height };
}

function solid(width, height, [r, g, b]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; }
  return { data, width, height };
}

// Paint a black square over part of the code, away from the finder patterns.
function damage(img, fraction) {
  const side = Math.round(img.width * fraction);
  const start = Math.round(img.width * 0.45);
  for (let y = start; y < start + side; y++) {
    for (let x = start; x < start + side; x++) {
      const i = (y * img.width + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
    }
  }
  return img;
}

describe('every QR type', () => {
  for (const c of recorded.cases.filter((x) => x.status === 'ok' && !x.renderError)) {
    test(`${c.type}: ${c.label}`, () => {
      const { payload } = QrTypes.TYPES[c.type].build(c.fields);
      assert.equal(Scan.decode(draw(payload)), payload);
    });
  }
});

describe('every error correction level', () => {
  const payloads = [
    'https://example.com/menu?table=7',
    'WIFI:T:WPA;S:Caf\\;e;P:p\\:ss;;',
    'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nEND:VCARD',
  ];
  for (const ecl of ['L', 'M', 'Q', 'H']) {
    test(`level ${ecl}`, () => {
      for (const p of payloads) assert.equal(Scan.decode(draw(p, { ecl })), p);
    });
  }
});

describe('text comes back exactly as encoded (UTF-8)', () => {
  const samples = {
    accents: 'Crème brûlée à la façon de Zoë — São Paulo',
    emoji: 'QR 😀👍🏽🇵🇰 family: 👨‍👩‍👧',
    urdu: 'اردو ایک خوبصورت زبان ہے۔ شکریہ!',
    chinese: '二维码生成器，完全在浏览器中运行。',
    mixed: 'Hello سلام 你好 Привет 😀\r\nline two\ttab',
  };
  for (const [name, s] of Object.entries(samples)) {
    test(name, () => {
      const decoded = Scan.decode(draw(s));
      assert.equal(decoded, s);
      assert.equal(Buffer.from(decoded).equals(Buffer.from(s)), true);
    });
  }
});

describe('colors and size', () => {
  test('colored and light-on-dark codes', () => {
    const p = 'https://example.com';
    assert.equal(Scan.decode(draw(p, { fg: '#1a3d7c', bg: '#fff5e0' })), p);
    assert.equal(Scan.decode(draw(p, { fg: '#ffffff', bg: '#000000' })), p);
  });

  test('the smallest and largest sizes', () => {
    for (const size of [128, 1024]) assert.equal(Scan.decode(draw('size test', { size })), 'size test');
  });

  test('a dense code at the maximum length', () => {
    const p = 'x'.repeat(2331);
    assert.equal(Scan.decode(draw(p, { size: 740 })), p);
  });
});

describe('no code', () => {
  test('a blank white or black image', () => {
    assert.equal(Scan.decode(solid(300, 300, [255, 255, 255])), null);
    assert.equal(Scan.decode(solid(300, 300, [0, 0, 0])), null);
  });

  test('an image with no QR code (noise, stripes, a gradient)', () => {
    let seed = 1;
    const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const noise = solid(300, 300, [0, 0, 0]);
    for (let i = 0; i < noise.data.length; i += 4) noise.data[i] = noise.data[i + 1] = noise.data[i + 2] = rand() < 0.5 ? 0 : 255;
    assert.equal(Scan.decode(noise), null);

    const stripes = solid(300, 300, [255, 255, 255]);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 300; x++) if ((x >> 3) % 2) stripes.data.fill(0, (y * 300 + x) * 4, (y * 300 + x) * 4 + 3);
    assert.equal(Scan.decode(stripes), null);

    const gradient = solid(256, 256, [0, 0, 0]);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) gradient.data.fill(x, (y * 256 + x) * 4, (y * 256 + x) * 4 + 3);
    assert.equal(Scan.decode(gradient), null);
  });

  test('bad input returns null instead of throwing', () => {
    assert.equal(Scan.decode(null), null);
    assert.equal(Scan.decode(undefined), null);
    assert.equal(Scan.decode({ data: new Uint8ClampedArray(4), width: 0, height: 0 }), null);
    assert.equal(Scan.decode({ data: new Uint8ClampedArray(10), width: 100, height: 100 }), null);
    assert.equal(Scan.decode(solid(1, 1, [255, 255, 255])), null);
  });
});

describe('damaged codes', () => {
  const p = 'https://example.com/damage-test?id=12345';

  test('level H recovers a code with a block painted over it', () => {
    assert.equal(Scan.decode(damage(draw(p, { ecl: 'H' }), 0.2)), p);
  });

  test('the same damage is too much for level L (so the test damage is real)', () => {
    assert.equal(Scan.decode(damage(draw(p, { ecl: 'L' }), 0.2)), null);
  });
});

describe('the scan.js file itself', () => {
  test('decode() works without document or window', () => {
    const jsQR = require(path.join(ROOT, 'assets', 'vendor', 'jsqr', 'jsQR.js'));
    const context = vm.createContext({ jsQR }); // no document, window or module
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets', 'js', 'scan.js'), 'utf8'), context);
    assert.equal(context.Scan.decode(draw('pure')), 'pure');
  });

  test('without the jsQR library it returns null', () => {
    const context = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets', 'js', 'scan.js'), 'utf8'), context);
    assert.equal(context.Scan.decode(draw('no library')), null);
  });
});
