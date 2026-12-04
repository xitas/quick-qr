// Module shapes: Square, Rounded, Dots and Connected, the same in the PNG and
// the SVG, with the function patterns kept square so codes still scan.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { Resvg } = require('@resvg/resvg-js');
const { Render } = require('../helpers/app.js');
const { pngPixels, svgPixels, wrongModules, differingShare, decodeOutputs, failedReads } = require('../helpers/style-tools.js');

const SHAPES = Render.MODULE_SHAPES;

describe('function patterns', () => {
  test('alignment pattern centers match the QR spec’s table', () => {
    const spec = { 1: [], 2: [6, 18], 7: [6, 22, 38], 14: [6, 26, 46, 66], 22: [6, 26, 50, 74, 98],
      32: [6, 34, 60, 86, 112, 138], 36: [6, 24, 50, 76, 102, 128, 154], 40: [6, 30, 58, 86, 114, 142, 170] };
    for (const [v, centers] of Object.entries(spec)) assert.deepEqual(Render.alignmentCenters(17 + 4 * v), centers, `version ${v}`);
  });

  test('the mask finds the real patterns in codes of every version', () => {
    for (let v = 1; v <= 40; v++) {
      // Fill each version with data so it is exactly that version.
      const len = [0, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560, 624, 666, 711, 779, 857, 911, 997, 1059, 1125, 1190, 1264, 1370, 1452, 1538, 1628, 1722, 1809, 1911, 1989, 2099, 2213, 2331][v];
      const qr = Render.createQr('x'.repeat(len), 'M');
      const n = qr.getModuleCount();
      assert.equal(n, 17 + 4 * v);
      const mask = Render.functionPatterns(n);
      const kind = (r, c) => mask[r * n + c];
      // Timing lines alternate dark and light.
      for (let i = 8; i < n - 8; i++) {
        if (kind(6, i) === Render.TIMING) assert.equal(qr.isDark(6, i), i % 2 === 0);
        if (kind(i, 6) === Render.TIMING) assert.equal(qr.isDark(i, 6), i % 2 === 0);
      }
      // Alignment patterns: dark center, light ring, dark outer ring.
      let alignments = 0;
      for (let r = 2; r < n - 2; r++) {
        for (let c = 2; c < n - 2; c++) {
          const centered = [-2, -1, 0, 1, 2].every((dr) => [-2, -1, 0, 1, 2].every((dc) => kind(r + dr, c + dc) === Render.ALIGNMENT));
          if (!centered) continue;
          alignments++;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              assert.equal(qr.isDark(r + dr, c + dc), Math.max(Math.abs(dr), Math.abs(dc)) !== 1, `v${v} alignment at ${r},${c}`);
            }
          }
        }
      }
      const k = Render.alignmentCenters(n).length;
      assert.equal(alignments, k ? k * k - 3 : 0, `version ${v}`);
      // The three finder patterns.
      let finders = 0;
      for (let i = 0; i < mask.length; i++) if (mask[i] === Render.FINDER) finders++;
      assert.equal(finders, 3 * 49);
    }
  });
});

