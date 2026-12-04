// Colors: gradient foregrounds, transparent backgrounds and the quiet zone,
// with contrast judged at the worst point along the gradient.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { Resvg } = require('@resvg/resvg-js');
const { Render, Contrast, Scan } = require('../helpers/app.js');
const { pngPixels, svgPixels, onWhite, wrongModules, differingShare, decodeOutputs, failedReads, moduleBox } = require('../helpers/style-tools.js');

const qr = Render.createQr('https://example.com/colors?' + 'k'.repeat(50), 'Q');
const n = qr.getModuleCount();

describe('the color settings', () => {
  test('gradients are checked like everything else from saved history', () => {
    const norm = (g) => Render.normalizeStyle({ gradient: g }).gradient;
    assert.deepEqual(norm({ type: 'linear', to: '#ABCDEF', angle: 90 }), { type: 'linear', to: '#abcdef', angle: 90 });
    assert.deepEqual(norm({ type: 'linear', to: '#abcdef', angle: 450 }), { type: 'linear', to: '#abcdef', angle: 90 });
    assert.deepEqual(norm({ type: 'linear', to: '#abcdef', angle: -45 }), { type: 'linear', to: '#abcdef', angle: 315 });
    assert.deepEqual(norm({ type: 'linear', to: '#abcdef', angle: 'x' }), { type: 'linear', to: '#abcdef', angle: 0 });
    assert.deepEqual(norm({ type: 'radial', to: '#abcdef', angle: 30 }), { type: 'radial', to: '#abcdef' });
    for (const bad of [null, 'linear', { type: 'conic', to: '#abcdef' }, { type: 'linear', to: 'url(#x)' }, { type: 'linear' }, []]) {
      assert.equal(norm(bad), null, JSON.stringify(bad));
    }
    assert.equal(Render.normalizeStyle({ transparent: 'yes' }).transparent, false);
    assert.equal(Render.normalizeStyle({ transparent: true }).transparent, true);
  });
});

describe('gradients', () => {
  const linear = { fg: '#000000', gradient: { type: 'linear', to: '#4d4d4d', angle: 0 } };
  const radial = { fg: '#1a1a1a', gradient: { type: 'radial', to: '#555555' }, modules: 'dots' };

  test('the SVG has a real vector gradient in module units', () => {
    const svg = Render.buildSvg(qr, 512, linear);
    assert.match(svg, /<defs><linearGradient id="qr-fill-0" gradientUnits="userSpaceOnUse" x1="[\d.]+" y1="[\d.]+" x2="[\d.]+" y2="[\d.]+"><stop offset="0" stop-color="#000000"\/><stop offset="1" stop-color="#4d4d4d"\/><\/linearGradient><\/defs>/);
    assert.match(svg, /<path d="[^"]+" fill="url\(#qr-fill-0\)"\/>/);
    assert.match(Render.buildSvg(qr, 512, radial), /<radialGradient id="qr-fill-0" gradientUnits="userSpaceOnUse" cx="[\d.]+" cy="[\d.]+" r="[\d.]+">/);
    assert.equal(new Resvg(svg).render().width, 512);
  });

  test('a linear gradient runs from the first color to the second along its angle', () => {
    for (const angle of [0, 90, 180, 270, 45]) {
      const style = { fg: '#000000', gradient: { type: 'linear', to: '#666666', angle } };
      for (const [pixels, svg] of [[pngPixels(qr, 512, style), false], [svgPixels(qr, 512, style), true]]) {
        const box = moduleBox(n, 512, style, { svg });
        // The darkest and lightest dark modules lie at the gradient's two ends.
        let first = null;
        let last = null;
        const rad = (angle * Math.PI) / 180;
        for (let r = 0; r < n; r++) {
          for (let c = 0; c < n; c++) {
            if (!qr.isDark(r, c)) continue;
            const along = (c - n / 2) * Math.cos(rad) + (r - n / 2) * Math.sin(rad);
            const x = Math.floor(box.offset + (c + 0.5) * box.module);
            const y = Math.floor(box.offset + (r + 0.5) * box.module);
            const v = pixels.data[(y * 512 + x) * 4];
            if (!first || along < first.along) first = { along, v };
            if (!last || along > last.along) last = { along, v };
          }
        }
        assert.ok(first.v < 20 && last.v > 70, `angle ${angle} ${svg ? 'SVG' : 'PNG'}: ${first.v} → ${last.v}`);
      }
    }
  });

  test('the PNG and the SVG match at 512 px', () => {
    for (const style of [linear, radial, { ...linear, gradient: { type: 'linear', to: '#4d4d4d', angle: 135 }, modules: 'connected', eyeFrame: 'circle', eyeBall: 'circle' }]) {
      const share = differingShare(pngPixels(qr, 512, style), svgPixels(qr, 512, style));
      assert.ok(share < 0.002, `${JSON.stringify(style)}: ${(share * 100).toFixed(2)}%`);
    }
  });

  test('the eyes take the gradient, unless they have their own color', () => {
    const svg = Render.buildSvg(qr, 512, { ...linear, eyeFrame: 'rounded', eyeBall: 'rounded' });
    assert.equal(svg.match(/<path /g).length, 1);
    const own = Render.buildSvg(qr, 512, { ...linear, eyeColor: '#333333' });
    assert.match(own, /fill="url\(#qr-fill-0\)"\/><path d="[^"]+" fill="#333333"\/>/);
  });

  test('a gradient code scans from the PNG and the SVG with both readers', async () => {
    // One case here; every case is in tests/slow/style-scans.test.js.
    for (const style of [radial]) {
      for (const [payload, ecl, size] of [['https://example.com/g', 'M', 256]]) {
        assert.deepEqual(failedReads(await decodeOutputs(Render.createQr(payload, ecl), size, style), payload), [], `${JSON.stringify(style)} ${ecl}`);
      }
    }
  });
});

describe('transparent backgrounds', () => {
  const style = { transparent: true, bg: '#ffeedd', modules: 'dots' };

  test('the PNG has transparent pixels and the SVG has no background shape', () => {
    const png = pngPixels(qr, 512, style);
    assert.equal(png.data[3], 0); // the top-left corner is in the margin
    const svg = Render.buildSvg(qr, 512, style);
    assert.doesNotMatch(svg, /<rect/);
    assert.doesNotMatch(svg, /#ffeedd/);
    // The default style made transparent is styled too, and has no background either.
    assert.doesNotMatch(Render.buildSvg(qr, 512, { transparent: true }), /<rect/);
  });

  test('on a light surface it reads like any code', async () => {
    assert.deepEqual(wrongModules(pngPixels(qr, 512, style), qr, 512, style), []);
    assert.deepEqual(failedReads(await decodeOutputs(qr, 512, style), 'https://example.com/colors?' + 'k'.repeat(50)), []);
    // The app's own check puts it on white too; without that it would read as black.
    const raw = pngPixels(qr, 512, style);
    assert.equal(Scan.check(raw, { payload: 'https://example.com/colors?' + 'k'.repeat(50) }).status, 'unreadable');
    assert.equal(Scan.check(Scan.onWhite(raw), { payload: 'https://example.com/colors?' + 'k'.repeat(50) }).status, 'ok');
  });

  test('Scan.onWhite blends partly transparent pixels with white', () => {
    const out = Scan.onWhite({ data: new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255, 100, 0, 200, 128]), width: 3, height: 1 });
    assert.deepEqual([...out.data], [255, 255, 255, 255, 0, 0, 0, 255, 177, 127, 227, 255]);
    assert.deepEqual([...onWhite({ data: new Uint8ClampedArray([100, 0, 200, 128]), width: 1, height: 1 }).data], [177, 127, 227, 255]);
  });
});

