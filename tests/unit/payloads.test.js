'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { QrTypes, Render } = require('../helpers/app.js');
const recorded = require('../fixtures/recorded-payloads.json');

const { TYPES } = QrTypes;

// Every field the page's panel would send for a type (readFields reads all named inputs).
const DEFAULTS = {
  text: { content: '' },
  wifi: { ssid: '', security: 'WPA', password: '', hidden: false },
  phone: { phone: '' },
  email: { email: '', subject: '', body: '' },
  vcard: { first: '', last: '', phone: '', email: '', company: '' },
};
const build = (type, fields) => TYPES[type].build({ ...DEFAULTS[type], ...fields });

describe('recorded samples (exact output of the app before the split)', () => {
  for (const c of recorded.cases) {
    test(`${c.type}: ${c.label}`, () => {
      const res = TYPES[c.type].build(c.fields);
      assert.equal(res.status, c.status);
      if (c.status === 'ok') {
        assert.equal(res.payload, c.payload);
        if (c.summary !== undefined) assert.equal(res.summary, c.summary);
        if (c.hint !== undefined) assert.equal(res.hint, c.hint);
      } else {
        assert.equal(res.message, c.message);
        assert.equal(res.field, c.field);
      }
      if (c.renderError) {
        assert.throws(() => Render.createQr(res.payload, 'M'));
      }
    });
  }
});

describe('text and URLs', () => {
  test('URLs with and without https:// are kept exactly as typed', () => {
    assert.equal(build('text', { content: 'https://example.com/a?b=1' }).payload, 'https://example.com/a?b=1');
    assert.equal(build('text', { content: 'http://example.com' }).payload, 'http://example.com');
    assert.equal(build('text', { content: 'example.com' }).payload, 'example.com');
    assert.equal(build('text', { content: 'www.example.com' }).payload, 'www.example.com');
  });

  test('links without a scheme get the https:// tip; full URLs do not', () => {
    const tip = 'Tip: start the link with https:// so every scanner opens it as a website.';
    assert.equal(build('text', { content: 'example.com' }).hint, tip);
    assert.equal(build('text', { content: 'www.example.com/path' }).hint, tip);
    assert.equal(build('text', { content: 'sub.example.co.uk/x' }).hint, tip);
    assert.equal(build('text', { content: 'https://example.com' }).hint, '');
    assert.equal(build('text', { content: 'just some words' }).hint, '');
  });

  test('the summary drops the scheme and is cut to 80 characters', () => {
    assert.equal(build('text', { content: 'HTTPS://Example.com' }).summary, 'Example.com');
    const long = build('text', { content: 'b'.repeat(200) }).summary;
    assert.equal(long.length, 80);
    assert.ok(long.endsWith('…'));
  });

  test('URL problems are reported on the content field', () => {
    for (const content of ['https://a b.com', 'https://nodot', 'https://.example.com', 'https://example.com.', 'www.']) {
      const res = build('text', { content });
      assert.equal(res.status, 'invalid', content);
      assert.equal(res.field, 'content');
    }
    assert.equal(build('text', { content: 'https://exa mple.com' }).message,
      'URLs can’t contain spaces. Check for a stray space or line break.');
  });

  test('plain text with spaces is not treated as a URL', () => {
    assert.equal(build('text', { content: 'see https://example.com' }).status, 'ok');
  });
});

describe('WiFi', () => {
  test('escapes \\ ; , : " in the SSID and password', () => {
    const res = build('wifi', { ssid: 'a\\b;c,d:e"f', password: 'p\\;,:"assword' });
    assert.equal(res.payload, 'WIFI:T:WPA;S:a\\\\b\\;c\\,d\\:e\\"f;P:p\\\\\\;\\,\\:\\"assword;;');
  });

  test('escapeWifi escapes every special character and nothing else', () => {
    assert.equal(QrTypes.escapeWifi('\\;,:"'), '\\\\\\;\\,\\:\\"');
    assert.equal(QrTypes.escapeWifi("plain 'text' = ok!"), "plain 'text' = ok!");
  });

  test('accepts a 64-character hex WPA key in either case', () => {
    assert.equal(build('wifi', { ssid: 'X', password: 'a1B2'.repeat(16) }).status, 'ok');
    assert.equal(build('wifi', { ssid: 'X', password: 'g'.repeat(64) }).status, 'invalid');
  });

  test('WPA passwords must be 8 to 63 characters', () => {
    const msg = 'WPA passwords are 8 to 63 characters long.';
    assert.equal(build('wifi', { ssid: 'X', password: '1234567' }).message, msg);
    assert.equal(build('wifi', { ssid: 'X', password: '12345678' }).status, 'ok');
    assert.equal(build('wifi', { ssid: 'X', password: 'x'.repeat(63) }).status, 'ok');
    assert.equal(build('wifi', { ssid: 'X', password: 'x'.repeat(64) }).message, msg);
    assert.equal(build('wifi', { ssid: 'X', password: 'x'.repeat(64) }).field, 'password');
  });

  test('WEP has no length rule; open networks drop the password', () => {
    assert.equal(build('wifi', { ssid: 'X', security: 'WEP', password: 'a' }).payload, 'WIFI:T:WEP;S:X;P:a;;');
    assert.equal(build('wifi', { ssid: 'X', security: 'nopass', password: 'ignored' }).payload, 'WIFI:T:nopass;S:X;;');
  });

  test('hidden networks add H:true', () => {
    assert.equal(build('wifi', { ssid: 'X', password: 'password', hidden: true }).payload,
      'WIFI:T:WPA;S:X;P:password;H:true;;');
  });
});

