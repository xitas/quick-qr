// The app's own icons (tools/make-icons.js): every file is present and current,
// the 16 px favicon is sharp (each part of the mark a whole pixel), the
// maskable icons keep the mark inside the safe zone, favicon.svg has a dark
// mode version, and index.html links them.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('pngjs');
const icons = require('../../tools/make-icons.js');

const ROOT = path.join(__dirname, '..', '..');
const read = (name) => fs.readFileSync(path.join(ROOT, icons.DIR, name));
const hex = (d, i) => '#' + [d[i], d[i + 1], d[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('');

/** The images inside an .ico file: [{ size, png }]. */
function icoImages(buf) {
  assert.equal(buf.readUInt16LE(2), 1, 'an icon file');
  const out = [];
  for (let i = 0; i < buf.readUInt16LE(4); i++) {
    const e = 6 + 16 * i;
    const size = buf.readUInt8(e) || 256;
    const png = buf.subarray(buf.readUInt32LE(e + 12), buf.readUInt32LE(e + 12) + buf.readUInt32LE(e + 8));
    out.push({ size, png });
  }
  return out;
}

test('every icon file is there, the right size, and the same as the script makes', () => {
  const built = icons.build();
  const sizes = { 'apple-touch-icon.png': 180, 'icon-192.png': 192, 'icon-512.png': 512, 'maskable-192.png': 192, 'maskable-512.png': 512 };
  for (const [name, data] of Object.entries(built)) {
    const committed = read(name);
    if (name.endsWith('.svg')) {
      assert.equal(committed.toString('utf8').replace(/\r\n/g, '\n'), data.toString('utf8'), `${name}: run npm run icons`);
      continue;
    }
    if (name.endsWith('.png')) {
      const a = PNG.sync.read(committed);
      const b = PNG.sync.read(data);
      assert.equal(a.width, sizes[name], name);
      assert.equal(a.height, sizes[name], name);
      // The same picture (a pixel or two of rounding allowed between platforms).
      let worst = 0;
      for (let i = 0; i < a.data.length; i++) worst = Math.max(worst, Math.abs(a.data[i] - b.data[i]));
      assert.ok(worst <= 2, `${name} differs from what the script makes (by ${worst}): run npm run icons`);
    }
  }
  assert.deepEqual(icoImages(read('favicon.ico')).map((i) => i.size), [16, 32, 48]);
  for (const { size, png } of icoImages(read('favicon.ico'))) {
    const img = PNG.sync.read(Buffer.from(png));
    assert.equal(img.width, size);
  }
});

test('the 16 px favicon is sharp: each unit of the mark is exactly one pixel of tile or mark color', () => {
  const { png } = icoImages(read('favicon.ico')).find((i) => i.size === 16);
  const img = PNG.sync.read(Buffer.from(png));
  // Draw the mark on the 12-unit grid the slow way, from its path data.
  const on = Array.from({ length: 12 }, () => Array(12).fill(0));
  for (const m of icons.markPath().matchAll(/M(\d+) (\d+)(?:h(\d+)v(\d+)h-\d+|v(\d+)h(\d+)v-\d+)z/g)) {
    const [x, y] = [Number(m[1]), Number(m[2])];
    const w = Number(m[3] || m[6]);
    const h = Number(m[4] || m[5]);
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) on[j][i] ^= 1; // even-odd
  }
  let mark = 0;
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 12; x++) {
      const i = ((y + 2) * 16 + (x + 2)) * 4;
      assert.equal(hex(img.data, i), on[y][x] ? icons.COLORS.mark : icons.COLORS.tile, `pixel ${x + 2},${y + 2}`);
      assert.equal(img.data[i + 3], 255);
      mark += on[y][x];
    }
  }
  // Rings, gaps and centres: the finder pattern survives at 16 px.
  assert.equal(on[2][2], 1, 'a centre');
  assert.equal(on[1][1], 0, 'a gap');
  assert.equal(mark, 3 * (16 + 1) + 4 + 2 + 2 + 4);
});

test('the maskable icons are full bleed with the whole mark inside the safe zone', () => {
  for (const name of ['maskable-192.png', 'maskable-512.png']) {
    const img = PNG.sync.read(read(name));
    const s = img.width;
    let markPixels = 0;
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const i = (y * s + x) * 4;
        assert.equal(img.data[i + 3], 255, `${name}: no transparent corners`);
        if (hex(img.data, i) === icons.COLORS.tile) continue;
        markPixels++;
        const r = Math.hypot(x + 0.5 - s / 2, y + 0.5 - s / 2);
        assert.ok(r <= 0.4 * s, `${name}: ${x},${y} is outside the safe zone`);
      }
    }
    assert.ok(markPixels > s * s * 0.05, name);
  }
});

test('the apple-touch icon is square and opaque; the "any" icons are a rounded tile', () => {
  const apple = PNG.sync.read(read('apple-touch-icon.png'));
  assert.equal(apple.data[3], 255, 'iOS shows transparency as black');
  assert.equal(hex(apple.data, 0), icons.COLORS.tile);
  for (const name of ['icon-192.png', 'icon-512.png']) {
    const img = PNG.sync.read(read(name));
    assert.equal(img.data[3], 0, `${name}: rounded corners`);
    const mid = ((img.height >> 1) * img.width + 2) * 4;
    assert.equal(hex(img.data, mid), icons.COLORS.tile);
  }
});

test('favicon.svg is monochrome and has a dark mode version', () => {
  const svg = read('favicon.svg').toString('utf8');
  assert.match(svg, /@media \(prefers-color-scheme:dark\)\{\.tile\{fill:#e8e8e8\}\.mark\{fill:#1c1c1c\}\}/);
  for (const color of svg.match(/#[0-9a-f]{6}/gi)) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    assert.ok(r === g && g === b, `${color} is a gray`);
    assert.ok(r > 0 && r < 255, `${color}: no pure black or white`);
  }
  assert.doesNotMatch(svg, /<script|href=|on\w+=/i);
});

test('index.html links the icons with relative paths, as the script writes them', () => {
  assert.equal(icons.currentLinks(ROOT), icons.headLinks(), 'run npm run icons');
  for (const m of icons.headLinks().matchAll(/href="([^"]+)"/g)) {
    assert.ok(!m[1].startsWith('/'), m[1]);
    assert.ok(fs.existsSync(path.join(ROOT, m[1])), m[1]);
  }
});
