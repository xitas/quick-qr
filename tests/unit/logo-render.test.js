// Logos in the middle: placement, the pad, both outputs, the size limits for
// each error correction level, and logos never being saved.
'use strict';

const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { Resvg } = require('@resvg/resvg-js');
const { Render, Scan, loadStore } = require('../helpers/app.js');
const { pngPixels, svgPixels, differingShare, decodeOutputs, failedReads } = require('../helpers/style-tools.js');
const Logo = require(path.join(__dirname, '..', '..', 'assets', 'js', 'logo.js'));

// A busy test logo: a dark disc with light stripes, as a PNG and as a cleaned SVG.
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
  const cleaned = Logo.clean('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)"><circle cx="5" cy="5" r="5" fill="#2b2b2b"/><script>alert(2)</script></svg>');
  const href = Logo.svgDataUrl(cleaned.svg);
  svgLogo = { href, image: await loadImage(Buffer.from(cleaned.svg)), width: cleaned.width, height: cleaned.height };
});

const qr = Render.createQr('https://example.com/logo?' + 'w'.repeat(40), 'H');
const n = qr.getModuleCount();

describe('the logo settings', () => {
  test('only data: URLs of PNGs and SVGs, sized within the limits, and never saved', () => {
    const base = { href: 'data:image/png;base64,iVBORw0KGgo=', width: 10, height: 10 };
    assert.equal(Render.normalizeStyle({ logo: { ...base, href: 'https://evil.example/logo.png' } }).logo, null);
    assert.equal(Render.normalizeStyle({ logo: { ...base, href: 'data:text/html;base64,PHNjcmlwdD4=' } }).logo, null);
    assert.equal(Render.normalizeStyle({ logo: { ...base, width: 0 } }).logo, null);
    assert.equal(Render.normalizeStyle({ logo: { ...base, size: 0.9 } }).logo.size, Render.MAX_LOGO);
    assert.equal(Render.normalizeStyle({ logo: { ...base, size: 0.01 } }).logo.size, Render.MIN_LOGO);
    assert.equal(Render.normalizeStyle({ logo: { ...base, pad: 'star' } }).logo.pad, 'square');
    // History never gets it, and a logo makes the look non-default.
    assert.deepEqual(Render.styleDiff({ logo: base }), {});
  });

  test('the size limit for each level: none at L, then larger as the level rises', () => {
    assert.deepEqual(['L', 'M', 'Q', 'H'].map(Render.maxLogoSize), [0, 0.125, 0.2, 0.25]);
    assert.equal(Render.maxLogoSize('constructor'), 0);
  });
});

describe('placing the logo', () => {
  test('the pad is an odd number of modules, centered on the module grid, with room around the logo', () => {
    for (const count of [21, 25, 45, 177]) {
      for (const pad of ['square', 'rounded', 'circle']) {
        for (const size of [0.1, 0.2, 0.25]) {
          const { box, pad: p } = Render.logoPlacement({ width: 3, height: 2, size, pad }, count);
          assert.equal(p.side % 2, 1, `${count} ${pad} ${size}`);
          assert.ok(Number.isInteger(p.x) && p.x === (count - p.side) / 2);
          assert.ok(Math.abs(box.w - size * count) < 1e-9 && Math.abs(box.h - (size * count * 2) / 3) < 1e-9);
          if (pad === 'circle') assert.ok(p.side >= Math.hypot(box.w, box.h));
          else assert.ok(p.side >= box.w + 1);
        }
      }
    }
    assert.equal(Render.logoPlacement({ width: 1, height: 1, size: 0.2, pad: 'none' }, 25).pad, null);
  });

  test('modules under the pad are left out; with no pad they stay under the logo', () => {
    const count = (style) => Render.plan(qr, style).layers.reduce((k, l) => k + l.cells.length + l.shapes.length, 0);
    const plain = count({});
    const padded = count({ logo: { ...pngLogo, size: 0.25, pad: 'square' } });
    assert.ok(padded < plain - 20, `${padded} vs ${plain}`);
    assert.equal(count({ logo: { ...pngLogo, size: 0.25, pad: 'none' } }), plain);
  });
});

