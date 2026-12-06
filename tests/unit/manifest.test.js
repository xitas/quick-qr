// The app manifest (manifest.webmanifest): valid JSON with the names, scope,
// colors from the light theme, every icon present at its stated size, the two
// shortcuts, and the file types the installed app opens.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('pngjs');
const Pwa = require('../../assets/js/pwa.js');

const ROOT = path.join(__dirname, '..', '..');
const text = fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8');
const manifest = JSON.parse(text);
const css = fs.readFileSync(path.join(ROOT, 'assets/css/style.css'), 'utf8');
const lightBg = /:root \{[^}]*--bg: (#[0-9a-f]{6});/.exec(css)[1];

test('names, description, start_url and scope (relative: /quick-qr/ on GitHub Pages), standalone', () => {
  assert.equal(manifest.name, 'Quick QR');
  assert.equal(manifest.short_name, 'Quick QR');
  assert.ok(manifest.short_name.length <= 12);
  assert.ok(manifest.description.length > 30 && manifest.description.length < 200);
  assert.equal(manifest.id, './');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(new URL(manifest.scope, 'https://xitas.github.io/quick-qr/manifest.webmanifest').href, 'https://xitas.github.io/quick-qr/');
  assert.equal(manifest.display, 'standalone');
  for (const v of Object.values(manifest).filter((x) => typeof x === 'string')) assert.ok(!v.startsWith('/'), v);
});

test('the colors match the light theme', () => {
  assert.equal(manifest.background_color, lightBg);
  assert.equal(manifest.theme_color, lightBg);
  const meta = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/name="theme-color" content="(#[0-9a-f]{6})"/)[1];
  assert.equal(manifest.theme_color, meta);
});

test('every icon is there, a PNG of the size it says, with "any" and "maskable" at 192 and 512', () => {
  const icons = manifest.icons.concat(...manifest.shortcuts.map((s) => s.icons || []));
  for (const icon of icons) {
    const file = path.join(ROOT, icon.src);
    assert.ok(fs.existsSync(file), icon.src);
    assert.equal(icon.type, 'image/png');
    const png = PNG.sync.read(fs.readFileSync(file));
    assert.equal(`${png.width}x${png.height}`, icon.sizes, icon.src);
  }
  assert.deepEqual(manifest.icons.map((i) => `${i.purpose} ${i.sizes}`), ['any 192x192', 'any 512x512', 'maskable 192x192', 'maskable 512x512']);
});

test('the shortcuts open Read mode with the camera, and a new WiFi code', () => {
  assert.deepEqual(manifest.shortcuts.map((s) => s.name), ['Scan a QR code', 'New WiFi code']);
  assert.deepEqual(Pwa.launchAction(manifest.shortcuts[0].url), { action: 'scan', mode: 'read', camera: true });
  assert.deepEqual(Pwa.launchAction(manifest.shortcuts[1].url), { action: 'wifi', mode: 'create', type: 'wifi' });
  // The inline <head> script picks the same mode before first paint.
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /\[\?&\]action=\(scan\|wifi\)/);
});

test('files the installed app opens: images, .csv and library .json, each with somewhere to go', () => {
  assert.equal(manifest.file_handlers.length, 1);
  const { action, accept } = manifest.file_handlers[0];
  assert.equal(action, './');
  for (const [type, exts] of Object.entries(accept)) {
    for (const ext of exts) assert.ok(Pwa.fileKind({ name: 'file' + ext, type }), `${type} ${ext}`);
  }
  assert.deepEqual(Object.keys(accept).sort(), ['application/json', 'image/gif', 'image/jpeg', 'image/png', 'image/webp', 'text/csv']);
  assert.deepEqual(manifest.launch_handler, { client_mode: 'focus-existing' });
  // No share target: it would mean the service worker holding people's images.
  assert.equal(manifest.share_target, undefined);
});
