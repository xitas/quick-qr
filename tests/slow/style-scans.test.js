// Every style read back from the PNG and the SVG with jsQR and ZXing: each
// module shape, corner pair, gradient, margin, preset and logo size. The
// unit tests keep one quick case of each.
'use strict';

const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { Render } = require('../helpers/app.js');
const { decodeOutputs, failedReads } = require('../helpers/style-tools.js');
const Logo = require(path.join(__dirname, '..', '..', 'assets', 'js', 'logo.js'));

async function scans(cases) {
  const failed = [];
  for (const [style, payload, ecl, size] of cases) {
    const bad = failedReads(await decodeOutputs(Render.createQr(payload, ecl), size, style), payload);
    if (bad.length) failed.push(`${JSON.stringify({ ...style, logo: style.logo ? style.logo.pad : undefined })} ${ecl} ${size}: ${bad.join(', ')}`);
  }
  return failed;
}

describe('style scans (full)', () => {
  test('every module shape', async () => {
    const cases = Render.MODULE_SHAPES.flatMap((modules) => [['https://example.com/a', 'L', 256], ['WIFI:T:WPA;S:Home;P:correct-horse-9;;', 'H', 512], ['x'.repeat(600), 'M', 640]]
      .map(([p, e, s]) => [{ modules }, p, e, s]));
    assert.deepEqual(await scans(cases), []);
  });

  test('every corner frame and center pair the page offers, with an eye color', async () => {
    const cases = [];
    for (const eyeFrame of Render.EYE_FRAMES) {
      for (const eyeBall of Render.eyeBallsFor(eyeFrame)) {
        for (const [p, e, s, modules] of [['https://example.com/a', 'M', 256, 'dots'], ['x'.repeat(400), 'Q', 512, 'connected'], ['WIFI:T:WPA;S:Home;P:secret12;;', 'H', 384, 'rounded']]) {
          cases.push([{ eyeFrame, eyeBall, modules, eyeColor: '#333333' }, p, e, s]);
        }
      }
    }
    assert.deepEqual(await scans(cases), []);
  });

  test('gradients, linear and radial', async () => {
    const linear = { fg: '#000000', gradient: { type: 'linear', to: '#4d4d4d', angle: 0 } };
    const radial = { fg: '#1a1a1a', gradient: { type: 'radial', to: '#555555' }, modules: 'dots' };
    const cases = [];
    for (const style of [linear, radial, { ...linear, modules: 'rounded', eyeFrame: 'rounded', eyeBall: 'circle' }]) {
      for (const [p, e, s] of [['https://example.com/g', 'M', 256], ['x'.repeat(500), 'H', 640]]) cases.push([style, p, e, s]);
    }
    assert.deepEqual(await scans(cases), []);
  });

  test('margins of 1 to 3 modules', async () => {
    assert.deepEqual(await scans([1, 2, 3].map((quiet) => [{ quiet }, `https://example.com/q${quiet}`, 'M', 384])), []);
  });

  test('every preset', async () => {
    const cases = Render.PRESETS.flatMap(({ style }) => [['https://example.com/p', 'M', 256], ['WIFI:T:WPA;S:Home;P:secret12;;', 'H', 384], ['x'.repeat(700), 'L', 640]]
      .map(([p, e, s]) => [style, p, e, s]));
    assert.deepEqual(await scans(cases), []);
  });

  describe('logos at each level’s largest size', () => {
    let pngLogo;
    let svgLogo;
    before(async () => {
      const c = createCanvas(200, 100);
      const x = c.getContext('2d');
      x.fillStyle = '#3d3d3d';
      x.fillRect(0, 0, 200, 100);
      x.fillStyle = '#e0e0e0';
      for (let i = 0; i < 4; i++) x.fillRect(20, 10 + i * 22, 160, 8);
      const png = c.toBuffer('image/png');
      pngLogo = { href: 'data:image/png;base64,' + png.toString('base64'), image: await loadImage(png), width: 200, height: 100 };
      const cleaned = Logo.clean('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#2b2b2b"/></svg>');
      svgLogo = { href: Logo.svgDataUrl(cleaned.svg), image: await loadImage(Buffer.from(cleaned.svg)), width: cleaned.width, height: cleaned.height };
    });

    test('M, Q and H, with each kind of pad, PNG and SVG logos', async () => {
      const cases = [];
      for (const ecl of ['M', 'Q', 'H']) {
        for (const [p, pad, logo] of [['https://example.com/a', 'circle', pngLogo], ['x'.repeat(200), 'square', svgLogo], ['WIFI:T:WPA;S:Home;P:secret12;;', 'none', pngLogo]]) {
          cases.push([{ modules: 'dots', logo: { ...logo, size: Render.maxLogoSize(ecl), pad } }, p, ecl, 512]);
        }
      }
      assert.deepEqual(await scans(cases), []);
    });
  });
});