describe('drawing the logo', () => {
  test('the SVG embeds the picture as a data: URL, after the pad, and an SVG logo is the cleaned one', () => {
    const svg = Render.buildSvg(qr, 512, { logo: { ...pngLogo, size: 0.2, pad: 'rounded' } });
    assert.match(svg, /<path d="[^"]+" fill="#ffffff"\/><image x="[\d.]+" y="[\d.]+" width="[\d.]+" height="[\d.]+" href="data:image\/png;base64,[^"]+"\/><\/svg>/);
    assert.equal(new Resvg(svg).render().width, 512);
    const withSvg = Render.buildSvg(qr, 512, { logo: { ...svgLogo, size: 0.2, pad: 'circle' } });
    const embedded = Buffer.from(withSvg.match(/href="data:image\/svg\+xml;base64,([^"]+)"/)[1], 'base64').toString('utf8');
    assert.doesNotMatch(embedded, /script|onload|alert/);
    assert.match(embedded, /<circle/);
  });

  test('the logo shows in the middle of both outputs, and the pad is the background color', () => {
    const style = { bg: '#fafafa', logo: { ...pngLogo, size: 0.25, pad: 'square' } };
    for (const pixels of [pngPixels(qr, 512, style), svgPixels(qr, 512, style)]) {
      const at = (x, y) => [...pixels.data.slice((y * 512 + x) * 4, (y * 512 + x) * 4 + 3)];
      const { box, pad } = Render.logoPlacement(style.logo, n);
      const layout = Render.layout(n, 512);
      // Near the logo's top-left corner (outside its stripes): its dark background.
      const lx = Math.round(layout.offset + (box.x + box.w * 0.05) * layout.module);
      const ly = Math.round(layout.offset + (box.y + box.h * 0.05) * layout.module);
      assert.deepEqual(at(lx, ly), [0x3d, 0x3d, 0x3d]);
      // Just outside the logo but inside the pad: background.
      const y = Math.round(layout.offset + (pad.y + 0.25) * layout.module);
      assert.deepEqual(at(256, y), [0xfa, 0xfa, 0xfa]);
      assert.ok(box.h < pad.side);
    }
  });

  test('the PNG and the SVG match at 512 px', () => {
    for (const pad of Render.LOGO_PADS) {
      for (const logo of [pngLogo, svgLogo]) {
        const style = { modules: 'rounded', logo: { ...logo, size: 0.2, pad } };
        const share = differingShare(pngPixels(qr, 512, style), svgPixels(qr, 512, style));
        assert.ok(share < 0.005, `${pad} ${logo === pngLogo ? 'PNG' : 'SVG'} logo: ${(share * 100).toFixed(2)}%`);
      }
    }
  });

  test('on a transparent code the pad stays clear', () => {
    const style = { transparent: true, logo: { ...pngLogo, size: 0.2, pad: 'circle' } };
    assert.doesNotMatch(Render.buildSvg(qr, 512, style), /<path d="[^"]+" fill="#ffffff"\/>/);
  });

  test('at each level’s largest size, the code scans with both readers (PNG and SVG)', async () => {
    for (const ecl of ['M', 'Q', 'H']) {
      for (const [payload, pad, logo] of [['https://example.com/a', 'circle', pngLogo], ['x'.repeat(200), 'square', svgLogo], ['WIFI:T:WPA;S:Home;P:secret12;;', 'none', pngLogo]]) {
        const q = Render.createQr(payload, ecl);
        const style = { modules: 'dots', logo: { ...logo, size: Render.maxLogoSize(ecl), pad } };
        assert.deepEqual(failedReads(await decodeOutputs(q, 512, style), payload), [], `${ecl} ${pad}`);
      }
    }
  });
});

describe('history and the scan check', () => {
  test('the entry keeps the style, says the logo wasn’t saved, and has no picture', () => {
    const { Store } = loadStore();
    const thumbs = [];
    const entry = JSON.parse(JSON.stringify(Store.makeEntry({
      type: 'text', payload: 'hi', summary: 'hi', fields: { content: 'hi' }, fg: '#000000', bg: '#ffffff', size: 512, ecl: 'H',
      style: Render.styleDiff({ modules: 'dots', logo: pngLogo }), logoOmitted: true,
    }, { thumbFor: (p, c) => { thumbs.push(c.style); return 'data:image/png;base64,AA=='; }, id: 'x' })));
    assert.equal(entry.logoOmitted, true);
    assert.deepEqual(entry.style, { modules: 'dots' });
    assert.doesNotMatch(JSON.stringify(entry), /base64,(?!AA==)/);
    assert.deepEqual(JSON.parse(JSON.stringify(thumbs)), [{ modules: 'dots' }]);
    assert.equal(JSON.parse(entry.key).at(-1), 'logo');
  });

  test('a failed check with a logo suggests the fix', () => {
    assert.deepEqual(Scan.verdict({ decoded: null, payload: 'x', logo: 'M' }),
      { status: 'unreadable', reason: 'logo', fix: 'ecl-h', message: 'Couldn’t read this code with the logo. Use error correction H.' });
    assert.deepEqual(Scan.verdict({ decoded: null, payload: 'x', logo: 'H' }),
      { status: 'unreadable', reason: 'logo', fix: 'smaller-logo', message: 'Couldn’t read this code with the logo. Make the logo smaller.' });
    // Clearer causes still come first.
    assert.equal(Scan.verdict({ decoded: null, payload: 'x', logo: 'H', lowContrast: true }).reason, 'contrast');
    assert.equal(Scan.verdict({ decoded: 'x', payload: 'x', logo: 'H' }).status, 'ok');
  });
});

describe('dots, rounded corners and a logo on a small code', () => {
  const base = { href: 'data:image/png;base64,iVBORw0KGgo=', width: 10, height: 10, size: 0.1, pad: 'square' };
  const warn = (style, count) => Render.logoWarning(style, count);

  test('gets a warning, because some scanners can’t find it whatever the logo size', () => {
    const text = 'On a code this small, dots with rounded corners and a logo are hard for some scanners to read. Use square or circle corners, or another module shape.';
    assert.equal(warn({ modules: 'dots', eyeFrame: 'rounded', eyeBall: 'rounded', logo: base }, 25), text);
    assert.equal(warn({ modules: 'dots', eyeFrame: 'square', eyeBall: 'rounded', logo: base }, 29), text);
    assert.equal(warn({ modules: 'dots', eyeFrame: 'rounded', eyeBall: 'circle', logo: base }, 33), text); // version 4
  });

  test('anything else doesn’t', () => {
    assert.equal(warn({ modules: 'dots', eyeFrame: 'rounded', eyeBall: 'rounded' }, 25), ''); // no logo
    assert.equal(warn({ modules: 'dots', eyeFrame: 'circle', eyeBall: 'circle', logo: base }, 25), '');
    assert.equal(warn({ modules: 'rounded', eyeFrame: 'rounded', eyeBall: 'rounded', logo: base }, 25), '');
    assert.equal(warn({ modules: 'dots', eyeFrame: 'rounded', eyeBall: 'rounded', logo: base }, 37), ''); // version 5
  });
});