describe('module shapes', () => {
  const qr = Render.createQr('https://example.com/shapes?' + 'abc'.repeat(30), 'Q');
  const n = qr.getModuleCount();

  test('only data modules take the shape: function patterns stay whole squares', () => {
    const mask = Render.functionPatterns(n);
    for (const modules of SHAPES) {
      const plan = Render.plan(qr, { modules });
      const cells = new Set(plan.layers[0].cells.map(([x, y]) => `${y - plan.quiet},${x - plan.quiet}`));
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (mask[r * n + c] && qr.isDark(r, c)) assert.ok(cells.has(`${r},${c}`), `${modules}: ${r},${c} is a square`);
          if (modules !== 'square' && !mask[r * n + c]) assert.ok(!cells.has(`${r},${c}`), `${modules}: ${r},${c} is shaped`);
        }
      }
    }
  });

  test('every module center has the right color in the PNG and the SVG', () => {
    for (const modules of SHAPES) {
      for (const size of [300, 640]) {
        assert.deepEqual(wrongModules(pngPixels(qr, size, { modules }), qr, size, { modules }), [], `${modules} PNG ${size}`);
        assert.deepEqual(wrongModules(svgPixels(qr, size, { modules }), qr, size, { modules }, { svg: true }), [], `${modules} SVG ${size}`);
      }
    }
  });

  test('the PNG and the SVG match at 512 px', () => {
    // Squares with a smaller margin stand for a styled square code: the plain
    // default keeps the SVG it always had (checked byte for byte elsewhere).
    for (const style of [...SHAPES.filter((m) => m !== 'square').map((modules) => ({ modules })), { modules: 'square', quiet: 2 }]) {
      const share = differingShare(pngPixels(qr, 512, style), svgPixels(qr, 512, style));
      assert.ok(share < 0.002, `${JSON.stringify(style)}: ${(share * 100).toFixed(2)}% of pixels differ`);
    }
  });

  test('the shapes look different from each other', () => {
    const images = SHAPES.map((modules) => pngPixels(qr, 512, { modules }));
    for (let i = 0; i < images.length; i++) {
      for (let j = i + 1; j < images.length; j++) assert.ok(differingShare(images[i], images[j]) > 0.01, `${SHAPES[i]} vs ${SHAPES[j]}`);
    }
  });

  test('the SVG stays one compact vector path', () => {
    const square = Render.buildSvg(qr, 512, { modules: 'square' });
    for (const modules of SHAPES.filter((m) => m !== 'square')) {
      const svg = Render.buildSvg(qr, 512, { modules });
      assert.equal(svg.match(/<path /g).length, 1, modules);
      assert.doesNotMatch(svg, /<(circle|rect|use|g)\b(?![^>]*fill="#ffffff")/);
      const d = svg.match(/ d="([^"]+)"/)[1];
      assert.match(d, /^M[\d.]+ [\d.]+/);
      assert.equal((d.match(/M/g) || []).length, 1, `${modules}: one absolute move, then relative ones`);
      assert.ok(svg.length < square.length * 4, `${modules}: ${svg.length} bytes vs ${square.length} for squares`);
      // A strict renderer accepts it, and curves aren't drawn with crisp edges.
      assert.equal(new Resvg(svg).render().width, 512);
      assert.doesNotMatch(svg, /crispEdges/);
    }
  });

  test('shaped SVGs line their modules up with whole pixels at their own size, as the PNG does', () => {
    for (const size of [300, 512, 1000]) {
      const box = Render.layout(n, size);
      const svg = Render.buildSvg(qr, size, { modules: 'dots' });
      const [vx, vy, vw] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
      assert.equal(vx, vy);
      assert.ok(Math.abs(vw * box.module - size) < 1e-4, `${size}`);
      // Code module 0 starts at the layout's offset.
      assert.ok(Math.abs((4 - vx) * box.module - box.offset) < 1e-3, `${size}`);
    }
  });

  test('a shaped code scans from the PNG and the SVG with both readers', async () => {
    // One case here; every case is in tests/slow/style-scans.test.js.
    for (const modules of ['connected']) {
      for (const [payload, ecl, size] of [['WIFI:T:WPA;S:Home;P:correct-horse-9;;', 'H', 512]]) {
        const q = Render.createQr(payload, ecl);
        assert.deepEqual(failedReads(await decodeOutputs(q, size, { modules }), payload), [], `${modules} ${ecl} ${size}`);
      }
    }
  });

  test('an unknown shape from saved history draws as squares', () => {
    assert.equal(Render.normalizeStyle({ modules: 'hearts' }).modules, 'square');
    assert.equal(Render.normalizeStyle({ modules: 'constructor' }).modules, 'square');
  });
});
