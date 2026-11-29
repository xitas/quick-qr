// The extra contact fields: job title, website, address and note (vCard 3.0).
// Every card is also read with an independent parser (ical.js reads vCard).
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const ICAL = require('ical.js');
const { QrTypes, Render } = require('../helpers/app.js');
const { fakeCanvas, decodeBoth } = require('../helpers/pixels.js');
const recorded = require('../fixtures/recorded-payloads.json');

const EMPTY = { first: '', last: '', phone: '', email: '', company: '', title: '', url: '', street: '', city: '', region: '', postal: '', country: '', note: '' };
const build = (f) => QrTypes.TYPES.vcard.build({ ...EMPTY, ...f });

// Read a card with ical.js: the value of each property (unescaped, unfolded).
function readCard(payload) {
  const card = new ICAL.Component(ICAL.parse(payload));
  const v = (name) => card.getFirstPropertyValue(name);
  return { title: v('title'), url: v('url'), adr: v('adr'), note: v('note'), org: v('org'), fn: v('fn') };
}

const FULL = {
  first: 'Jane', last: 'Doe', phone: '+1 555 123 4567', email: 'jane@example.com', company: 'Acme',
  title: 'Head of Design, R&D; Europe', url: 'https://example.com/jane?x=1,2;3',
  street: '1 Main St; Unit 2', city: 'Springfield', region: 'IL', postal: '62701', country: 'USA',
  note: 'Met at the conference.\nLikes coffee ☕ — and a long note that goes well past seventy-five bytes, so it folds.',
};

describe('new fields', () => {
  test('the right vCard 3.0 properties, in order', () => {
    const lines = build(FULL).payload.replace(/\r\n /g, '').split('\r\n');
    assert.deepEqual(lines.map((l) => l.split(/[;:]/)[0]), [
      'BEGIN', 'VERSION', 'N', 'FN', 'ORG', 'TITLE', 'TEL', 'EMAIL', 'URL', 'ADR', 'NOTE', 'END',
    ]);
  });

  test('text values are escaped; the website (a URI) is not', () => {
    const lines = build(FULL).payload.replace(/\r\n /g, '').split('\r\n');
    assert.ok(lines.includes('TITLE:Head of Design\\, R&D\\; Europe'));
    assert.ok(lines.includes('URL:https://example.com/jane?x=1,2;3'));
    assert.ok(lines.includes('ADR;TYPE=WORK:;;1 Main St\\; Unit 2;Springfield;IL;62701;USA'));
    assert.ok(lines.some((l) => l.startsWith('NOTE:Met at the conference.\\nLikes coffee')));
  });

  test('an independent parser reads every field back exactly', () => {
    const card = readCard(build(FULL).payload);
    assert.equal(card.title, FULL.title);
    assert.equal(card.url, FULL.url);
    assert.equal(card.note, FULL.note);
    // ADR: post office box, extended address, street, city, region, postal code, country.
    assert.deepEqual([...card.adr], ['', '', FULL.street, 'Springfield', 'IL', '62701', 'USA']);
    assert.equal(card.fn, 'Jane Doe');
  });

  test('part of an address keeps the other parts empty, in place', () => {
    const lines = build({ first: 'A', city: 'Lahore', country: 'Pakistan' }).payload.split('\r\n');
    assert.ok(lines.includes('ADR;TYPE=WORK:;;;Lahore;;;Pakistan'));
  });

  test('long lines fold at 75 bytes, short ones are unchanged', () => {
    const payload = build({ first: 'A', note: 'é😀 '.repeat(40) }).payload;
    for (const line of payload.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
    assert.equal(readCard(payload).note, 'é😀 '.repeat(40).trim());
  });

  test('a website with spaces is rejected on its field', () => {
    const res = build({ first: 'A', url: 'https://exa mple.com' });
    assert.deepEqual([res.status, res.field, res.message], ['invalid', 'url', 'Website addresses can’t contain spaces.']);
  });

  test('cards without the new fields are exactly as before', () => {
    for (const c of recorded.cases.filter((x) => x.type === 'vcard' && x.status === 'ok')) {
      assert.equal(build(c.fields).payload, c.payload, c.label);
    }
  });
});

test('a full card scans with both readers', async () => {
  const { payload } = build(FULL);
  const canvas = fakeCanvas();
  Render.drawToCanvas(canvas, Render.createQr(payload, 'M'), 800, '#000000', '#ffffff');
  assert.deepEqual(await decodeBoth({ data: canvas.data, width: 800, height: 800 }), { jsqr: payload, zxing: payload });
});
