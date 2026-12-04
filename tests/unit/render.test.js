'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { Resvg } = require('@resvg/resvg-js');
const { Render } = require('../helpers/app.js');
const { fakeCanvas } = require('../helpers/pixels.js');

const QZ = 4;
const SIZES = [];
for (let s = 128; s <= 1024; s += 32) SIZES.push(s);
const COUNTS = Array.from({ length: 40 }, (_, i) => 21 + i * 4); // versions 1–40

describe('library setup', () => {
  test('the bundled library loads and encodes text as UTF-8', () => {
    assert.equal(Render.QUIET_ZONE, QZ);
    assert.deepEqual(qrcode.stringToBytes('é😀'), [0xc3, 0xa9, 0xf0, 0x9f, 0x98, 0x80]);
  });

  test('picks the smallest version that fits', () => {
    assert.equal(Render.createQr('hi', 'L').getModuleCount(), 21);
    assert.equal(Render.createQr('x'.repeat(2953), 'L').getModuleCount(), 177);
  });

  test('too much data throws', () => {
    assert.throws(() => Render.createQr('x'.repeat(2954), 'L'));
    assert.throws(() => Render.createQr('x'.repeat(1274), 'H'));
  });
});

describe('SVG', () => {
  const qr = Render.createQr('https://example.com', 'M');
  const n = qr.getModuleCount();
  const svg = Render.buildSvg(qr, 300, '#112233', '#fedcba');

  test('is well-formed XML that an SVG renderer accepts', () => {
    assert.ok(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" '));
    assert.ok(svg.endsWith('</svg>\n'));
    // resvg uses a strict XML parser and throws on malformed markup.
    const img = new Resvg(svg).render();
    assert.equal(img.width, 300);
  });

  test('size, viewBox and the 4-module quiet zone', () => {
    const total = n + QZ * 2;
    // The viewBox lines the modules up with whole pixels, as in the PNG, and
    // the background covers all of it.
    const box = Render.layout(n, 300);
    const [vx, vy, vw, vh] = svg.match(/<svg [^>]*width="300" height="300" viewBox="([^"]+)"/)[1].split(' ').map(Number);
    assert.equal(vx, vy);
    assert.equal(vw, vh);
    assert.ok(Math.abs(vw * box.module - 300) < 1e-4);
    assert.ok(vx <= 0 && vx + vw >= total, 'the full quiet zone is inside the image');
    assert.match(svg, new RegExp(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#fedcba"/>`));
    const cells = [...svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map((m) => [Number(m[1]), Number(m[2])]);
    assert.ok(cells.length > 0);
    for (const [x, y] of cells) {
      assert.ok(x >= QZ && x < QZ + n && y >= QZ && y < QZ + n, `${x},${y} inside the code area`);
    }
  });

  test('draws exactly the dark modules in the foreground color', () => {
    let dark = 0;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) dark++;
    assert.equal(svg.match(/h1v1h-1z/g).length, dark);
    assert.match(svg, /<path d="[^"]+" fill="#112233"\/><\/svg>/);
    assert.match(svg, /shape-rendering="crispEdges"/);
  });

  test('stays vector at any size (the viewBox is in modules, not pixels)', () => {
    const big = Render.buildSvg(qr, 1000, '#000000', '#ffffff');
    const strip = (s) => s.replace(/width="\d+" height="\d+" viewBox="[^"]+"/, '').replace(/<rect [^>]+>/, '');
    assert.equal(strip(big), strip(svg)
      .replace(/#112233/, '#000000').replace(/#fedcba/, '#ffffff'));
  });
});

describe('layout (fixed bug: modules differed in width by a pixel)', () => {
  test('modules are whole pixels, the quiet zone is at least 4 modules and the size is exact', () => {
    for (const count of COUNTS) {
      for (const size of SIZES) {
        const box = Render.layout(count, size);
        const total = count + QZ * 2;
        if (size >= total) {
          assert.ok(box.even && Number.isInteger(box.module) && box.module >= 1, `${count}@${size}`);
          assert.equal(box.module, Math.floor(size / total));
          assert.ok(box.offset >= QZ * box.module, `quiet zone ${count}@${size}`);
          // The leftover is split evenly: the two sides differ by at most 1 px.
          const other = size - count * box.module - box.offset;
          assert.ok(other - box.offset === 0 || other - box.offset === 1, `${count}@${size}`);
        } else if (size >= count) {
          // Too small for a full quiet zone: keep 1 px modules, shrink the margin.
          assert.deepEqual({ ...box }, { module: 1, offset: Math.floor((size - count) / 2), even: true });
        } else {
          assert.equal(box.even, false);
          assert.ok(box.module < 1);
        }
      }
    }
  });

  test('every drawn module has the same width and height', () => {
    const qr = Render.createQr('https://example.com', 'M'); // 25 modules + 8 quiet = 33
    for (const size of SIZES.concat([500, 1000, 333])) {
      const canvas = fakeCanvas();
      const box = Render.drawToCanvas(canvas, qr, size, '#000000', '#ffffff');
      assert.equal(canvas.width, size);
      assert.equal(canvas.height, size);
      const modules = canvas.rects.slice(1);
      assert.deepEqual([...new Set(modules.map((r) => r[2]))], [box.module], `size ${size}`);
      assert.deepEqual([...new Set(modules.map((r) => r[3]))], [box.module], `size ${size}`);
      for (const [x, y] of modules) {
        assert.equal((x - box.offset) % box.module, 0);
        assert.equal((y - box.offset) % box.module, 0);
      }
    }
  });

  test('fills the background, then dark modules, inside the quiet zone', () => {
    const qr = Render.createQr('hello', 'M'); // 21 modules
    const canvas = fakeCanvas();
    const box = Render.drawToCanvas(canvas, qr, 300, '#000000', '#ffffff');
    assert.deepEqual({ ...box }, { module: 10, offset: 45, even: true }); // (300 - 210) / 2
    assert.deepEqual(canvas.rects[0], [0, 0, 300, 300, '#ffffff']);
    for (const [x, y, w, h, color] of canvas.rects.slice(1)) {
      assert.equal(color, '#000000');
      assert.ok(x >= 45 && y >= 45 && x + w <= 255 && y + h <= 255);
    }
  });

  test('codes too dense for 1 px modules still fill the image without gaps', () => {
    const qr = Render.createQr('x'.repeat(2331), 'M'); // 177 modules at 128 px
    const canvas = fakeCanvas();
    const box = Render.drawToCanvas(canvas, qr, 128, '#000000', '#ffffff');
    assert.equal(box.even, false);
    for (const [x, y, w, h] of canvas.rects.slice(1)) {
      assert.ok(Number.isInteger(x) && Number.isInteger(y) && x + w <= 128 && y + h <= 128);
    }
  });
});

describe('density', () => {
  test('sizeForModule gives the smallest slider size with modules of 3 px or more', () => {
    assert.equal(Render.MIN_SCAN_MODULE, 3);
    for (const count of COUNTS) {
      const size = Render.sizeForModule(count);
      assert.ok(size % 32 === 0 && size >= 128 && size <= 1024, `${count}: ${size}`);
      assert.ok(Render.layout(count, size).module >= 3, `${count}: ${size}`);
      if (size > 128) assert.ok(Render.layout(count, size - 32).module < 3, `${count}: ${size} is the smallest`);
    }
    assert.equal(Render.sizeForModule(177), 576); // version 40: 185 × 3 = 555 → 576
    assert.equal(Render.sizeForModule(177, 6), null); // 1110 px is over the 1024 px maximum
  });
});

describe('capacity meter', () => {
  test('counts UTF-8 bytes against the level’s maximum', () => {
    assert.deepEqual({ ...Render.capacity('x'.repeat(2331), 'M') }, { bytes: 2331, max: 2331, percent: 100 });
    assert.deepEqual({ ...Render.capacity('😀', 'H') }, { bytes: 4, max: 1273, percent: 1 });
    assert.equal(Render.capacity('x'.repeat(1477), 'L').percent, 50);
    assert.equal(Render.capacity('x'.repeat(2950), 'L').percent, 99); // not full yet
    assert.equal(Render.capacity('', 'M').percent, 0);
  });

  test('version comes from the module count', () => {
    assert.equal(Render.versionOf(21), 1);
    assert.equal(Render.versionOf(45), 7);
    assert.equal(Render.versionOf(177), 40);
  });
});

describe('too much data (fixed bug: suggested a lower level even at L)', () => {
  test('at L it only suggests shortening, with roughly how many characters are over', () => {
    assert.equal(Render.tooMuchDataMessage('x'.repeat(3000), 'L'),
      'That’s too much data for one QR code. Shorten it by about 47 characters.');
    assert.equal(Render.tooMuchDataMessage('x'.repeat(2954), 'L'),
      'That’s too much data for one QR code. Shorten it by about 1 character.');
    // 3 bytes per character: 1000 × 3 = 3000 bytes, 47 over → about 16 characters.
    assert.equal(Render.tooMuchDataMessage('码'.repeat(1000), 'L'),
      'That’s too much data for one QR code. Shorten it by about 16 characters.');
    assert.doesNotMatch(Render.tooMuchDataMessage('x'.repeat(5000), 'L'), /error-correction/);
  });

  test('at higher levels it still suggests a lower level', () => {
    for (const ecl of ['M', 'Q', 'H']) {
      assert.equal(Render.tooMuchDataMessage('x'.repeat(3000), ecl),
        'That’s too much data for one QR code. Shorten it, or choose a lower error-correction level.');
    }
  });
});
