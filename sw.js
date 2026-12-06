/*
 * Quick QR — service worker: keeps the app's own files so it works offline.
 * Registered by pwa-view.js over https or on localhost only; opened from disk
 * (file://) there is none.
 *
 * It never keeps anything the user makes or reads: no codes, logos, images,
 * CSV files or share links. Those stay in the page (and, when the user saves
 * them, in its IndexedDB and localStorage). Only the files listed below are
 * ever cached, all of them when this version installs.
 *
 * The list, with a hash of each file's contents, is written by
 * tools/build-sw.js (npm run build-sw); a unit test fails if a file changed
 * without it.
 *
 * - The files are kept in a cache named after the version. Other versions'
 *   caches are deleted when a new version activates.
 * - A new version waits until the user clicks Reload in the page (the
 *   "skip-waiting" message): nothing reloads by itself.
 * - Share links live in the address's hash, which never reaches the service
 *   worker or a server.
 */
'use strict';

// <files> written by tools/build-sw.js; do not edit by hand
var VERSION = "27def8168371";
var FILES = {
  "index.html": "90e98bf9b3ad2882",
  "manifest.webmanifest": "ecaeeff8a927a351",
  "assets/css/style.css": "777b649dde87ff29",
  "assets/js/app.js": "0388055d57310671",
  "assets/js/batch-view.js": "09ed42b1f88dd42a",
  "assets/js/batch-worker.js": "8350c93b3811013d",
  "assets/js/batch.js": "5a7dc3f2b198410a",
  "assets/js/camera.js": "1db88162c0879b1c",
  "assets/js/card.js": "35c6447e69ba9dde",
  "assets/js/contrast.js": "c6845351a2b8503f",
  "assets/js/export.js": "9f18e03bf7d9b663",
  "assets/js/jsqr-capture.js": "1d107b55360ee563",
  "assets/js/library-db.js": "f9edc07b91f5c9b5",
  "assets/js/library.js": "fc59644b5c97d00f",
  "assets/js/logo.js": "57e8fb0006b621b5",
  "assets/js/print.js": "49c0ce23361e57f3",
  "assets/js/pwa-view.js": "60fc70beb6bdb71b",
  "assets/js/pwa.js": "3e143045d8ce7a84",
  "assets/js/qr-parse.js": "ee9cc825f967c87a",
  "assets/js/qr-types.js": "7e7d060673cad55d",
  "assets/js/read.js": "3191864bfc5444c3",
  "assets/js/render.js": "7436efd48204bcda",
  "assets/js/saved-view.js": "281bdaa14dfb9bc1",
  "assets/js/scan.js": "67fac868bcac7dc6",
  "assets/js/share-view.js": "865ff8b2f76b14fa",
  "assets/js/share.js": "6eae757e1aadd4c9",
  "assets/js/storage.js": "71d3883a53f96007",
  "assets/js/theme.js": "8d2d8d7087dae667",
  "assets/vendor/jsqr/LICENSE": "c6596eb7be8581c1",
  "assets/vendor/jsqr/jsQR.js": "bc40c8a15196236b",
  "assets/vendor/qrcode-generator/LICENSE": "3a850fa5f08101db",
  "assets/vendor/qrcode-generator/qrcode.js": "18ae399f81182bc9",
  "assets/icons/apple-touch-icon.png": "8258f95c5790466a",
  "assets/icons/favicon.ico": "3efebe26251e7cc6",
  "assets/icons/favicon.svg": "8763b2a9e1a97bed",
  "assets/icons/icon-192.png": "dde559d59d53e7ef",
  "assets/icons/icon-512.png": "5f8df3671e6d15ad",
  "assets/icons/maskable-192.png": "cd256d247bc2fc1a",
  "assets/icons/maskable-512.png": "921bd6108ae3d1c6"
};
// </files>

var PREFIX = 'quick-qr-';
var CACHE = PREFIX + VERSION;
var SCOPE = self.registration.scope; // https://xitas.github.io/quick-qr/
var INDEX = SCOPE + 'index.html';

self.addEventListener('install', function (event) {
  // Each file is fetched fresh (the hash in the query gets past HTTP caches)
  // and kept under its plain address.
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return Promise.all(Object.keys(FILES).map(function (file) {
      return fetch(new Request(SCOPE + file + '?v=' + FILES[file], { cache: 'no-cache' })).then(function (response) {
        if (!response.ok) throw new Error('Could not fetch ' + file);
        return cache.put(SCOPE + file, response);
      });
    }));
  }));
});

self.addEventListener('activate', function (event) {
  // Only this app's caches from other versions go.
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) {
      return k.indexOf(PREFIX) === 0 && k !== CACHE;
    }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('message', function (event) {
  // The page asks the waiting version to take over, after the user clicked Reload.
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin || url.href.indexOf(SCOPE) !== 0) return;
  var file = decodeURIComponent(url.pathname.slice(new URL(SCOPE).pathname.length));

  // The page itself, with any query (the manifest's shortcuts): the kept index.html.
  if (req.mode === 'navigate' && (file === '' || file === 'index.html')) {
    event.respondWith(caches.match(INDEX, { cacheName: CACHE }).then(function (kept) {
      return kept || fetch(req);
    }));
    return;
  }
  if (Object.prototype.hasOwnProperty.call(FILES, file)) {
    event.respondWith(caches.match(SCOPE + file, { cacheName: CACHE }).then(function (kept) {
      return kept || fetch(req);
    }));
  }
  // Anything else goes to the network as usual, and is never kept.
});
