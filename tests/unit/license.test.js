// The project's license: LICENSE is the unmodified PolyForm Noncommercial
// License 1.0.0 (after its Required Notice line), package.json says so, the
// third-party licenses are only named in their credits and license files, and
// nothing calls this project open source.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

// SHA-256 of PolyForm-Noncommercial-1.0.0.md from github.com/polyformproject/polyform-licenses (tag 1.0.0).
const OFFICIAL = 'c0ea4a896d2c8c394b29f9427589996db826cd501c512279ff0ed3ef48fabbe5';

/** The project's own files: everything but dependencies, test output and the vendored libraries. */
function ownFiles(dir = '') {
  const skip = /^(node_modules|test-results|playwright-report|\.git|assets\/vendor|media)$|^CLAUDE\.md$/;
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (skip.test(rel)) continue;
    if (e.isDirectory()) out.push(...ownFiles(rel));
    else if (/\.(js|json|html|css|md|yml|txt|xml|webmanifest)$|^LICENSE$/.test(e.name) && rel !== 'package-lock.json') out.push(rel);
  }
  return out;
}

test('LICENSE is the Required Notice and the unmodified PolyForm Noncommercial License 1.0.0', () => {
  const text = read('LICENSE');
  const [notice, blank, ...rest] = text.split('\n');
  assert.match(notice, /^Required Notice: Copyright \(c\) \d{4} \S+/);
  assert.equal(blank, '');
  assert.equal(crypto.createHash('sha256').update(rest.join('\n')).digest('hex'), OFFICIAL);
});

test('package.json says PolyForm-Noncommercial-1.0.0', () => {
  assert.equal(JSON.parse(read('package.json')).license, 'PolyForm-Noncommercial-1.0.0');
});

test('MIT and Apache are only named in the third-party credits', () => {
  const found = [];
  for (const f of ownFiles()) {
    if (f === 'tests/unit/license.test.js') continue;
    read(f).split('\n').forEach((line, i) => { if (/\bMIT\b|apache/i.test(line)) found.push(`${f}:${i + 1}`); });
  }
  // README's Credits: one line for each bundled library.
  assert.deepEqual(found.map((x) => x.split(':')[0]), ['README.md', 'README.md']);
  const readme = read('README.md');
  assert.match(readme, /\[qrcode-generator\]\(https:\/\/github\.com\/kazuhikoarase\/qrcode-generator\).*\(MIT License\)/);
  assert.match(readme, /\[jsQR\]\(https:\/\/github\.com\/cozmo\/jsQR\).*\(Apache License 2\.0\)/);
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/vendor/qrcode-generator/LICENSE')));
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/vendor/jsqr/LICENSE')));
});

test('nothing calls this project open source', () => {
  for (const f of ownFiles()) {
    if (f === 'tests/unit/license.test.js') continue;
    assert.doesNotMatch(read(f), /open[\s-]source/i, f);
  }
});
