// Share links: round trips for every type (emoji included), the WiFi password
// left out by default, the checksum, cut-off and damaged links, the
// uncompressed fallback, and checking every value.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Batch, Exporter } = require('../helpers/batch-tools.js');
const { QrTypes, Render } = require('../helpers/app.js');
const { makeGenerators } = require('../helpers/roundtrip.js');

const JS = path.join(__dirname, '..', '..', 'assets', 'js');
globalThis.Logo = require(path.join(JS, 'logo.js'));
globalThis.Batch = Batch;
globalThis.Library = require(path.join(JS, 'library.js'));
globalThis.Exporter = Exporter;
const ShareLink = require(path.join(JS, 'share.js'));

const code = (type, fields, over = {}) => ({ type, fields, fg: '#1a3d7c', bg: '#fffdf5', size: 640, ecl: 'Q', style: { modules: 'dots', eyeFrame: 'circle', eyeBall: 'dot' }, ...over });
const payloadOf = (c) => QrTypes.TYPES[c.type].build(c.fields).payload;

describe('round trips', () => {
  test('every type, with emoji and other scripts, comes back as the same code and style', async () => {
    const gens = makeGenerators();
    let checked = 0;
    for (const type of Object.keys(gens)) {
      for (let i = 0; i < 25; i++) {
        const fields = { ...Batch.FIELDS[type].reduce((o, f) => ({ ...o, [f.name]: f.kind === 'checkbox' ? false : f.kind === 'select' ? f.options[0] : '' }), {}), ...gens[type]() };
        const c = code(type, fields);
        if (QrTypes.TYPES[type].build(fields).status !== 'ok') continue;
        const hash = await ShareLink.encode(c, { includePassword: true });
        assert.match(hash, /^#v1[zu]\.[0-9a-f]{8}\.[A-Za-z0-9_-]+$/);
        const back = await ShareLink.decode(hash);
        assert.ok(back.code, `${type}: ${hash.slice(0, 40)}`);
        // The same code as the original, once its values are checked the way saved codes are.
        const expected = Library.check({ ...c, v: 1 }, { rememberWifiPasswords: true });
        assert.equal(payloadOf(back.code), payloadOf(expected));
        assert.deepEqual([back.code.fg, back.code.bg, back.code.size, back.code.ecl, back.code.style], ['#1a3d7c', '#fffdf5', 640, 'Q', c.style]);
        checked++;
      }
    }
    assert.ok(checked > 150, `${checked} links`);
  });

  test('emoji and non-Latin text survive exactly', async () => {
    const c = code('text', { content: 'Café 😀 👨‍👩‍👧 اردو 中文 — “quotes” & <tags>' });
    const back = await ShareLink.decode(await ShareLink.encode(c));
    assert.equal(back.code.fields.content, c.fields.content);
    assert.equal(payloadOf(back.code), payloadOf(c));
  });

  test('without CompressionStream, the link isn’t compressed and still opens', async () => {
    const c = code('text', { content: 'https://example.com/' + 'a'.repeat(200) });
    const plain = await ShareLink.encode(c, { compress: false });
    assert.match(plain, /^#v1u\./);
    assert.equal((await ShareLink.decode(plain)).code.fields.content, c.fields.content);
    const packed = await ShareLink.encode(c);
    assert.match(packed, /^#v1z\./);
    assert.ok(packed.length < plain.length);
  });
});

describe('WiFi passwords', () => {
  const wifi = code('wifi', { ssid: 'Office', security: 'WPA', password: 'correct-horse-9', hidden: false });

  test('left out unless the user asks, and the link says which', async () => {
    const without = await ShareLink.decode(await ShareLink.encode(wifi));
    assert.equal(without.code.fields.password, '');
    assert.equal(without.code.passwordIncluded, false);
    assert.equal(without.code.passwordOmitted, true);
    const hash = await ShareLink.encode(wifi);
    assert.doesNotMatch(Buffer.from(hash.split('.')[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('latin1'), /correct-horse/);
    const withPw = await ShareLink.decode(await ShareLink.encode(wifi, { includePassword: true }));
    assert.equal(withPw.code.fields.password, 'correct-horse-9');
    assert.equal(withPw.code.passwordIncluded, true);
  });

  test('a link claiming no password can’t smuggle one in', async () => {
    const data = { t: 'wifi', f: { ssid: 'Office', security: 'WPA', password: 'sneaky123' }, c: ['#000000', '#ffffff'], s: 512, e: 'M', y: {}, p: 0 };
    const json = new TextEncoder().encode(JSON.stringify(data));
    const hash = `#v1u.${Exporter.crc32(json).toString(16).padStart(8, '0')}.${ShareLink.toBase64url(json)}`;
    assert.equal((await ShareLink.decode(hash)).code.fields.password, '');
  });
});

describe('damaged links', () => {
  const c = code('text', { content: 'https://example.com/a-fairly-long-link-to-share?with=query&and=more' });

  test('a link cut off anywhere is refused', async () => {
    for (const compress of [true, false]) {
      const hash = await ShareLink.encode(c, { compress });
      for (let len = 1; len < hash.length; len++) {
        const out = await ShareLink.decode(hash.slice(0, len));
        assert.equal(out.code, undefined, `${compress} cut at ${len}`);
        assert.equal(out.error, 'incomplete');
      }
    }
  });

  test('a changed character, a wrong checksum or version, or junk is refused', async () => {
    const hash = await ShareLink.encode(c);
    const [head, crc, data] = hash.split('.');
    const flip = (s, i) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
    for (const bad of [
      `${head}.${flip(crc, 3)}.${data}`, `${head}.${crc}.${flip(data, 10)}`, `${head}.${crc}.${data}!`,
      `#v2z.${crc}.${data}`, `#v1x.${crc}.${data}`, '#v1', '#', '', 'v1z.00000000.AAAA', '#v1u.00000000.',
      `#v1u.${crc}.${'A'.repeat(9000)}`, null, undefined, 42,
    ]) {
      assert.deepEqual(await ShareLink.decode(bad), { error: 'incomplete' }, String(bad).slice(0, 40));
    }
  });

  test('a link whose content isn’t a code is refused; bad values get defaults', async () => {
    const make = (data) => {
      const json = new TextEncoder().encode(JSON.stringify(data));
      return `#v1u.${Exporter.crc32(json).toString(16).padStart(8, '0')}.${ShareLink.toBase64url(json)}`;
    };
    for (const data of [{ t: 'constructor', f: {} }, { t: '__proto__', f: {} }, { t: 'text', f: { content: '' } }, { t: 'text', f: 'x' }, [], 'text', null]) {
      assert.deepEqual(await ShareLink.decode(make(data)), { error: 'incomplete' }, JSON.stringify(data));
    }
    const out = await ShareLink.decode(make({ t: 'text', f: { content: 'hi', evil: '<script>' }, c: ['red', 42], s: 1e9, e: 'Z', y: { modules: 'hearts', quiet: -3, logo: { href: 'https://evil.example' } }, extra: 1 }));
    assert.deepEqual(out.code, { type: 'text', fields: { content: 'hi' }, fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M', style: {}, passwordIncluded: false, passwordOmitted: false });
  });
});

describe('the link’s address', () => {
  test('the page’s own address, or the online version when opened from disk', () => {
    assert.equal(ShareLink.baseUrl({ protocol: 'https:', origin: 'https://xitas.github.io', pathname: '/quick-qr/' }), 'https://xitas.github.io/quick-qr/');
    assert.equal(ShareLink.baseUrl({ protocol: 'http:', origin: 'http://127.0.0.1:4173', pathname: '/index.html' }), 'http://127.0.0.1:4173/index.html');
    assert.equal(ShareLink.baseUrl({ protocol: 'file:', origin: 'null', pathname: '/D:/Code/quick-qr/index.html' }), 'https://xitas.github.io/quick-qr/');
    assert.equal(ShareLink.isShareHash('#v1z.abc'), true);
    assert.equal(ShareLink.isShareHash('#main'), false);
  });
});

void Render;
