// Styles: drawing from one style object, and the default style staying exactly
// as it was before styles existed.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createCanvas } = require('@napi-rs/canvas');
const { Render } = require('../helpers/app.js');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
// Recorded from the drawing code before styles were added. Never regenerate it.
const RECORDED = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'default-style-output.json'), 'utf8'));

describe('the default style draws exactly what it did before styles', () => {
  for (const c of RECORDED) {
    const name = `${c.payload.slice(0, 20)} ${c.ecl} ${c.size}px ${c.fg}/${c.bg}`;
    test(name, () => {
      const qr = Render.createQr(c.payload, c.ecl);
      for (const style of [{ fg: c.fg, bg: c.bg }, { ...Render.DEFAULT_STYLE, fg: c.fg, bg: c.bg }]) {
        assert.equal(sha(Render.buildSvg(qr, c.size, style)), c.svg, 'SVG bytes');
        const canvas = createCanvas(1, 1);
        assert.deepEqual({ ...Render.drawToCanvas(canvas, qr, c.size, style) }, c.box);
        const pixels = canvas.getContext('2d').getImageData(0, 0, c.size, c.size).data;
        assert.equal(sha(Buffer.from(pixels.buffer)), c.pixels, 'PNG pixels');
      }
      // The older (fg, bg) arguments still work.
      assert.equal(sha(Render.buildSvg(qr, c.size, c.fg, c.bg)), c.svg);
    });
  }
});

describe('normalizeStyle', () => {
  test('fills in the defaults', () => {
    assert.deepEqual(Render.normalizeStyle(undefined), { ...Render.DEFAULT_STYLE });
    assert.deepEqual(Render.normalizeStyle({}), { ...Render.DEFAULT_STYLE });
  });

  test('keeps valid values and lowercases colors', () => {
    assert.deepEqual(Render.normalizeStyle({ fg: '#1A3D7C', bg: '#FFFFFF', quiet: 2 }),
      { ...Render.DEFAULT_STYLE, fg: '#1a3d7c', bg: '#ffffff', quiet: 2 });
  });

  test('treats saved styles as untrusted: anything unexpected falls back to the default', () => {
    const bad = [
      { fg: 'red', bg: '#fff', quiet: -1 },
      { fg: '#12345g', bg: 'url(javascript:x)', quiet: 9 },
      { fg: 42, bg: null, quiet: '4; drop' },
      { quiet: 2.5 },
      { quiet: Infinity },
    ];
    for (const s of bad) {
      const n = Render.normalizeStyle(s);
      assert.match(n.fg, /^#[0-9a-f]{6}$/);
      assert.match(n.bg, /^#[0-9a-f]{6}$/);
      assert.ok(Number.isInteger(n.quiet) && n.quiet >= 0 && n.quiet <= Render.MAX_QUIET);
    }
    assert.deepEqual(Render.normalizeStyle(bad[0]), { ...Render.DEFAULT_STYLE });
    // Prototype tricks don't leak in.
    const n = Render.normalizeStyle(JSON.parse('{"__proto__": {"fg": "#ff0000"}, "constructor": 1}'));
    assert.deepEqual(n, { ...Render.DEFAULT_STYLE });
  });
});

describe('the drawing plan', () => {
  test('both outputs follow it: the SVG has the plan’s cells and the canvas paints the same squares', () => {
    const qr = Render.createQr('https://example.com/plan', 'Q');
    const plan = Render.plan(qr, { fg: '#222222', bg: '#eeeeee', quiet: 4 });
    assert.equal(plan.total, plan.count + 8);
    const cells = plan.layers.flatMap((l) => l.cells);
    const svg = Render.buildSvg(qr, 512, plan.style);
    assert.equal(svg.match(/h1v1h-1z/g).length, cells.length);
    const canvas = createCanvas(1, 1);
    const box = Render.drawToCanvas(canvas, qr, 512, plan.style);
    const px = canvas.getContext('2d').getImageData(0, 0, 512, 512).data;
    for (const [x, y] of cells) {
      const cx = box.offset + (x - plan.quiet) * box.module + (box.module >> 1);
      const cy = box.offset + (y - plan.quiet) * box.module + (box.module >> 1);
      assert.equal(px[(cy * 512 + cx) * 4], 0x22, `${x},${y}`);
    }
  });

  test('the quiet zone setting changes the margin in both outputs', () => {
    const qr = Render.createQr('quiet', 'M'); // 21 modules
    for (const quiet of [0, 1, 4, 8]) {
      const svg = Render.buildSvg(qr, 300, { quiet });
      const t = 21 + quiet * 2;
      const box = Render.layout(21, 300, quiet);
      assert.equal(box.module, Math.floor(300 / t));
      if (quiet === 4) {
        assert.match(svg, new RegExp(`viewBox="0 0 ${t} ${t}"`)); // the default style, as always
      } else {
        // Styled: the SVG lines up with the PNG's whole-pixel layout.
        const [vx, , vw] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
        assert.ok(Math.abs(vw * box.module - 300) < 1e-4);
        assert.ok(Math.abs((quiet - vx) * box.module - box.offset) < 1e-3);
      }
      const canvas = createCanvas(1, 1);
      assert.deepEqual({ ...Render.drawToCanvas(canvas, qr, 300, { quiet }) }, { ...box });
    }
    assert.equal(Render.sizeForModule(21, 3, 0), 128);
    assert.equal(Render.sizeForModule(177, 3, 0), 544); // 177 × 3 = 531 → 544
  });
});
