// Preset styles: monochrome, warning-free, and every one scans.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { Render, Contrast } = require('../helpers/app.js');
const { decodeOutputs, failedReads } = require('../helpers/style-tools.js');

const gray = (hex) => hex.slice(1, 3) === hex.slice(3, 5) && hex.slice(3, 5) === hex.slice(5, 7);

describe('presets', () => {
  test('there are five, with unique ids and names, and Classic is the default look', () => {
    assert.deepEqual(Render.PRESETS.map((p) => p.name), ['Classic', 'Soft', 'Dots', 'Bold eyes', 'Gradient']);
    assert.equal(new Set(Render.PRESETS.map((p) => p.id)).size, 5);
    assert.deepEqual(Render.PRESETS[0].style, Render.normalizeStyle({}));
  });

  test('they are monochrome, with no contrast or corner warning', () => {
    for (const { name, style } of Render.PRESETS) {
      for (const color of [style.fg, style.bg, style.eyeColor, style.gradient && style.gradient.to].filter(Boolean)) {
        assert.ok(gray(color), `${name}: ${color}`);
      }
      assert.equal(Contrast.styleWarning(style), '', name);
      assert.ok(Render.eyeBallsFor(style.eyeFrame).includes(style.eyeBall), name);
      assert.equal(style.transparent, false);
      assert.equal(style.quiet, Render.QUIET_ZONE);
    }
  });

  test('presetOf finds the preset a look matches, ignoring the logo', () => {
    for (const p of Render.PRESETS) {
      assert.equal(Render.presetOf(p.style).id, p.id);
      assert.equal(Render.presetOf({ ...p.style, logo: { href: 'data:image/png;base64,AA==', width: 1, height: 1 } }).id, p.id);
    }
    assert.equal(Render.presetOf({ ...Render.PRESETS[1].style, quiet: 2 }), null);
    assert.equal(Render.presetOf({ fg: '#111111' }), null);
  });

  test('a preset scans from the PNG and the SVG with both readers', async () => {
    // One case here; every case is in tests/slow/style-scans.test.js.
    for (const { name, style } of [Render.PRESETS.find((p) => p.id === 'gradient')]) {
      for (const [payload, ecl, size] of [['WIFI:T:WPA;S:Home;P:secret12;;', 'H', 384]]) {
        assert.deepEqual(failedReads(await decodeOutputs(Render.createQr(payload, ecl), size, style), payload), [], `${name} ${ecl} ${size}`);
      }
    }
  });
});
