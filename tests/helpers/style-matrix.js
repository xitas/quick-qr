// The style scan matrix, shared by the quick sample (tests/unit) and the full
// run (tests/slow): module shape × corner frame and center × gradient on and
// off × logo size × error correction level, each decoded from the PNG and the
// SVG with jsQR and ZXing.
//
// The rule: a combination either scans with both readers in both outputs, or
// the app prevents it (a logo larger than the level allows, or any logo at L)
// or warns about it (dots with rounded corners and a logo on a small code).
// Only the corner frame and center pairs the page offers are tried.
'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { Render } = require('./app.js');
const { decodeOutputs, failedReads } = require('./style-tools.js');

const PAYLOADS = [
  'https://example.com/m',                                   // a small code (version 2 at M)
  'https://example.com/matrix?q=' + 'ab3c'.repeat(25),        // a medium one
];
const GRADIENTS = [null, { type: 'linear', to: '#555555', angle: 45 }];
// Logo sizes for each level: none, a small one, and the largest allowed.
// At L there's no logo at all (the app prevents it).
const logoSizes = (ecl) => (Render.maxLogoSize(ecl) ? [null, ...new Set([Render.MIN_LOGO, Render.maxLogoSize(ecl)])] : [null]);

// Every combination, in a fixed order.
function combinations() {
  const out = [];
  for (const ecl of ['L', 'M', 'Q', 'H']) {
    for (const modules of Render.MODULE_SHAPES) {
      for (const eyeFrame of Render.EYE_FRAMES) {
        for (const eyeBall of Render.eyeBallsFor(eyeFrame)) {
          for (const gradient of GRADIENTS) {
            for (const logo of logoSizes(ecl)) out.push({ ecl, modules, eyeFrame, eyeBall, gradient, logo });
          }
        }
      }
    }
  }
  return out;
}

// A fixed, spread-out sample (every nth combination), for npm test.
const sample = (list, count) => list.filter((_, i) => i % Math.ceil(list.length / count) === 0);

const describeCombo = (c) => `${c.ecl} ${c.modules} ${c.eyeFrame}/${c.eyeBall}${c.gradient ? ' gradient' : ''}${c.logo ? ` logo ${Math.round(c.logo * 1000) / 10}%` : ''}`;

// Runs the matrix as one test, and reports what needed limits.
function runMatrix(title, { count = Infinity, size = 512, payloads = PAYLOADS } = {}) {
  let logo;
  before(async () => {
    // A busy test logo: a dark disc with light stripes.
    const c = createCanvas(160, 160);
    const x = c.getContext('2d');
    x.fillStyle = '#3d3d3d';
    x.beginPath();
    x.arc(80, 80, 76, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = '#e0e0e0';
    for (let i = 0; i < 5; i++) x.fillRect(25, 30 + i * 22, 110, 8);
    const png = c.toBuffer('image/png');
    logo = { href: 'data:image/png;base64,' + png.toString('base64'), image: await loadImage(png), width: 160, height: 160 };
  });

  test(title, async (t) => {
    const all = combinations();
    const list = count < all.length ? sample(all, count) : all;
    const unexpected = [];
    const warnedFailures = new Map();
    let reads = 0;
    for (const combo of list) {
      const style = {
        modules: combo.modules, eyeFrame: combo.eyeFrame, eyeBall: combo.eyeBall, gradient: combo.gradient,
        logo: combo.logo ? { ...logo, size: combo.logo, pad: ['square', 'rounded', 'circle', 'none'][reads % 4] } : null,
      };
      // Logos are never larger than the level allows (and there are none at L).
      if (combo.logo) assert.ok(combo.logo <= Render.maxLogoSize(combo.ecl), describeCombo(combo));
      const warned = false;
      const count = (payload) => Render.createQr(payload, combo.ecl).getModuleCount();
      for (const payload of payloads) {
        const failed = failedReads(await decodeOutputs(Render.createQr(payload, combo.ecl), size, style), payload);
        reads += 4;
        if (!failed.length) continue;
        const logoWarned = !!Render.logoWarning(style, count(payload));
        if (warned || logoWarned) {
          const key = warned ? `${combo.eyeFrame} frame with ${combo.eyeBall} center` : 'dots, rounded corners and a logo on a small code';
          warnedFailures.set(key, (warnedFailures.get(key) || 0) + 1);
        } else {
          unexpected.push(`${describeCombo(combo)} (${payload.length} chars, ${style.logo ? style.logo.pad + ' pad' : 'no logo'}): ${failed.join(', ')}`);
        }
      }
    }
    t.diagnostic(`${list.length} combinations, ${reads} reads`);
    t.diagnostic(`Prevented: any logo at L; logos above ${Object.entries(Render.LOGO_LIMITS).filter(([, v]) => v).map(([k, v]) => `${v * 100}% at ${k}`).join(', ')}`);
    for (const [key, n] of [...warnedFailures].sort()) t.diagnostic(`Warned, and failed ${n} time(s): ${key}`);
    assert.deepEqual(unexpected, [], 'Combinations with no warning that don’t scan');
  });
}

module.exports = { PAYLOADS, combinations, sample, runMatrix };
