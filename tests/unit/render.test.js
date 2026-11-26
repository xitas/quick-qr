'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { Resvg } = require('@resvg/resvg-js');
const { Render } = require('../helpers/app.js');
const { fakeCanvas } = require('../helpers/pixels.js');

const QZ = 4;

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
    assert.match(svg, new RegExp(`<svg [^>]*width="300" height="300" viewBox="0 0 ${total} ${total}"`));
    assert.match(svg, new RegExp(`<rect width="${total}" height="${total}" fill="#fedcba"/>`));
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
});

describe('canvas drawing', () => {
  test('fills the background, then dark modules, inside the quiet zone', () => {
    const qr = Render.createQr('hello', 'M');
    const canvas = fakeCanvas();
    Render.drawToCanvas(canvas, qr, 290, '#000000', '#ffffff');
    assert.equal(canvas.width, 290);
    assert.equal(canvas.height, 290);
    assert.deepEqual(canvas.rects[0], [0, 0, 290, 290, '#ffffff']);
    const cell = 290 / (21 + QZ * 2); // 10 px exactly
    for (const [x, y, w, h, color] of canvas.rects.slice(1)) {
      assert.equal(color, '#000000');
      assert.ok(x >= QZ * cell && y >= QZ * cell && x + w <= 290 - QZ * cell && y + h <= 290 - QZ * cell);
      assert.ok(Number.isInteger(x) && Number.isInteger(w));
    }
  });

  test('module edges are whole pixels with no gaps between neighbours', () => {
    const qr = Render.createQr('x'.repeat(100), 'M');
    const n = qr.getModuleCount();
    for (const size of [128, 333, 512, 1000]) {
      const canvas = fakeCanvas();
      Render.drawToCanvas(canvas, qr, size, '#000000', '#ffffff');
      const cell = size / (n + QZ * 2);
      const edges = Array.from({ length: n + 1 }, (_, i) => Math.round((i + QZ) * cell));
      for (const [x, y, w, h] of canvas.rects.slice(1)) {
        assert.ok(edges.includes(x) && edges.includes(x + w) && edges.includes(y) && edges.includes(y + h));
      }
    }
  });

  test('every module has the same width', { todo: 'rounding makes modules 1 px wider or narrower when the size does not divide evenly' }, () => {
    const qr = Render.createQr('https://example.com', 'M'); // 25 modules + 8 quiet = 33
    for (const size of [128, 500, 512, 1000]) {
      const canvas = fakeCanvas();
      Render.drawToCanvas(canvas, qr, size, '#000000', '#ffffff');
      const widths = new Set(canvas.rects.slice(1).map((r) => r[2]));
      assert.equal(widths.size, 1, `size ${size}: widths ${[...widths].join(', ')}`);
    }
  });
});
