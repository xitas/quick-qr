// Corner eyes: the frame and center shapes of the three finder patterns, and
// an optional eye color. Alignment and timing patterns keep their normal shape.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { Render, Contrast, Scan } = require('../helpers/app.js');
const { pngPixels, svgPixels, wrongModules, differingShare, decodeOutputs, failedReads, moduleBox } = require('../helpers/style-tools.js');

// The pairs the page offers: centers that scan with their frame.
const PAIRS = Render.EYE_FRAMES.flatMap((eyeFrame) => Render.eyeBallsFor(eyeFrame).map((eyeBall) => ({ eyeFrame, eyeBall })));

describe('the eye settings', () => {
  test('defaults, and untrusted values fall back to them', () => {
    const d = Render.normalizeStyle({});
    assert.deepEqual([d.eyeFrame, d.eyeBall, d.eyeColor], ['square', 'square', null]);
    const bad = Render.normalizeStyle({ eyeFrame: 'star', eyeBall: '__proto__', eyeColor: 'red' });
    assert.deepEqual([bad.eyeFrame, bad.eyeBall, bad.eyeColor], ['square', 'square', null]);
    const good = Render.normalizeStyle({ eyeFrame: 'circle', eyeBall: 'dot', eyeColor: '#AA3300' });
    assert.deepEqual([good.eyeFrame, good.eyeBall, good.eyeColor], ['circle', 'dot', '#aa3300']);
    assert.deepEqual(Render.styleDiff(good), { eyeFrame: 'circle', eyeBall: 'dot', eyeColor: '#aa3300' });
  });

  test('only centers that scan with the frame are kept; others become the nearest that does', () => {
    assert.deepEqual(Render.eyeBallsFor('square'), ['square', 'rounded']);
    assert.deepEqual(Render.eyeBallsFor('rounded'), ['rounded', 'circle']);
    assert.deepEqual(Render.eyeBallsFor('circle'), ['circle', 'dot']);
    assert.deepEqual(Render.eyeBallsFor('star'), ['square', 'rounded']);
    const nearest = {
      'square/circle': 'rounded', 'square/dot': 'rounded',
      'rounded/square': 'rounded', 'rounded/dot': 'circle',
      'circle/square': 'circle', 'circle/rounded': 'circle',
    };
    for (const eyeFrame of Render.EYE_FRAMES) {
      for (const eyeBall of Render.EYE_BALLS) {
        const n = Render.normalizeStyle({ eyeFrame, eyeBall });
        assert.equal(n.eyeFrame, eyeFrame);
        assert.equal(n.eyeBall, nearest[`${eyeFrame}/${eyeBall}`] || eyeBall, `${eyeFrame}/${eyeBall}`);
        assert.ok(Render.eyeBallsFor(eyeFrame).includes(n.eyeBall));
      }
    }
    // The default frame with an unknown center is the default pair.
    assert.equal(Render.normalizeStyle({ eyeBall: 'star' }).eyeBall, 'square');
  });
});

