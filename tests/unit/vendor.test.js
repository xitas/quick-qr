// The bundled third-party files must stay byte-identical to their npm releases.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const VENDORED = [
  {
    name: 'qrcode-generator 1.4.4',
    file: 'assets/vendor/qrcode-generator/qrcode.js',
    sha256: '18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780',
  },
  {
    name: 'jsQR 1.4.0',
    file: 'assets/vendor/jsqr/jsQR.js',
    sha256: 'bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859',
    // The tests decode with the npm copy, so it must be the same file the page loads.
    devCopy: 'node_modules/jsqr/dist/jsQR.js',
  },
];

for (const v of VENDORED) {
  test(`${v.name} is unchanged`, () => {
    assert.equal(sha256(path.join(ROOT, v.file)), v.sha256);
    assert.ok(fs.existsSync(path.join(path.dirname(path.join(ROOT, v.file)), 'LICENSE')), 'LICENSE next to it');
    if (v.devCopy) assert.equal(sha256(path.join(ROOT, v.devCopy)), v.sha256, 'same file as the dev dependency');
  });
}

test('the jsQR dev dependency is pinned to the bundled version', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.devDependencies.jsqr, '1.4.0');
});
