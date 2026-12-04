// Saved codes: the record format, migration, and checking every field (stored
// records and imported files are untrusted), the WiFi password rule, copies,
// and search and sort.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Batch } = require('../helpers/batch-tools.js');
const { QrTypes, Render } = require('../helpers/app.js');

const JS = path.join(__dirname, '..', '..', 'assets', 'js');
globalThis.Logo = require(path.join(JS, 'logo.js'));
globalThis.Batch = Batch;
const Library = require(path.join(JS, 'library.js'));

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const good = (over = {}) => ({
  v: 1, id: 'abc123', name: 'Shop door', type: 'text', fields: { content: 'https://example.com/shop' },
  fg: '#112233', bg: '#FFEEDD', size: 640, ecl: 'Q', style: { modules: 'dots' }, logo: null,
  created: 1700000000000, updated: 1700000000000, ...over,
});

describe('the record format', () => {
  test('a good record comes back as it was (colors lowercased)', () => {
    const r = Library.check(good());
    assert.deepEqual(r, { ...good(), bg: '#ffeedd', logo: null });
  });

  test('records without a version are version 1; newer versions than this page knows are refused', () => {
    const { v, ...old } = good();
    assert.equal(v, 1);
    assert.equal(Library.check(old).v, 1);
    assert.equal(Library.check(good({ v: 2 })), null);
    assert.equal(Library.check(good({ v: 'one' })), null);
  });

  test('a migration step runs for older records', () => {
    // Pretend the format is at version 2, with a step from 1.
    const saved = { ...Library.MIGRATIONS };
    Library.MIGRATIONS[0] = (r) => ({ ...r, v: 1, name: `${r.name} (migrated)` });
    try {
      assert.deepEqual(Library.migrate({ v: 0, name: 'x' }), { v: 1, name: 'x (migrated)' });
      assert.equal(Library.migrate({ v: -1, name: 'x' }), null); // no step from there
    } finally {
      for (const k of Object.keys(Library.MIGRATIONS)) delete Library.MIGRATIONS[k];
      Object.assign(Library.MIGRATIONS, saved);
    }
  });
});

describe('checking every field', () => {
  test('wrong types, unknown and prototype type names are refused', () => {
    for (const type of ['nope', 'constructor', '__proto__', 'toString', 'hasOwnProperty', 42, null, ['text']]) {
      assert.equal(Library.check(good({ type })), null, String(type));
    }
    for (const bad of [null, 'text', 42, [], ['a']]) assert.equal(Library.check(bad), null, JSON.stringify(bad));
    assert.equal(Library.check(good({ fields: 'https://x' })), null);
    assert.equal(Library.check(good({ fields: null })), null);
    assert.equal(Library.check(good({ fields: { content: '' } })), null, 'no code from empty content');
  });

  test('unknown keys are dropped; values of the wrong type become their defaults', () => {
    // As stored or imported data arrives: from JSON, where "__proto__" is an ordinary key.
    const fields = JSON.parse('{"ssid":"Home","security":"WEP","password":"abcde","hidden":"yes","evil":"<script>","__proto__":{"x":1}}');
    const r = Library.check(good({ type: 'wifi', fields, extra: 'dropped' }), { rememberWifiPasswords: true });
    assert.deepEqual(r.fields, { ssid: 'Home', security: 'WEP', password: 'abcde', hidden: false });
    // A number isn't a password; an open network needs none.
    assert.equal(Library.check(good({ type: 'wifi', fields: { ssid: 'Cafe', security: 'nopass', password: 12345 } }), { rememberWifiPasswords: true }).fields.password, '');
    // WEP with no password isn't a code at all.
    assert.equal(Library.check(good({ type: 'wifi', fields: { ssid: 'Home', security: 'WEP', password: 12345 } }), { rememberWifiPasswords: true }), null);
    assert.equal('extra' in r, false);
    assert.equal(Library.check(good({ type: 'wifi', fields: { ssid: 'Home', security: 'WPA2-Enterprise', password: 'secret12' } }), { rememberWifiPasswords: true }).fields.security, 'WPA');
  });

  test('out-of-range and malformed values fall back', () => {
    const r = Library.check(good({ fg: 'red', bg: '#12', size: 99999, ecl: 'X', created: -5, updated: 'now', id: '../../etc', style: { modules: 'hearts', quiet: 99, eyeColor: 'url(x)' } }));
    assert.deepEqual([r.fg, r.bg, r.size, r.ecl], ['#000000', '#ffffff', 512, 'M']);
    assert.ok(r.created > 1700000000000 && r.updated > 1700000000000);
    assert.match(r.id, /^c[a-z0-9]+$/);
    assert.deepEqual(r.style, {});
    for (const size of [100, 2000, 512.5, '512']) assert.equal(Library.check(good({ size })).size, 512, String(size));
  });

  test('names: cleaned, shortened, and made from the content when empty', () => {
    assert.equal(Library.check(good({ name: '  Tab\there\u0000 and\nnewline  ' })).name, 'Tab here and newline');
    assert.equal(Library.check(good({ name: 'x'.repeat(500) })).name.length, 100);
    assert.equal(Library.check(good({ name: '' })).name, 'example.com/shop');
    assert.equal(Library.check(good({ name: { toString: () => 'x' } })).name, 'example.com/shop');
  });

  test('long field values are cut to a limit', () => {
    const r = Library.check(good({ type: 'vcard', fields: { first: 'Ada', note: 'n'.repeat(10000) } }));
    assert.equal(r.fields.note.length, 4000);
  });

  test('logos: PNG and cleaned SVG data URLs only; a logo needs a level that allows one', () => {
    assert.equal(Library.check(good({ logo: { href: PNG, width: 1, height: 1, size: 0.2, pad: 'circle' } })).logo.pad, 'circle');
    for (const href of ['https://evil.example/logo.png', 'data:text/html;base64,PHNjcmlwdD4=', 'javascript:alert(1)', 'data:image/png;base64,***']) {
      assert.equal(Library.check(good({ logo: { href, width: 1, height: 1 } })).logo, null, href);
    }
    const evil = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" onload="alert(1)"><script>alert(2)</script><image href="https://evil.example/t.png"/><circle r="2"/></svg>';
    const r = Library.check(good({ logo: { href: 'data:image/svg+xml;base64,' + Buffer.from(evil).toString('base64'), width: 4, height: 4, size: 0.2, pad: 'square' }, ecl: 'L' }));
    const svg = Buffer.from(r.logo.href.split(',')[1], 'base64').toString('utf8');
    assert.doesNotMatch(svg, /script|onload|evil|<image/);
    assert.match(svg, /<circle r="2">/);
    assert.equal(r.ecl, 'H', 'no logo at L');
    assert.equal(Library.check(good({ logo: { href: 'data:image/svg+xml;base64,' + Buffer.from('<html/>').toString('base64'), width: 1, height: 1 } })).logo, null);
  });
});

