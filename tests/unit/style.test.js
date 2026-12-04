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
const { decodeBoth, svgToPixels } = require('../helpers/pixels.js');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
// Recorded from the drawing code before styles were added. Never regenerate it.
const RECORDED = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'default-style-output.json'), 'utf8'));

// The PNG is byte for byte what it was. The SVG has the same path, but its
// viewBox now lines its modules up with whole pixels, as the PNG does (dense
// codes at the smallest size didn't scan with the old one).
describe('the default style draws what it did before styles', () => {
  for (const c of RECORDED) {
    const name = `${c.payload.slice(0, 20)} ${c.ecl} ${c.size}px ${c.fg}/${c.bg}`;
    test(name, () => {
      const qr = Render.createQr(c.payload, c.ecl);
      const n = qr.getModuleCount();
      let d = '';
      for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) d += `M${col + 4} ${r + 4}h1v1h-1z`;
      for (const style of [{ fg: c.fg, bg: c.bg }, { ...Render.DEFAULT_STYLE, fg: c.fg, bg: c.bg }]) {
        const svg = Render.buildSvg(qr, c.size, style);
        assert.ok(svg.includes(`<path d="${d}" fill="${c.fg}"/>`), 'the same squares in the same order');
        assert.match(svg, /shape-rendering="crispEdges"/);
        if (c.box.even) {
          const [vx, , vw] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
          assert.ok(Math.abs(vw * c.box.module - c.size) < 1e-4, 'the viewBox spans the image in whole-pixel modules');
          assert.ok(Math.abs((4 - vx) * c.box.module - c.box.offset) < 1e-3, 'the code starts where the PNG has it');
        }
        const canvas = createCanvas(1, 1);
        assert.deepEqual({ ...Render.drawToCanvas(canvas, qr, c.size, style) }, c.box);
        const pixels = canvas.getContext('2d').getImageData(0, 0, c.size, c.size).data;
        assert.equal(sha(Buffer.from(pixels.buffer)), c.pixels, 'PNG pixels');
      }
      // The older (fg, bg) arguments still work.
      assert.equal(Render.buildSvg(qr, c.size, c.fg, c.bg), Render.buildSvg(qr, c.size, { fg: c.fg, bg: c.bg }));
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
      // The SVG lines up with the PNG's whole-pixel layout.
      const [vx, , vw] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
      assert.ok(Math.abs(vw * box.module - 300) < 1e-4);
      assert.ok(Math.abs((quiet - vx) * box.module - box.offset) < 1e-3);
      assert.ok(t > 0);
      const canvas = createCanvas(1, 1);
      assert.deepEqual({ ...Render.drawToCanvas(canvas, qr, 300, { quiet }) }, { ...box });
    }
    assert.equal(Render.sizeForModule(21, 3, 0), 128);
    assert.equal(Render.sizeForModule(177, 3, 0), 544); // 177 × 3 = 531 → 544
  });
});

describe('the plain SVG at the smallest allowed size', () => {
  test('dense default codes scan from the SVG with both readers (versions 13 to 40 used to fail with jsQR)', async () => {
    for (const len of [330, 800, 1300, 1700, 2000, 2331]) {
      const payload = 'https://example.com/?q=' + 'ab1'.repeat(len).slice(0, len - 23);
      const qr = Render.createQr(payload, 'M');
      const size = Render.sizeForModule(qr.getModuleCount());
      const d = await decodeBoth(svgToPixels(Render.buildSvg(qr, size, '#000000', '#ffffff'), size));
      assert.deepEqual(d, { jsqr: payload, zxing: payload }, `version ${Render.versionOf(qr.getModuleCount())} at ${size} px`);
    }
  });
});
