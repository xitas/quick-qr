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
      'Contrast is on the low side (4.5:1), so some phones may struggle. Aim for 4.5:1 or more.');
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

describe('known bugs', () => {
  test('a warning never shows a rounded ratio that meets its own threshold', { todo: 'toFixed(1) shows 4.48 as "4.5:1" while saying "aim for 4.5:1"' }, () => {
    for (let v = 0; v < 256; v++) {
      const w = Contrast.warning(hex(v), '#ffffff');
      assert.doesNotMatch(w, /on the low side \(4\.5:1\)/, hex(v));
      assert.doesNotMatch(w, /very low \(3\.0:1\)/, hex(v));
    }
  });
});
