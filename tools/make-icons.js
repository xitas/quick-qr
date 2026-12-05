#!/usr/bin/env node
'use strict';
/*
 * Makes Quick QR's own icons from the QR mark in the header, and writes the
 * <head> links between the app-icon markers in index.html. The files are
 * committed; run this again after changing the design:
 *
 *     node tools/make-icons.js        (or: npm run icons)
 *
 * Then run `npm run build-sw`, since the icons are part of what the service
 * worker keeps for offline use.
 *
 * The design is the header's mark on a 12-unit grid: three finder squares
 * (a 1-unit ring, a 1-unit gap and a 1-unit centre) and four data blocks. At
 * 16 px each unit is exactly one pixel, so the favicon stays sharp and
 * readable. Monochrome, from the light theme's colors: an off-white mark on a
 * dark gray tile. favicon.svg swaps them in dark mode, so it stands out on a
 * dark tab bar.
 *
 * Files (assets/icons/):
 *   favicon.ico            16, 32 and 48 px (PNG inside)
 *   favicon.svg            any size, with the dark mode version
 *   apple-touch-icon.png   180 px, square (iOS rounds the corners itself)
 *   icon-192.png, icon-512.png           rounded tile, for "any" use
 *   maskable-192.png, maskable-512.png   full bleed, the mark inside the safe zone
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DIR = 'assets/icons/';

// The light theme's colors (--text and --bg), and the dark theme's for favicon.svg.
const COLORS = {
  tile: '#1f1f1f',
  mark: '#f4f4f4',
  darkTile: '#e8e8e8',
  darkMark: '#1c1c1c',
};

/** The mark: 12 × 12 units. Each finder is a ring with a centre dot (even-odd fill). */
function markPath() {
  const finder = (x, y) => `M${x} ${y}h5v5h-5z M${x + 1} ${y + 1}v3h3v-3z M${x + 2} ${y + 2}h1v1h-1z`;
  const block = (x, y, w, h) => `M${x} ${y}h${w}v${h}h-${w}z`;
  return [finder(0, 0), finder(7, 0), finder(0, 7),
    block(7, 7, 2, 2), block(10, 7, 2, 1), block(7, 10, 1, 2), block(10, 10, 2, 2)].join(' ');
}

/**
 * The layouts, in grid units: the canvas is `grid` units wide, the mark
 * (12 units) starts at `offset`, and the tile's corner radius is `radius`
 * (0: full bleed).
 * - favicon and "any" icons: a rounded tile, the mark at 75%.
 * - apple: full bleed, the mark at 60%.
 * - maskable: full bleed, the mark at 50%, so its corners (6√2 ≈ 8.5 units
 *   from the centre) stay inside the safe zone (a circle of 40% of 24 = 9.6).
 */
const LAYOUTS = {
  tile: { grid: 16, offset: 2, radius: 3 },
  apple: { grid: 20, offset: 4, radius: 0 },
  maskable: { grid: 24, offset: 6, radius: 0 },
};

function svgFor(layout, { dark = false } = {}) {
  const { grid, offset, radius } = LAYOUTS[layout];
  const tile = radius
    ? `<rect class="tile" width="${grid}" height="${grid}" rx="${radius}"/>`
    : `<rect class="tile" width="${grid}" height="${grid}"/>`;
  const style = dark
    ? `.tile{fill:${COLORS.tile}}.mark{fill:${COLORS.mark}}@media (prefers-color-scheme:dark){.tile{fill:${COLORS.darkTile}}.mark{fill:${COLORS.darkMark}}}`
    : `.tile{fill:${COLORS.tile}}.mark{fill:${COLORS.mark}}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${grid} ${grid}"><style>${style}</style>` +
    `${tile}<path class="mark" fill-rule="evenodd" transform="translate(${offset} ${offset})" d="${markPath()}"/></svg>\n`;
}

/** An SVG drawn at `size` px, as PNG bytes (resvg, a development dependency). */
function png(svg, size) {
  const { Resvg } = require('@resvg/resvg-js');
  // resvg doesn't apply <style> rules reliably: inline the light colors as fill attributes.
  const plain = svg
    .replace(/<style>.*?<\/style>/, '')
    .replace('class="tile"', `fill="${COLORS.tile}"`)
    .replace('class="mark"', `fill="${COLORS.mark}"`);
  return Buffer.from(new Resvg(plain, { fitTo: { mode: 'width', value: size } }).render().asPng());
}

/** An .ico file holding PNG images (supported by every current browser and Windows). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // 1: icon
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2);      // no palette
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);   // planes
    header.writeUInt16LE(32, e + 6);  // bits per pixel
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

/** Every icon file: { name: Buffer }. */
function build() {
  const tile = svgFor('tile');
  return {
    'favicon.ico': ico([16, 32, 48].map((size) => ({ size, data: png(tile, size) }))),
    'favicon.svg': Buffer.from(svgFor('tile', { dark: true })),
    'apple-touch-icon.png': png(svgFor('apple'), 180),
    'icon-192.png': png(tile, 192),
    'icon-512.png': png(tile, 512),
    'maskable-192.png': png(svgFor('maskable'), 192),
    'maskable-512.png': png(svgFor('maskable'), 512),
  };
}

const START = '<!-- app-icon: written by tools/make-icons.js -->';
const END = '<!-- /app-icon -->';

/** The <head> links. Relative paths: the site lives in a folder on GitHub Pages. */
function headLinks() {
  return [
    START,
    `<link rel="icon" href="${DIR}favicon.ico" sizes="32x32">`,
    `<link rel="icon" href="${DIR}favicon.svg" type="image/svg+xml">`,
    `<link rel="apple-touch-icon" href="${DIR}apple-touch-icon.png">`,
    END,
  ].map((l) => '  ' + l).join('\n');
}

/** The links block as it is in index.html now. */
function currentLinks(root = ROOT) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  const a = html.lastIndexOf('\n', html.indexOf(START)) + 1;
  const b = html.indexOf(END);
  if (a <= 0 || b < a) throw new Error('index.html has no app-icon markers');
  return html.slice(a, b + END.length);
}

function writeAll(root = ROOT) {
  fs.mkdirSync(path.join(root, DIR), { recursive: true });
  for (const [name, data] of Object.entries(build())) {
    fs.writeFileSync(path.join(root, DIR, name), data);
    console.log(DIR + name);
  }
  const file = path.join(root, 'index.html');
  const html = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(file, html.replace(currentLinks(root), headLinks()));
  console.log('index.html: <head> links written');
}

module.exports = { DIR, COLORS, LAYOUTS, markPath, svgFor, png, ico, build, headLinks, currentLinks };

if (require.main === module) writeAll();
