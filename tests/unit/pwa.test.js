// The installed and offline app's decisions (pwa.js): what is kept across
// the reload for a new version (never a WiFi password), and checking it again
// when it comes back.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Batch } = require('../helpers/batch-tools.js');
require('../helpers/app.js');

const JS = path.join(__dirname, '..', '..', 'assets', 'js');
globalThis.Logo = require(path.join(JS, 'logo.js'));
globalThis.Batch = Batch;
globalThis.Library = require(path.join(JS, 'library.js'));
const Pwa = require(path.join(JS, 'pwa.js'));

const PNG_LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const wifi = (over = {}) => ({
  type: 'wifi', fields: { ssid: 'Office', security: 'WPA', password: 'correct-horse-9', hidden: false },
  fg: '#1a3d7c', bg: '#fffdf5', size: 640, ecl: 'Q', style: { modules: 'dots' }, logo: null, ...over,
});

describe('keeping Create mode across the reload for a new version', () => {
  test('a WiFi password is never kept, and the code says it was removed', () => {
    const text = Pwa.forReload(wifi());
    assert.equal(typeof text, 'string');
    assert.doesNotMatch(text, /correct-horse-9/);
    const back = Pwa.fromReload(text);
    assert.equal(back.passwordRemoved, true);
    assert.equal(back.code.type, 'wifi');
    assert.equal(back.code.fields.ssid, 'Office');
    assert.equal(back.code.fields.password, '');
    assert.equal(back.code.fg, '#1a3d7c');
    assert.equal(back.code.style.modules, 'dots');
  });

  test('a WiFi network without a password says nothing about one', () => {
    for (const code of [wifi({ fields: { ssid: 'Open', security: 'nopass', password: '', hidden: false } }),
      wifi({ fields: { ssid: 'Open', security: 'nopass', password: 'left-over', hidden: false } })]) {
      const text = Pwa.forReload(code);
      assert.doesNotMatch(text, /left-over/);
      assert.equal(Pwa.fromReload(text).passwordRemoved, false);
    }
  });

  test('content, colors, size, level, style and logo come back as they were', () => {
    const code = { type: 'text', fields: { content: 'https://example.com/😀' }, fg: '#222222', bg: '#fafafa', size: 768, ecl: 'H',
      style: { modules: 'rounded', eyeFrame: 'circle', eyeBall: 'dot' }, logo: { href: PNG_LOGO, width: 1, height: 1, size: 0.2, pad: 'square' } };
    const back = Pwa.fromReload(Pwa.forReload(code));
    assert.equal(back.passwordRemoved, false);
    assert.deepEqual(back.code.fields, code.fields);
    assert.deepEqual([back.code.fg, back.code.bg, back.code.size, back.code.ecl], ['#222222', '#fafafa', 768, 'H']);
    assert.equal(back.code.style.modules, 'rounded');
    assert.equal(back.code.style.eyeFrame, 'circle');
    assert.equal(back.code.logo.href, PNG_LOGO);
    // No id or dates: it isn't a saved code.
    assert.doesNotMatch(Pwa.forReload(code), /"id"|"created"/);
  });

  test('nothing to keep, and anything damaged or hostile, is checked like any stored data', () => {
    assert.equal(Pwa.forReload(null), null);
    assert.equal(Pwa.forReload({ type: 'nope', fields: {} }), null);
    for (const bad of [null, '', 'not json', '[]', '{"v":2,"code":{}}', '{"v":1}', '{"v":1,"code":{"type":"text","fields":{"content":""}}}']) {
      assert.equal(Pwa.fromReload(bad), null, String(bad));
    }
    // A password slipped into the stored copy is still dropped, and invalid values get defaults.
    const hostile = JSON.stringify({ v: 1, passwordRemoved: false, code: { ...wifi(), fg: 'javascript:alert(1)', size: -4, style: { modules: '<b>' } } });
    const back = Pwa.fromReload(hostile);
    assert.equal(back.code.fields.password, '');
    assert.equal(back.passwordRemoved, true);
    assert.equal(back.code.fg, '#000000');
    assert.equal(back.code.size, 512);
  });
});

describe('shortcuts, opened files and iPhone', () => {
  test('the manifest’s shortcuts open the right mode; anything else is ignored', () => {
    assert.deepEqual(Pwa.launchAction('https://xitas.github.io/quick-qr/?action=scan'), { action: 'scan', mode: 'read', camera: true });
    assert.deepEqual(Pwa.launchAction('./?action=wifi'), { action: 'wifi', mode: 'create', type: 'wifi' });
    assert.deepEqual(Pwa.launchAction('?action=wifi#v1z.abc'), { action: 'wifi', mode: 'create', type: 'wifi' });
    for (const bad of [null, '', 'https://xitas.github.io/quick-qr/', '?action=delete', '?action=__proto__', '?action=toString', '#?action=scan', '?mode=read']) {
      assert.equal(Pwa.launchAction(bad), null, String(bad));
    }
  });

  test('opened files: images to Read, .csv to Batch, .json to Import, anything else nowhere', () => {
    const kind = (name, type = '') => Pwa.fileKind({ name, type });
    assert.equal(kind('photo.jpg', 'image/jpeg'), 'image');
    assert.equal(kind('screen.PNG', 'image/png'), 'image');
    assert.equal(kind('code.webp', ''), 'image');
    assert.equal(kind('codes.csv', 'text/csv'), 'csv');
    assert.equal(kind('codes.csv', 'application/vnd.ms-excel'), 'csv'); // Windows' type for .csv
    assert.equal(kind('quick-qr-library.json', 'application/json'), 'library');
    assert.equal(kind('logo.svg', 'image/svg+xml'), null);
    assert.equal(kind('notes.txt', 'text/plain'), null);
    assert.equal(kind('run.exe', 'application/x-msdownload'), null);
    assert.equal(Pwa.fileKind(null), null);
    assert.equal(Pwa.fileKind({ type: 'image/png' }), null);
  });

  test('iPhone and iPad, including an iPad that says it is a Mac', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    assert.equal(Pwa.isIOS(iphone, 'iPhone', 5), true);
    assert.equal(Pwa.isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5), true);
    assert.equal(Pwa.isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0), false);
    assert.equal(Pwa.isIOS('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 0), false);
  });
});