describe('WiFi passwords', () => {
  const wifi = good({ type: 'wifi', fields: { ssid: 'Home', security: 'WPA', password: 'hunter2pass', hidden: false } });

  test('left out unless the option is on, and the record says so', () => {
    const off = Library.check(wifi);
    assert.equal(off.fields.password, '');
    assert.equal(off.passwordOmitted, true);
    const on = Library.check(wifi, { rememberWifiPasswords: true });
    assert.equal(on.fields.password, 'hunter2pass');
    assert.equal(on.passwordOmitted, undefined);
    const open = Library.check(good({ type: 'wifi', fields: { ssid: 'Cafe', security: 'nopass' } }));
    assert.equal(open.passwordOmitted, undefined);
  });

  test('make() follows the same rule', () => {
    const code = { type: 'wifi', fields: { ssid: 'Home', security: 'WPA', password: 'hunter2pass', hidden: false }, fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M', style: {} };
    assert.equal(Library.make(code, { name: 'Home' }).fields.password, '');
    assert.equal(Library.make(code, { name: 'Home', rememberWifiPasswords: true }).fields.password, 'hunter2pass');
  });
});

describe('copies, search and sort', () => {
  const list = [
    Library.check(good({ id: 'a', name: 'Shop door', created: 3 })),
    Library.check(good({ id: 'b', name: 'apple', type: 'phone', fields: { phone: '+1 555 000' }, created: 1 })),
    Library.check(good({ id: 'c', name: 'Zebra WiFi', type: 'wifi', fields: { ssid: 'Z', security: 'nopass' }, created: 2 })),
  ];

  test('a copy gets a new id and a name that isn’t taken', () => {
    const copy = Library.duplicate(list[0], { existingNames: ['Shop door', 'Shop door (copy)'] });
    assert.notEqual(copy.id, list[0].id);
    assert.equal(copy.name, 'Shop door (copy 2)');
    assert.deepEqual(copy.fields, list[0].fields);
  });

  test('newest first, by name (ignoring case), or by type; search by name or type', () => {
    assert.deepEqual(Library.view(list).map((r) => r.id), ['a', 'c', 'b']);
    assert.deepEqual(Library.view(list, { sort: 'name' }).map((r) => r.id), ['b', 'a', 'c']);
    assert.deepEqual(Library.view(list, { sort: 'type' }).map((r) => r.id), ['b', 'a', 'c']); // Phone, Text / URL, WiFi
    assert.deepEqual(Library.view(list, { query: 'WIFI' }).map((r) => r.id), ['c']);
    assert.deepEqual(Library.view(list, { query: 'phone' }).map((r) => r.id), ['b']);
    assert.deepEqual(Library.view(list, { query: 'nothing' }), []);
  });
});

void QrTypes;
void Render;
