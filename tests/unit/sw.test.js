// The service worker (sw.js): its file list must match the files as they are
// now, so a change can't be published without a new cache version. When the
// first test fails, run `npm run build-sw` and commit sw.js.
// It must only ever cache the listed files: never codes, logos, images, CSV
// files or share links.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const build = require('../../tools/build-sw.js');
const Pwa = require('../../assets/js/pwa.js');

const ROOT = build.ROOT;
const SW = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').replace(/\r\n/g, '\n');
const CODE = SW.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''); // without comments
const listed = () => new Function(build.currentBlock(ROOT) + '\n; return FILES;')();

test('sw.js lists every file with its current hash (run `npm run build-sw` if not)', () => {
  assert.equal(build.currentBlock(ROOT), build.filesBlock(ROOT), 'sw.js is out of date: run `npm run build-sw` and commit sw.js');
});

test('it keeps everything the page loads: HTML, CSS, every script, the vendored libraries with their licenses, the icons and the manifest', () => {
  const files = new Set(Object.keys(listed()));
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length > 25);
  for (const ref of refs) assert.ok(files.has(ref), `${ref} is loaded by index.html but not kept`);
  for (const f of ['index.html', 'assets/css/style.css', 'assets/js/batch-worker.js',
    'assets/vendor/qrcode-generator/qrcode.js', 'assets/vendor/qrcode-generator/LICENSE',
    'assets/vendor/jsqr/jsQR.js', 'assets/vendor/jsqr/LICENSE']) assert.ok(files.has(f), f);
  for (const f of fs.readdirSync(path.join(ROOT, 'assets/js'))) assert.ok(files.has('assets/js/' + f), f);
  for (const f of fs.readdirSync(path.join(ROOT, 'assets/icons'))) assert.ok(files.has('assets/icons/' + f), f);
  // The Batch worker's own imports.
  const worker = fs.readFileSync(path.join(ROOT, 'assets/js/batch-worker.js'), 'utf8');
  for (const m of worker.match(/importScripts\(([^)]*)\)/)[1].matchAll(/'([^']+)'/g)) {
    assert.ok(files.has(path.posix.normalize('assets/js/' + m[1])), m[1]);
  }
  if (fs.existsSync(path.join(ROOT, 'manifest.webmanifest'))) {
    assert.ok(files.has('manifest.webmanifest'));
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
    for (const icon of manifest.icons) assert.ok(files.has(icon.src), icon.src);
  }
});

test('nothing else is listed: no tests, tools, README or development files', () => {
  for (const f of Object.keys(listed())) {
    assert.match(f, /^(index\.html|manifest\.webmanifest|assets\/(css|js|vendor|icons)\/)/, f);
    assert.ok(fs.existsSync(path.join(ROOT, f)), f);
  }
});

test('link previews, search files and the README’s pictures are left out', () => {
  const files = Object.keys(listed());
  for (const f of ['og-image.png', 'robots.txt', 'sitemap.xml', 'README.md', 'LICENSE']) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), f);
    assert.ok(!files.includes(f), f);
  }
  assert.ok(!files.some((f) => f.startsWith('media/')));
  assert.deepEqual(build.files().filter((f) => !f.startsWith('assets/') && !f.includes('/')), ['index.html', 'manifest.webmanifest']);
});

test('the service worker only ever caches the listed files, and never user data', () => {
  // The only cache.put is at install, for each listed file under its own address.
  const puts = [...CODE.matchAll(/cache\.put\(([^,]+),/g)].map((m) => m[1].trim());
  assert.deepEqual(puts, ['SCOPE + file']);
  assert.match(CODE, /Object\.keys\(FILES\)\.map\(function \(file\)/);
  // The fetch handler answers listed files and the page itself, from the cache, and keeps nothing.
  const fetchHandler = CODE.slice(CODE.indexOf("addEventListener('fetch'"));
  assert.doesNotMatch(fetchHandler, /\.put\(|caches\.open/);
  assert.match(fetchHandler, /hasOwnProperty\.call\(FILES, file\)/);
  assert.doesNotMatch(CODE, /indexedDB|localStorage|sessionStorage|blob:|importScripts/i);
  // Only this app's caches are deleted.
  assert.match(CODE, /k\.indexOf\(PREFIX\) === 0 && k !== CACHE/);
  // Updates wait for the user: the only skipWaiting answers the page's message.
  assert.equal(CODE.match(/skipWaiting\(\)/g).length, 1);
  assert.match(CODE, /event\.data\.type === 'skip-waiting'\) self\.skipWaiting\(\)/);
});

test('a changed file changes its hash and the cache version; line endings alone do not', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-qr-sw-'));
  try {
    for (const f of build.files(ROOT).concat(['sw.js'])) {
      fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
    }
    const version = (block) => /VERSION = "(\w+)"/.exec(block)[1];
    const before = build.filesBlock(tmp);
    const app = path.join(tmp, 'assets/js/app.js');
    fs.writeFileSync(app, fs.readFileSync(app, 'utf8').replace(/\r?\n/g, '\r\n'));
    assert.equal(build.filesBlock(tmp), before, 'Windows line endings change nothing');
    fs.appendFileSync(app, '\n// changed\n');
    assert.notEqual(version(build.filesBlock(tmp)), version(before));
    // writeBlock updates sw.js in place.
    assert.equal(build.writeBlock(tmp), true);
    assert.equal(build.currentBlock(tmp), build.filesBlock(tmp));
    assert.equal(build.writeBlock(tmp), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('the service worker is only registered over https or on this computer', () => {
  const at = (href) => new URL(href);
  assert.equal(Pwa.canUseServiceWorker(at('https://xitas.github.io/quick-qr/'), true), true);
  for (const href of ['http://localhost:8000/', 'http://127.0.0.1:4173/index.html', 'http://[::1]:8080/']) {
    assert.equal(Pwa.canUseServiceWorker(at(href), true), true, href);
  }
  assert.equal(Pwa.canUseServiceWorker(at('file:///D:/Code/quick-qr/index.html'), true), false);
  assert.equal(Pwa.canUseServiceWorker(at('http://example.com/'), true), false);
  assert.equal(Pwa.canUseServiceWorker(at('https://xitas.github.io/quick-qr/'), false), false, 'no support');
});
