// Loads the app's script files into Node the same way the page does.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');
const JS = path.join(ROOT, 'assets', 'js');
const LIB = path.join(ROOT, 'assets', 'vendor', 'qrcode-generator', 'qrcode.js');

// The QR library is a plain script that defines a global `qrcode`.
// Render looks it up as a global, just like in the browser.
globalThis.qrcode = require(LIB);

// The bundled reader, which scan.js also finds as a global.
globalThis.jsQR = require(path.join(ROOT, 'assets', 'vendor', 'jsqr', 'jsQR.js'));

// Styled codes are drawn with Path2D, which browsers have and Node doesn't.
// Tests draw on @napi-rs/canvas canvases, so use its Path2D.
globalThis.Path2D = require('@napi-rs/canvas').Path2D;

const QrTypes = require(path.join(JS, 'qr-types.js'));
// qr-parse.js uses QrTypes as a global, as in the browser.
globalThis.QrTypes = QrTypes;
const QrParse = require(path.join(JS, 'qr-parse.js'));
const Contrast = require(path.join(JS, 'contrast.js'));
const Render = require(path.join(JS, 'render.js'));
const Scan = require(path.join(JS, 'scan.js'));
Render.setupLibrary();

// In-memory stand-in for localStorage. `throwing` simulates blocked storage.
function fakeLocalStorage({ throwing = false } = {}) {
  const data = new Map();
  const guard = () => { if (throwing) throw new Error('SecurityError'); };
  return {
    data,
    getItem(k) { guard(); return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { guard(); data.set(k, String(v)); },
    removeItem(k) { guard(); data.delete(k); },
  };
}

// storage.js isn't pure (it uses localStorage and the QrTypes global), so it runs
// in its own context with a fake localStorage.
function loadStore(localStorage = fakeLocalStorage()) {
  const context = vm.createContext({ localStorage, QrTypes, JSON });
  vm.runInContext(fs.readFileSync(path.join(JS, 'storage.js'), 'utf8'), context, { filename: 'storage.js' });
  return { Store: context.Store, localStorage };
}

module.exports = { ROOT, QrTypes, QrParse, Contrast, Render, Scan, loadStore, fakeLocalStorage };