describe('phone', () => {
  test('spaces, brackets, dots and dashes are removed; a leading + is kept', () => {
    assert.equal(build('phone', { phone: '+44 (0) 20-7946.0958' }).payload, 'tel:+4402079460958');
    assert.equal(build('phone', { phone: ' (555) 123 4567 ' }).payload, 'tel:5551234567');
  });

  test('3 to 15 digits are allowed', () => {
    assert.equal(build('phone', { phone: '112' }).status, 'ok');
    assert.equal(build('phone', { phone: '12' }).message, 'That phone number looks too short.');
    assert.equal(build('phone', { phone: '1'.repeat(15) }).status, 'ok');
    assert.equal(build('phone', { phone: '1'.repeat(16) }).message, 'That phone number looks too long (15 digits max).');
  });

  test('letters and a + in the middle are rejected', () => {
    for (const phone of ['555-CALL', '12+34', '#123']) {
      assert.equal(build('phone', { phone }).status, 'invalid', phone);
    }
  });
});

describe('email', () => {
  test('subject and body are percent-encoded, including &, ? and emoji', () => {
    const res = build('email', { email: 'a@example.com', subject: 'Q&A? 😀', body: 'x=1&y=2?' });
    assert.equal(res.payload, 'mailto:a@example.com?subject=Q%26A%3F%20%F0%9F%98%80&body=x%3D1%26y%3D2%3F');
    assert.equal(decodeURIComponent(res.payload.split('subject=')[1].split('&')[0]), 'Q&A? 😀');
  });

  test('subject and body are trimmed and left out when blank', () => {
    assert.equal(build('email', { email: 'a@example.com', subject: '  ', body: '\n' }).payload, 'mailto:a@example.com');
    assert.equal(build('email', { email: 'a@example.com', subject: ' Hi ' }).payload, 'mailto:a@example.com?subject=Hi');
  });

  test('addresses need a dot and a 2+ letter ending', () => {
    for (const email of ['a@b', 'a@b.c', 'a b@c.de', '@c.de', 'a@@c.de']) {
      assert.equal(build('email', { email }).status, 'invalid', email);
    }
    assert.equal(build('email', { email: 'first.last+tag@sub.example.museum' }).status, 'ok');
  });
});

describe('vCard', () => {
  test('lines end with \\r\\n and there is no trailing line break', () => {
    const res = build('vcard', { first: 'A', last: 'B' });
    assert.equal(res.payload, 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:B;A;;;\r\nFN:A B\r\nEND:VCARD');
    assert.doesNotMatch(res.payload.replace(/\r\n/g, ''), /[\r\n]/);
  });

  test('escapes \\ , ; in names and company', () => {
    const res = build('vcard', { first: 'a;b', last: 'c,d\\e', company: 'X; Y, Z' });
    assert.match(res.payload, /\r\nN:c\\,d\\\\e;a\\;b;;;\r\n/);
    assert.match(res.payload, /\r\nFN:a\\;b c\\,d\\\\e\r\n/);
    assert.match(res.payload, /\r\nORG:X\\; Y\\, Z\r\n/);
  });

  test('escapeVCard encodes every kind of line break as \\n', () => {
    assert.equal(QrTypes.escapeVCard('a\r\nb\rc\nd'), 'a\\nb\\nc\\nd');
  });

  test('optional fields appear in a fixed order only when filled', () => {
    const res = build('vcard', { first: 'A', phone: '+1 555 123 4567', email: 'a@example.com', company: 'Co' });
    assert.deepEqual(res.payload.split('\r\n'), [
      'BEGIN:VCARD', 'VERSION:3.0', 'N:;A;;;', 'FN:A', 'ORG:Co', 'TEL;TYPE=CELL:+15551234567', 'EMAIL:a@example.com', 'END:VCARD',
    ]);
  });

  test('invalid phone and email are reported on their own fields', () => {
    assert.equal(build('vcard', { first: 'A', phone: 'abc' }).field, 'phone');
    assert.equal(build('vcard', { first: 'A', email: 'abc' }).field, 'email');
  });
});

describe('shortened summaries (fixed bug: emoji were cut in half)', () => {
  test('summaries are cut by visible characters, never splitting an emoji', () => {
    // 80 visible characters fit as they are (this used to be cut mid-emoji).
    assert.equal(build('text', { content: 'a'.repeat(78) + '😀😀' }).summary, 'a'.repeat(78) + '😀😀');
    // 81 are cut to 79 plus the ellipsis.
    const summary = build('text', { content: 'a'.repeat(78) + '😀😀😀' }).summary;
    assert.equal(summary.isWellFormed(), true);
    assert.equal(summary, 'a'.repeat(78) + '😀…');
  });

  test('joined emoji (family, flags, skin tones) stay whole', () => {
    for (const emoji of ['👨‍👩‍👧', '🇵🇰', '👍🏽', 'é']) {
      const summary = QrTypes.truncate('a'.repeat(78) + emoji + 'bb', 80);
      assert.equal(summary, 'a'.repeat(78) + emoji + '…', emoji);
    }
    assert.equal(QrTypes.truncate('short 😀', 80), 'short 😀');
  });

  test('without Intl.Segmenter it still never splits a surrogate pair', () => {
    const vm = require('node:vm');
    const fs = require('node:fs');
    const path = require('node:path');
    const context = vm.createContext({ Intl: {}, URL, encodeURIComponent, decodeURIComponent });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'js', 'qr-types.js'), 'utf8'), context);
    const summary = context.QrTypes.truncate('a'.repeat(78) + '😀😀😀', 80);
    assert.equal(summary, 'a'.repeat(78) + '😀…');
  });
});