describe('drawing the eyes', () => {
  const qr = Render.createQr('https://example.com/eyes?' + 'z'.repeat(60), 'Q');
  const n = qr.getModuleCount();
  const mask = Render.functionPatterns(n);
  const inFinder = (r, c) => mask[r * n + c] === Render.FINDER;

  // Along each finder's middle row and column: dark 1, light 1, dark 3, light 1, dark 1.
  function finderRuns(pixels, size, style, svg) {
    const box = moduleBox(n, size, style, { svg });
    const bad = [];
    const expected = [true, false, true, true, true, false, true];
    for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
      for (let i = 0; i < 7; i++) {
        for (const [r, c] of [[r0 + 3, c0 + i], [r0 + i, c0 + 3]]) {
          const x = Math.floor(box.offset + (c + 0.5) * box.module);
          const y = Math.floor(box.offset + (r + 0.5) * box.module);
          const j = (y * size + x) * 4;
          const dark = pixels.data[j] < 128;
          if (dark !== expected[i]) bad.push([r, c]);
        }
      }
    }
    return bad;
  }

  test('every frame and center keeps the 1:1:3:1:1 runs along the middle row and column', () => {
    for (const pair of PAIRS) {
      for (const size of [320]) { // every size is in the full matrix (tests/slow)
        assert.deepEqual(finderRuns(pngPixels(qr, size, pair), size, pair, false), [], `${JSON.stringify(pair)} PNG ${size}`);
        assert.deepEqual(finderRuns(svgPixels(qr, size, pair), size, pair, true), [], `${JSON.stringify(pair)} SVG ${size}`);
      }
    }
  });

  test('the rest of the code, including alignment and timing patterns, is unchanged', () => {
    for (const pair of PAIRS) {
      for (const modules of ['dots', 'connected']) { // the two that differ most from squares
        const style = { ...pair, modules };
        assert.deepEqual(wrongModules(pngPixels(qr, 400, style), qr, 400, style, { skip: inFinder }), [], JSON.stringify(style));
      }
      // The function patterns other than the eyes are still whole squares.
      const plan = Render.plan(qr, { ...pair, modules: 'dots' });
      const cells = new Set(plan.layers.flatMap((l) => l.cells).map(([x, y]) => `${y - 4},${x - 4}`));
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const kind = mask[r * n + c];
          if ((kind === Render.ALIGNMENT || kind === Render.TIMING) && qr.isDark(r, c)) assert.ok(cells.has(`${r},${c}`));
        }
      }
    }
  });

  test('the frame has a real hole: the light ring shows the background', () => {
    const style = { eyeFrame: 'rounded', eyeBall: 'circle', bg: '#ffffff', fg: '#000000' };
    const { data } = pngPixels(qr, 512, style);
    const box = Render.layout(n, 512);
    // Middle of the light ring, left of the center, in the top-left eye.
    const x = Math.floor(box.offset + 1.5 * box.module);
    const y = Math.floor(box.offset + 3.5 * box.module);
    assert.equal(data[(y * 512 + x) * 4], 255);
  });

  test('the PNG and the SVG match at 512 px', () => {
    for (const pair of PAIRS) {
      for (const modules of ['square', 'connected']) {
        const style = { ...pair, modules };
        if (Object.keys(Render.styleDiff(style)).length === 0) continue; // the default keeps its plain SVG
        const share = differingShare(pngPixels(qr, 512, style), svgPixels(qr, 512, style));
        assert.ok(share < 0.002, `${JSON.stringify(style)}: ${(share * 100).toFixed(2)}%`);
      }
    }
  });

  test('an eye color paints only the three corners, in both outputs', () => {
    const style = { eyeFrame: 'circle', eyeBall: 'circle', eyeColor: '#aa3300', fg: '#222222' };
    const svg = Render.buildSvg(qr, 512, style);
    assert.equal(svg.match(/<path /g).length, 2);
    assert.match(svg, /<path d="[^"]+" fill="#222222"\/><path d="[^"]+" fill="#aa3300"\/>/);
    for (const pixels of [pngPixels(qr, 512, style), svgPixels(qr, 512, style)]) {
      const box = moduleBox(n, 512, style, { svg: pixels.box === undefined });
      const at = (r, c) => {
        const i = (Math.floor(box.offset + (r + 0.5) * box.module) * 512 + Math.floor(box.offset + (c + 0.5) * box.module)) * 4;
        return [pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]];
      };
      assert.deepEqual(at(3, 3), [0xaa, 0x33, 0x00]); // a center
      assert.deepEqual(at(3, n - 1), [0xaa, 0x33, 0x00]); // a frame
      // A dark data module is in the foreground color.
      const mask2 = Render.functionPatterns(n);
      let found = false;
      for (let r = 9; r < n - 9 && !found; r++) {
        for (let c = 9; c < n - 9 && !found; c++) {
          if (!mask2[r * n + c] && qr.isDark(r, c)) { assert.deepEqual(at(r, c), [0x22, 0x22, 0x22]); found = true; }
        }
      }
      assert.ok(found);
    }
  });

  test('square eyes in their own color stay crisp whole-pixel squares', () => {
    const svg = Render.buildSvg(qr, 512, { eyeColor: '#444444' });
    assert.match(svg, /shape-rendering="crispEdges"/);
    assert.equal(svg.match(/h1v1h-1z/g).length, (() => { let k = 0; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) k++; return k; })());
  });

  test('a frame and center pair scans from the PNG and the SVG with both readers', async () => {
    // One case here; every case is in tests/slow/style-scans.test.js.
    for (const pair of [{ eyeFrame: 'circle', eyeBall: 'dot' }]) {
      for (const [payload, ecl, size, modules] of [['x'.repeat(400), 'Q', 512, 'connected']]) {
        const style = { ...pair, modules, eyeColor: '#333333' };
        assert.deepEqual(failedReads(await decodeOutputs(Render.createQr(payload, ecl), size, style), payload), [], `${JSON.stringify(style)} ${ecl}`);
      }
    }
  });
});

describe('contrast and the scan check with eye colors', () => {
  test('the warning uses the worst color in the code and says where it is', () => {
    assert.equal(Contrast.styleWarning({ fg: '#000000', bg: '#ffffff' }), Contrast.warning('#000000', '#ffffff'));
    assert.equal(Contrast.styleWarning({ fg: '#777777', bg: '#ffffff' }), Contrast.warning('#777777', '#ffffff'));
    assert.equal(Contrast.styleWarning({ fg: '#000000', bg: '#ffffff', eyeColor: '#000000' }), '');
    const faint = Contrast.styleWarning({ fg: '#000000', bg: '#ffffff', eyeColor: '#dddddd' });
    assert.match(faint, /^Contrast is very low in the corner squares \(1\.\d+:1\), so most scanners won’t read this\. Use a darker corner color or a lighter background\.$/);
    const soft = Contrast.styleWarning({ fg: '#000000', bg: '#ffffff', eyeColor: '#808080' });
    assert.match(soft, /^Contrast is on the low side in the corner squares \(3\.\d+:1\)/);
    // The foreground is worse than the corners: the usual wording.
    assert.match(Contrast.styleWarning({ fg: '#bbbbbb', bg: '#ffffff', eyeColor: '#000000' }), /^Contrast is very low \(/);
    assert.match(Contrast.styleWarning({ fg: '#000000', bg: '#222222', eyeColor: '#ffffff' }), /Light-on-dark codes/);
    assert.deepEqual(Contrast.styleFlags({ fg: '#000000', bg: '#ffffff', eyeColor: '#eeeeee' }), { inverted: false, lowContrast: true });
  });

});
