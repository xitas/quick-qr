'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { Contrast } = require('../helpers/app.js');

const hex = (v) => '#' + [v, v, v].map((x) => x.toString(16).padStart(2, '0')).join('');
const near = (actual, expected, digits = 2) =>
  assert.equal(actual.toFixed(digits), expected.toFixed(digits), `${actual} ≈ ${expected}`);

describe('luminance and contrast ratio', () => {
  test('known WCAG values', () => {
    near(Contrast.luminance('#ffffff'), 1, 4);
    near(Contrast.luminance('#000000'), 0, 4);
    near(Contrast.luminance('#ff0000'), 0.2126, 4);
    near(Contrast.luminance('#00ff00'), 0.7152, 4);
    near(Contrast.luminance('#0000ff'), 0.0722, 4);
    near(Contrast.contrastRatio('#000000', '#ffffff'), 21);
    near(Contrast.contrastRatio('#777777', '#ffffff'), 4.48);
    near(Contrast.contrastRatio('#767676', '#ffffff'), 4.54);
    near(Contrast.contrastRatio('#0000ff', '#ffffff'), 8.59);
    near(Contrast.contrastRatio('#ff0000', '#ffffff'), 4.0);
    near(Contrast.contrastRatio('#123456', '#123456'), 1);
  });

  test('order of colors does not matter, and hex case is ignored', () => {
    assert.equal(Contrast.contrastRatio('#ffffff', '#336699'), Contrast.contrastRatio('#336699', '#ffffff'));
    assert.equal(Contrast.luminance('#AbCdEf'), Contrast.luminance('#abcdef'));
  });
});

describe('warning text', () => {
  test('no warning for dark on light at 4.5:1 or more', () => {
    assert.equal(Contrast.warning('#000000', '#ffffff'), '');
    assert.equal(Contrast.warning('#767676', '#ffffff'), '');
  });

  test('below 4.5:1 is "on the low side"', () => {
    assert.equal(Contrast.warning('#777777', '#ffffff'),
      'Contrast is on the low side (4.48:1), so some phones may struggle. Aim for 4.5:1 or more.');
    assert.match(Contrast.warning('#888888', '#ffffff'), /^Contrast is on the low side \(3\.5:1\)/);
  });

  test('below 3:1 is "very low"', () => {
    assert.equal(Contrast.warning('#cccccc', '#ffffff'),
      'Contrast is very low (1.6:1), so most scanners won’t read this. Use a darker foreground or a lighter background.');
    assert.match(Contrast.warning('#ffffff', '#ffffff'), /^Contrast is very low \(1\.0:1\)/);
  });

  test('thresholds sit exactly at 3 and 4.5', () => {
    for (let v = 0; v < 256; v++) {
      const ratio = Contrast.contrastRatio(hex(v), '#ffffff');
      const w = Contrast.warning(hex(v), '#ffffff');
      if (ratio < 3) assert.match(w, /^Contrast is very low/, hex(v));
      else if (ratio < 4.5) assert.match(w, /^Contrast is on the low side/, hex(v));
      else assert.equal(w, '', hex(v));
    }
  });

  test('light-on-dark codes get the inverted note, alone or after a contrast warning', () => {
    const note = 'Light-on-dark codes don’t work with every scanner app. Dark on light is the safest choice.';
    assert.equal(Contrast.warning('#ffffff', '#000000'), note);
    const both = Contrast.warning('#999999', '#555555');
    assert.match(both, /^Contrast is low|^Contrast is very low|^Contrast is on the low side/);
    assert.ok(both.endsWith(' ' + note));
  });

  test('equal colors are not "inverted"', () => {
    assert.doesNotMatch(Contrast.warning('#808080', '#808080'), /Light-on-dark/);
  });
});

describe('ratio rounding (fixed bug: 4.48 was shown as "4.5:1")', () => {
  test('formatRatio uses one decimal unless that would reach the missed threshold', () => {
    assert.equal(Contrast.formatRatio(3.64, 4.5), '3.6');
    assert.equal(Contrast.formatRatio(4.478, 4.5), '4.48');
    assert.equal(Contrast.formatRatio(4.4499, 4.5), '4.4');
    assert.equal(Contrast.formatRatio(4.45, 4.5), '4.45');
    assert.equal(Contrast.formatRatio(4.497, 4.5), '4.49');
    assert.equal(Contrast.formatRatio(2.96, 3), '2.96');
    assert.equal(Contrast.formatRatio(2.9999, 3), '2.99');
    assert.equal(Contrast.formatRatio(1.02, 3), '1.0');
  });

  test('a warning never shows a ratio that meets the threshold it misses', () => {
    const shown = (w) => Number(/\(([\d.]+):1\)/.exec(w)[1]);
    const pairs = [];
    for (let v = 0; v < 256; v++) pairs.push([hex(v), '#ffffff'], ['#000000', hex(v)]);
    // Plus a deterministic spread of colored pairs.
    for (let i = 0; i < 4000; i++) {
      const c = (k) => '#' + (((i * 2654435761 + k * 40503) >>> 0) & 0xffffff).toString(16).padStart(6, '0');
      pairs.push([c(1), c(2)]);
    }
    let checked = 0;
    for (const [fg, bg] of pairs) {
      const ratio = Contrast.contrastRatio(fg, bg);
      const w = Contrast.warning(fg, bg);
      if (ratio < 3) { assert.ok(shown(w) < 3, `${fg} on ${bg}: ${w}`); checked++; }
      else if (ratio < 4.5) { assert.ok(shown(w) < 4.5, `${fg} on ${bg}: ${w}`); checked++; }
    }
    assert.ok(checked > 1000);
  });
});