describe('email addresses in mailto: links (fixed bug: ? and & broke the link)', () => {
  test('? & % # and spaces are percent-encoded; allowed characters are kept', () => {
    assert.equal(build('email', { email: 'a?b@example.com', subject: 'Hi' }).payload, 'mailto:a%3Fb@example.com?subject=Hi');
    assert.equal(build('email', { email: 'a&b@example.com' }).payload, 'mailto:a%26b@example.com');
    assert.equal(build('email', { email: 'a%b@example.com' }).payload, 'mailto:a%25b@example.com');
    assert.equal(build('email', { email: 'a#b@example.com' }).payload, 'mailto:a%23b@example.com');
    assert.equal(build('email', { email: 'first.last+tag@example.com' }).payload, 'mailto:first.last+tag@example.com');
    assert.equal(build('email', { email: "o'neil!x@example.com" }).payload, "mailto:o'neil!x@example.com");
  });

  test('a mailto parser gets back exactly the address and the subject', () => {
    for (const email of ['a?b@example.com', 'a&subject=x@example.com', 'a%41b@example.com', 'a#b@example.com', 'zoë@exämple.com']) {
      const { payload } = build('email', { email, subject: 'Q&A?' });
      const url = new URL(payload);
      assert.equal(decodeURIComponent(url.pathname), email);
      assert.equal(url.searchParams.get('subject'), 'Q&A?');
      assert.equal([...url.searchParams.keys()].join(), 'subject');
    }
  });
});

describe('email addresses in vCards (fixed bug: EMAIL was not escaped)', () => {
  test('addresses with ; or , are rejected on the email field', () => {
    for (const email of ['a;b@example.com', 'a,b@example.com']) {
      const res = build('vcard', { first: 'A', email });
      assert.equal(res.status, 'invalid', email);
      assert.equal(res.field, 'email');
      assert.equal(res.message, 'Email addresses in a contact card can’t contain ; or ,');
    }
  });

  test('the EMAIL value is escaped like other vCard text', () => {
    const res = build('vcard', { first: 'A', email: 'a\\b@example.com' });
    assert.match(res.payload, /\r\nEMAIL:a\\\\b@example\.com\r\n/);
  });
});

describe('WiFi payload without the password (for history)', () => {
  test('wifiPayload leaves out P: when asked, and keeps everything else', () => {
    const f = { ssid: 'My;Net', security: 'WPA', password: 'secret123', hidden: true };
    assert.equal(QrTypes.wifiPayload(f), 'WIFI:T:WPA;S:My\\;Net;P:secret123;H:true;;');
    assert.equal(QrTypes.wifiPayload(f, { includePassword: false }), 'WIFI:T:WPA;S:My\\;Net;H:true;;');
    assert.equal(QrTypes.wifiPayload({ ...f, security: 'nopass' }), 'WIFI:T:nopass;S:My\\;Net;H:true;;');
  });
});

test('the first message, written in index.html so it shows before the scripts run, is the empty Text tab’s', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'index.html'), 'utf8');
  const shown = /<p id="formMessage"[^>]*>([^<]*)<\/p>/.exec(html)[1];
  assert.equal(shown, QrTypes.TYPES.text.build({ content: '' }).message);
});
