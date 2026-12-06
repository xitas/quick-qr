// The link preview (og-image.png, made by tools/make-og-image.js) and the
// page's sharing and search details: the Open Graph and Twitter tags, the
// canonical link, the WebApplication structured data, robots.txt and
// sitemap.xml. The example codes in the picture must really scan: each one is
// cut out of the committed PNG and read by two independent readers.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('pngjs');
const { decodeBoth } = require('../helpers/pixels.js');
const og = require('../../tools/make-og-image.js');
const Render = require('../../assets/js/render.js');

const ROOT = path.join(__dirname, '..', '..');
const SITE = 'https://xitas.github.io/quick-qr/';
const png = PNG.sync.read(fs.readFileSync(path.join(ROOT, og.FILE)));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

/** A part of the picture, with `margin` px of the card around it. */
function crop({ x, y, size }, margin = 6) {
  const w = size + 2 * margin;
  const data = new Uint8ClampedArray(w * w * 4);
  for (let row = 0; row < w; row++) {
    const from = ((y - margin + row) * png.width + (x - margin)) * 4;
    data.set(png.data.subarray(from, from + w * 4), row * w * 4);
  }
  return { data, width: w, height: w };
}

test('og-image.png is 1200 × 630', () => {
  assert.equal(`${png.width}x${png.height}`, `${og.WIDTH}x${og.HEIGHT}`);
  assert.equal(og.WIDTH, 1200);
  assert.equal(og.HEIGHT, 630);
});

test('every example code in it scans with both readers, with modules big enough', async () => {
  const codes = og.codes();
  const boxes = og.codeBoxes();
  assert.equal(codes.length, 5);
  assert.ok(codes.some((c) => c.payload.startsWith('WIFI:')), 'a WiFi code');
  assert.ok(codes.some((c) => c.style.logo), 'a code with a logo');
  assert.ok(codes.filter((c) => Render.presetOf(c.style)).length >= 3, 'a few presets');
  for (const [i, code] of codes.entries()) {
    const qr = Render.createQr(code.payload, code.ecl);
    assert.ok(Render.layout(qr.getModuleCount(), boxes[i].size).module >= Render.MIN_SCAN_MODULE, code.label);
    if (code.style.logo) assert.ok(code.style.logo.size <= Render.maxLogoSize(code.ecl), code.label);
    assert.deepEqual(await decodeBoth(crop(boxes[i])), { jsqr: code.payload, zxing: code.payload }, code.label);
  }
});

test('the committed picture is current: its codes are drawn where the script puts them', async () => {
  // Text depends on the fonts on the machine, so only the codes are compared:
  // each one in the PNG decodes (above) and sits on its card, which is plain
  // white just outside it.
  for (const { x, y, size } of og.codeBoxes()) {
    const at = (px, py) => [...png.data.slice((py * png.width + px) * 4, (py * png.width + px) * 4 + 3)];
    for (let i = 0; i < size; i += 4) {
      for (const [px, py] of [[x + i, y - 3], [x + i, y + size + 2], [x - 3, y + i], [x + size + 2, y + i]]) {
        assert.deepEqual(at(px, py), [255, 255, 255], `${px},${py}`);
      }
    }
  }
});

const meta = (attr, name) => {
  const m = new RegExp(`<meta ${attr}="${name}" content="([^"]*)">`).exec(html);
  return m && m[1];
};

test('link preview tags: Open Graph, the Twitter card and the canonical link', () => {
  assert.match(html, new RegExp(`<link rel="canonical" href="${SITE}">`));
  assert.equal(meta('property', 'og:type'), 'website');
  assert.equal(meta('property', 'og:url'), SITE);
  assert.equal(meta('property', 'og:title'), 'Quick QR — QR Code Generator');
  assert.ok(meta('property', 'og:description').length > 50);
  assert.equal(meta('property', 'og:image'), `${SITE}og-image.png`);
  assert.equal(meta('property', 'og:image:width'), '1200');
  assert.equal(meta('property', 'og:image:height'), '630');
  assert.ok(meta('property', 'og:image:alt').length > 20);
  assert.equal(meta('name', 'twitter:card'), 'summary_large_image');
});

test('WebApplication structured data (JSON-LD) that parses and matches the page', () => {
  const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m);
  const data = JSON.parse(m[1]);
  assert.equal(data['@context'], 'https://schema.org');
  assert.equal(data['@type'], 'WebApplication');
  assert.equal(data.name, 'Quick QR');
  assert.equal(data.url, SITE);
  assert.equal(data.image, `${SITE}og-image.png`);
  assert.equal(data.description, meta('property', 'og:description'));
  assert.equal(data.offers.price, '0');
  assert.equal(data.license, 'https://polyformproject.org/licenses/noncommercial/1.0.0/');
});

test('robots.txt allows everything and points to sitemap.xml, which lists the site', () => {
  const robots = fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8');
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.match(robots, new RegExp(`^Sitemap: ${SITE}sitemap.xml$`, 'm'));
  const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  assert.match(sitemap, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.deepEqual([...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((x) => x[1]), [SITE]);
  assert.match(sitemap, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
});