describe('the quiet zone', () => {
  test('0 to 8 modules in both outputs, with the code where the layout puts it', () => {
    for (const quiet of [0, 2, 4, 6, 8]) {
      const style = { quiet, modules: 'rounded' };
      const box = Render.layout(n, 512, quiet);
      assert.equal(box.module, Math.floor(512 / (n + 2 * quiet)));
      assert.deepEqual(wrongModules(pngPixels(qr, 512, style), qr, 512, style), [], `PNG ${quiet}`);
      assert.deepEqual(wrongModules(svgPixels(qr, 512, style), qr, 512, style, { svg: true }), [], `SVG ${quiet}`);
    }
  });

  test('codes with a smaller margin still scan in this test (the app warns below 4)', async () => {
    for (const quiet of [2]) { // 1 and 3 are in tests/slow/style-scans.test.js
      const payload = 'https://example.com/q' + quiet;
      assert.deepEqual(failedReads(await decodeOutputs(Render.createQr(payload, 'M'), 384, { quiet }), payload), [], `quiet ${quiet}`);
    }
  });
});

describe('contrast with gradients and transparency', () => {
  test('the worst point along the gradient counts, not just its ends', () => {
    // The far end of this gradient is too light: that point is the worst.
    const style = { fg: '#000000', bg: '#ffffff', gradient: { type: 'linear', to: '#d0d0d0', angle: 0 } };
    const worst = Contrast.worstContrast(style);
    assert.equal(worst.where, 'gradient');
    assert.ok(Math.abs(worst.ratio - Contrast.contrastRatio('#d0d0d0', '#ffffff')) < 1e-9);
    assert.match(Contrast.styleWarning(style), /^Contrast is very low in part of the gradient \(1\.\d+:1\), so most scanners won’t read this\. Use darker gradient colors or a lighter background\.$/);
    // A gradient that crosses the background's brightness has a point with no contrast at all.
    const crossing = { fg: '#000000', bg: '#808080', gradient: { type: 'radial', to: '#ffffff' } };
    assert.ok(Contrast.worstContrast(crossing).ratio < 1.1);
    assert.equal(Contrast.styleFlags(crossing).inverted, true);
    // Safe gradients are quiet.
    assert.equal(Contrast.styleWarning({ fg: '#000000', bg: '#ffffff', gradient: { type: 'linear', to: '#444444', angle: 0 } }), '');
  });

  test('every color in the code is checked: the gradient and the eye color', () => {
    const style = { fg: '#000000', bg: '#ffffff', gradient: { type: 'linear', to: '#333333', angle: 0 }, eyeColor: '#bbbbbb' };
    assert.equal(Contrast.worstContrast(style).where, 'corners');
    assert.match(Contrast.styleWarning(style), /in the corner squares/);
  });

  test('a transparent code is checked against a light surface, and is never “light on dark”', () => {
    assert.equal(Contrast.styleWarning({ fg: '#000000', bg: '#000000', transparent: true }), '');
    assert.match(Contrast.styleWarning({ fg: '#dddddd', bg: '#000000', transparent: true }), /^Contrast is very low \(1\.\d+:1\), so most scanners won’t read this\. Use a darker foreground\.$/);
    assert.deepEqual(Contrast.styleFlags({ fg: '#000000', bg: '#000000', transparent: true }), { inverted: false, lowContrast: false });
  });
});
