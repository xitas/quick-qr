#!/usr/bin/env node
'use strict';
/*
 * Makes og-image.png, the 1200 × 630 picture shown when a link to Quick QR is
 * shared (Open Graph and Twitter cards). The file is committed; run this
 * again after changing the design or the app's look:
 *
 *     node tools/make-og-image.js        (or: npm run og-image)
 *
 * Monochrome like the app's light theme: the app icon, the name, a tagline
 * and a row of example codes. The codes are drawn by the app's own code
 * (Render.buildSvg, the style presets and QrTypes), so they are exactly what
 * the app makes, and tests/unit/og-image.test.js decodes each one from the
 * committed PNG with two independent readers.
 *
 * og-image.png is for link previews only: the service worker doesn't keep it
 * (tools/build-sw.js lists only what the app itself loads).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FILE = 'og-image.png';
const WIDTH = 1200;
const HEIGHT = 630;

// The app's scripts, loaded the way the page loads them (Render finds the QR
// library as a global).
globalThis.qrcode = require(path.join(ROOT, 'assets/vendor/qrcode-generator/qrcode.js'));
const Render = require(path.join(ROOT, 'assets/js/render.js'));
const QrTypes = require(path.join(ROOT, 'assets/js/qr-types.js'));
const icons = require('./make-icons.js');
Render.setupLibrary();

// The light theme's colors (assets/css/style.css).
const C = { bg: '#f4f4f4', surface: '#ffffff', text: '#1f1f1f', muted: '#5c5c5c', border: '#e2e2e2' };
const FONT = '\'Segoe UI\', Roboto, \'Helvetica Neue\', Arial, sans-serif';

const preset = (id) => Render.PRESETS.find((p) => p.id === id).style;
const build = (type, fields) => QrTypes.TYPES[type].build({ ...fieldsOf(type), ...fields }).payload;
function fieldsOf(type) {
  const defaults = { wifi: { ssid: '', security: 'WPA', password: '', hidden: false }, phone: { phone: '' }, email: { email: '', subject: '', body: '' } };
  return defaults[type] || {};
}

/** An original logo for the example: an off-white coffee cup on a dark tile. */
function logoSvg() {
  const ink = '#f4f4f4';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
    `<rect width="64" height="64" rx="14" fill="${C.text}"/>` +
    `<path d="M14 27h28v9a11 11 0 0 1-11 11h-6a11 11 0 0 1-11-11z" fill="${ink}"/>` +
    `<g fill="none" stroke="${ink}" stroke-width="4" stroke-linecap="round">` +
    '<path d="M42 30h3a5.5 5.5 0 0 1 0 11h-4"/>' +
    '<path d="M23 21c-2-3 2-5 0-9M32 21c-2-3 2-5 0-9"/>' +
    '<path d="M12 53h34"/></g>' +
    '</svg>';
}

function logoStyle() {
  const { Resvg } = require('@resvg/resvg-js');
  const png = Buffer.from(new Resvg(logoSvg(), { fitTo: { mode: 'width', value: 128 } }).render().asPng());
  return { href: `data:image/png;base64,${png.toString('base64')}`, width: 128, height: 128, size: 0.22, pad: 'rounded' };
}

/** The example codes, left to right: a label, the payload and how it's drawn. */
function codes() {
  return [
    { label: 'Link', ecl: 'M', payload: 'https://xitas.github.io/quick-qr/', style: preset('classic') },
    { label: 'Dots', ecl: 'M', payload: build('phone', { phone: '+1 555 0100' }), style: preset('dots') },
    { label: 'Gradient', ecl: 'M', payload: 'Made with Quick QR', style: preset('gradient') },
    { label: 'WiFi', ecl: 'M', payload: build('wifi', { ssid: 'Cafe Guest', password: 'coffee-and-cake' }), style: preset('soft') },
    { label: 'Logo', ecl: 'H', payload: 'https://example.com/hello', style: { ...preset('bold-eyes'), modules: 'square', logo: logoStyle() } },
  ];
}

// Where everything goes, in pixels. Each card holds a code (its quiet zone
// included) and its label underneath.
const LAYOUT = {
  icon: { x: 64, y: 64, size: 96 },
  cards: { x: 64, y: 236, width: 196, height: 244, gap: 23, code: 180, pad: 8 },
};

/** Where each code is drawn: { x, y, size } in the 1200 × 630 picture. */
function codeBoxes() {
  const k = LAYOUT.cards;
  return codes().map((_, i) => ({ x: k.x + i * (k.width + k.gap) + k.pad, y: k.y + k.pad, size: k.code }));
}

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** One code as a nested <svg>, its gradient ids made unique. */
function codeSvg(code, i, box) {
  const qr = Render.createQr(code.payload, code.ecl);
  const svg = Render.buildSvg(qr, box.size, code.style)
    .replace(/^<\?xml[^>]*>\s*/, '')
    .replace(/qr-fill-/g, `og${i}-fill-`)
    .replace('<svg ', `<svg x="${box.x}" y="${box.y}" `);
  return svg.trim();
}

/** The whole picture as SVG. */
function svg() {
  const k = LAYOUT.cards;
  const list = codes();
  const boxes = codeBoxes();
  const ic = LAYOUT.icon;
  const icon = icons.svgFor('tile')
    .replace(/<style>.*?<\/style>/, '')
    .replace('class="tile"', `fill="${icons.COLORS.tile}"`)
    .replace('class="mark"', `fill="${icons.COLORS.mark}"`)
    .replace('<svg ', `<svg x="${ic.x}" y="${ic.y}" width="${ic.size}" height="${ic.size}" `)
    .trim();
  const cards = list.map((code, i) => {
    const x = k.x + i * (k.width + k.gap);
    return `<rect x="${x + 0.5}" y="${k.y + 0.5}" width="${k.width - 1}" height="${k.height - 1}" rx="14" fill="${C.surface}" stroke="${C.border}"/>` +
      codeSvg(code, i, boxes[i]) +
      `<text x="${x + k.width / 2}" y="${k.y + k.height - 20}" text-anchor="middle" font-size="21" font-weight="600" fill="${C.text}">${escape(code.label)}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-family="${FONT}">` +
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="${C.bg}"/>` +
    icon +
    `<text x="184" y="124" font-size="62" font-weight="700" fill="${C.text}">Quick QR</text>` +
    `<text x="186" y="166" font-size="26" fill="${C.muted}">QR codes made in your browser. Nothing you type leaves your device.</text>` +
    cards +
    `<text x="64" y="562" font-size="22" fill="${C.muted}">Links · WiFi · Contacts · Styles and logos · Scan check · Read with the camera · Works offline</text>` +
    `<text x="64" y="596" font-size="22" font-weight="600" fill="${C.text}">xitas.github.io/quick-qr</text>` +
    '</svg>\n';
}

/** The PNG. Fonts come from the system (Segoe UI on Windows). */
function png() {
  const { Resvg } = require('@resvg/resvg-js');
  const r = new Resvg(svg(), { font: { loadSystemFonts: true, defaultFontFamily: 'Segoe UI' }, fitTo: { mode: 'original' } });
  return Buffer.from(r.render().asPng());
}

module.exports = { FILE, WIDTH, HEIGHT, LAYOUT, codes, codeBoxes, svg, png, logoSvg };

if (require.main === module) {
  fs.writeFileSync(path.join(ROOT, FILE), png());
  console.log(FILE);
}
