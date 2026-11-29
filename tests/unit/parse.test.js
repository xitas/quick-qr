// QrParse: decoded QR text back to a type and fields (the reverse of qr-types.js).
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const url = require('node:url');
const { QrTypes, QrParse } = require('../helpers/app.js');
const recorded = require('../fixtures/recorded-payloads.json');

const DEFAULTS = {
  text: { content: '' },
  wifi: { ssid: '', security: 'WPA', password: '', hidden: false },
  phone: { phone: '' },
  email: { email: '', subject: '', body: '' },
  vcard: { first: '', last: '', phone: '', email: '', company: '' },
  sms: { phone: '', message: '' },
  geo: { lat: '', lng: '', name: '' },
};
const build = (type, fields) => QrTypes.TYPES[type].build({ ...DEFAULTS[type], ...fields });

// The fields a code really contains once built (trimmed, normalized), which
// is what parsing can give back.
function canonical(type, f) {
  f = { ...DEFAULTS[type], ...f };
  switch (type) {
    case 'text': return { content: f.content.trim() };
    case 'wifi': return { ssid: f.ssid, security: f.security, password: f.security === 'nopass' ? '' : f.password, hidden: !!f.hidden };
    case 'phone': return { phone: QrTypes.normalisePhone(f.phone.trim()) };
    case 'email': return { email: f.email.trim(), subject: f.subject.trim(), body: f.body.trim() };
    case 'vcard': return {
      first: f.first.trim(), last: f.last.trim(),
      phone: f.phone.trim() ? QrTypes.normalisePhone(f.phone.trim()) : '',
      email: f.email.trim(), company: f.company.trim(),
    };
    case 'sms': return { phone: QrTypes.normalisePhone(f.phone.trim()), message: f.message.trim() };
    case 'geo': return { lat: QrTypes.normaliseNumber(f.lat), lng: QrTypes.normaliseNumber(f.lng), name: f.name.trim() };
    default: throw new Error(type);
  }
}

function assertRoundTrip(type, fields, label) {
  const built = build(type, fields);
  assert.equal(built.status, 'ok', label);
  const parsed = QrParse.parse(built.payload);
  assert.equal(parsed.type, type, label);
  assert.deepEqual({ ...parsed.fields }, canonical(type, fields), label);
  // And building again from the parsed fields gives the same code.
  assert.equal(build(parsed.type, parsed.fields).payload, built.payload, label);
}

describe('round trip: built, then parsed, gives the same type and fields', () => {
  for (const c of recorded.cases.filter((x) => x.status === 'ok' && !x.renderError)) {
    test(`${c.type}: ${c.label}`, () => assertRoundTrip(c.type, c.fields, c.label));
  }
});

describe('fuzz: random fields with special characters and emoji', () => {
  let seed = 20261128;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (s) => s[Math.floor(rand() * s.length)];
  const NASTY = ['\\', ';', ',', ':', '"', "'", '?', '&', '%', '#', '=', '+', '/', '@', '\n', ' ', 'é', 'ü', '😀', '👨‍👩‍👧', 'اردو', '中', '<', '>', '{', '}', 'x', 'Y', '7'];
  const str = (min, max, pool = NASTY) => {
    const n = min + Math.floor(rand() * (max - min + 1));
    let out = '';
    for (let i = 0; i < n; i++) out += pick(pool);
    return out;
  };
  const LOCAL = 'abcxyz0123._-+!$&\'*=?^{}|~%#'.split('');
  const genEmail = () => `${str(1, 8, LOCAL)}@${str(1, 6, 'abcdefg'.split(''))}.${pick(['com', 'org', 'co.uk', 'museum'])}`;
  const genPhone = () => (rand() < 0.5 ? '+' : '') + str(3, 12, '0123456789 ()-.'.split('')).replace(/^\D+/, '1');

  const generators = {
    text: () => ({ content: str(1, 40) }),
    wifi: () => {
      const security = pick(['WPA', 'WEP', 'nopass']);
      return { ssid: str(1, 20), security, password: security === 'WPA' ? str(8, 30) : str(1, 20), hidden: rand() < 0.5 };
    },
    phone: () => ({ phone: genPhone() }),
    email: () => ({ email: genEmail(), subject: str(0, 30), body: str(0, 60) }),
    vcard: () => ({
      first: str(1, 12), last: str(0, 12), company: str(0, 16),
      phone: rand() < 0.7 ? genPhone() : '',
      email: rand() < 0.7 ? genEmail().replace(/[;,]/g, '') : '',
    }),
    sms: () => ({ phone: genPhone(), message: str(0, 40) }),
    geo: () => {
      // Random coordinates written with "." or "," and 0–6 decimals.
      const coord = (max) => {
        const v = (rand() * 2 - 1) * max;
        const s = v.toFixed(Math.floor(rand() * 7));
        return rand() < 0.3 ? s.replace('.', ',') : s;
      };
      return { lat: coord(90), lng: coord(180), name: rand() < 0.6 ? str(0, 20) : '' };
    },
  };

  for (const type of Object.keys(generators)) {
    test(`${type}: 300 random codes`, () => {
      let checked = 0;
      for (let i = 0; i < 300; i++) {
        const fields = generators[type]();
        if (build(type, fields).status !== 'ok') continue; // the builder rejects it, so nothing to read back
        assertRoundTrip(type, fields, JSON.stringify(fields));
        checked++;
      }
      assert.ok(checked > 150, `only ${checked} valid samples`);
    });
  }
});

describe('codes made by other apps', () => {
  const parse = (t) => QrParse.parse(t);

  test('WiFi with fields in a different order, quotes, WPA2 and no type', () => {
    assert.deepEqual({ ...parse('WIFI:S:Home Net;T:WPA2;P:pass\\;word;H:true;;').fields },
      { ssid: 'Home Net', security: 'WPA', password: 'pass;word', hidden: true });
    assert.deepEqual({ ...parse('WIFI:P:"secret12";S:"Cafe";T:WPA;;').fields },
      { ssid: 'Cafe', security: 'WPA', password: 'secret12', hidden: false });
    assert.equal(parse('WIFI:S:Open;;').fields.security, 'nopass');
    assert.equal(parse('wifi:t:wep;s:Old;p:abcde;;').fields.security, 'WEP');
    assert.equal(parse('WIFI:T:SAE;S:New;P:password1;;').details.security, 'SAE');
  });

  test('WiFi escapes \\ ; , : " are undone', () => {
    const p = parse('WIFI:T:WPA;S:a\\\\b\\;c\\,d\\:e\\"f;P:p\\\\\\;\\,\\:\\"assword;;');
    assert.equal(p.fields.ssid, 'a\\b;c,d:e"f');
    assert.equal(p.fields.password, 'p\\;,:"assword');
  });

  test('vCard 2.1 with LF line endings and quoted-printable UTF-8', () => {
    const p = parse([
      'BEGIN:VCARD', 'VERSION:2.1',
      'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=B6rg',
      'FN:Jörg Müller', 'TEL;CELL:+49 30 1234567', 'TEL;WORK:+49 30 7654321',
      'EMAIL;INTERNET:joerg@example.de', 'ORG:Beispiel GmbH;Vertrieb', 'END:VCARD',
    ].join('\n'));
    assert.equal(p.kind, 'vcard');
    assert.deepEqual({ ...p.fields }, { first: 'Jörg', last: 'Müller', phone: '+49 30 1234567', email: 'joerg@example.de', company: 'Beispiel GmbH' });
  });

  test('vCard 4.0 with tel: URIs, groups, folded lines and escapes', () => {
    const p = parse([
      'BEGIN:VCARD', 'VERSION:4.0', 'FN:Jane Q. Public', 'N:Public;Jane;Q.;;',
      'TEL;VALUE=uri;TYPE="voice,cell":tel:+1-555-123-4567',
      'item1.EMAIL;TYPE=work:jane@example.com',
      'NOTE:This note is folded\r\n  across two lines\\, with a comma',
      'ORG:Example\\, Inc.', 'END:VCARD',
    ].join('\r\n'));
    assert.deepEqual({ ...p.fields }, { first: 'Jane', last: 'Public', phone: '+1-555-123-4567', email: 'jane@example.com', company: 'Example, Inc.' });
    assert.equal(p.details.note, 'This note is folded across two lines, with a comma');
    assert.equal(p.details.middle, 'Q.');
  });

  test('vCard with only FN uses it as the name', () => {
    const p = parse('BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Cher\r\nEND:VCARD');
    assert.equal(p.type, 'vcard');
    assert.equal(p.fields.first, 'Cher');
  });

  test('MECARD contacts', () => {
    const p = parse('MECARD:N:Doe,John;TEL:+15551234567;EMAIL:john@example.com;ORG:Acme\\; Ltd;;');
    assert.deepEqual({ ...p.fields }, { first: 'John', last: 'Doe', phone: '+15551234567', email: 'john@example.com', company: 'Acme; Ltd' });
  });

  test('MATMSG and mailto: with several recipients, cc and upper case', () => {
    const m = parse('MATMSG:TO:a@example.com;SUB:Hello\\: you;BODY:Hi\\; there;;');
    assert.deepEqual({ ...m.fields }, { email: 'a@example.com', subject: 'Hello: you', body: 'Hi; there' });
    const t = parse('MAILTO:a@example.com,b@example.com?cc=c@example.com&SUBJECT=Q%26A&body=1+1');
    assert.equal(t.fields.email, 'a@example.com');
    assert.deepEqual([...t.details.to], ['a@example.com', 'b@example.com']);
    assert.equal(t.details.cc, 'c@example.com');
    assert.equal(t.fields.subject, 'Q&A');
    assert.equal(t.fields.body, '1+1'); // RFC 6068: "+" is a plus, not a space
    assert.equal(parse('mailto:?to=x@example.com&subject=Hi').fields.email, 'x@example.com');
  });

  test('mailto: subject and body are percent-decoded, including emoji', () => {
    const p = parse('mailto:name@example.com?subject=Hi%20%F0%9F%98%80&body=Line%201%0ALine%202');
    assert.equal(p.fields.subject, 'Hi 😀');
    assert.equal(p.fields.body, 'Line 1\nLine 2');
  });

  test('tel:, sms: and SMSTO:', () => {
    assert.deepEqual({ ...parse('TEL:+1-555-123-4567').fields }, { phone: '+1-555-123-4567' });
    assert.equal(parse('tel:+15551234567').kind, 'phone');
    const s1 = parse('SMSTO:+15551234567:Hello: there');
    assert.deepEqual({ kind: s1.kind, ...s1.details }, { kind: 'sms', phone: '+15551234567', body: 'Hello: there' });
    const s2 = parse('sms:+15551234567?body=Hi%20there');
    assert.deepEqual({ ...s2.details }, { phone: '+15551234567', body: 'Hi there' });
    assert.equal(parse('sms:+15551234567;?&body=iOS').details.body, 'iOS');
    // SMS has its own tab now.
    assert.deepEqual({ type: s1.type, ...s1.fields }, { type: 'sms', phone: '+15551234567', message: 'Hello: there' });
  });

  test('geo:', () => {
    assert.deepEqual({ ...parse('geo:37.786971,-122.399677').details }, { lat: 37.786971, lon: -122.399677, alt: null, label: '' });
    assert.deepEqual({ ...parse('geo:51.5,-0.12,30;u=10?q=Big+Ben%20Tower').details }, { lat: 51.5, lon: -0.12, alt: 30, label: 'Big Ben Tower' });
  });

  test('URLs: the domain is found as written, and only http(s) is safe', () => {
    const u = parse('https://user:pw@sub.example.com:8443/a/b?c=1#d');
    assert.equal(u.kind, 'url');
    assert.deepEqual({ ...u.details.parts }, { before: 'https://user:pw@', host: 'sub.example.com', after: ':8443/a/b?c=1#d' });
    assert.equal(u.details.userinfo, true);
    assert.equal(u.details.safe, true);
    assert.equal(parse('http://example.com').details.parts.after, '');
    for (const bad of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'intent://x#Intent;end', 'ftp://example.com/x']) {
      const p = parse(bad);
      assert.equal(p.kind, 'url', bad);
      assert.equal(p.details.safe, false, bad);
    }
  });

  test('punycode domains are decoded and flagged', () => {
    const p = parse('https://xn--pple-43d.com/login');
    assert.equal(p.details.hostUnicode, 'аpple.com'); // Cyrillic "а"
    assert.equal(p.details.punycode, true);
    assert.equal(p.details.parts.host, 'аpple.com');
    assert.equal(parse('https://example.com').details.punycode, false);
    // Unicode written in the address is turned into punycode by the URL parser, and back.
    assert.equal(parse('https://münchen.de').details.hostUnicode, 'münchen.de');
  });

  test('decodeHostname agrees with Node’s IDNA decoder', () => {
    for (const host of ['xn--mnchen-3ya.de', 'xn--pple-43d.com', 'xn--80ak6aa92e.com', 'xn--fiqs8s.xn--fiqz9s', 'xn--wgv71a119e.jp', 'example.com']) {
      assert.equal(QrParse.decodeHostname(host).unicode, url.domainToUnicode(host), host);
    }
    assert.equal(QrParse.decodeHostname('xn--!!!.com').unicode, 'xn--!!!.com'); // malformed: left as it was
  });

  test('plain text, including text with colons', () => {
    for (const t of ['Hello world', 'Note: buy milk', 'Ünïcødé 😀', '12:30 at the café', '']) {
      const p = parse(t);
      assert.equal(p.kind, 'text', t);
      assert.deepEqual({ ...p.fields }, { content: t });
    }
  });
});

describe('damaged input falls back to plain text without throwing', () => {
  const cases = [
    'WIFI:', 'WIFI:T:WPA;P:secret;;', 'WIFI:S:', 'WIFI:;;;;:::\\',
    'BEGIN:VCARD', 'BEGIN:VCARD\r\nVERSION:3.0\r\nEND:VCARD', 'BEGIN:VCARD\nN;ENCODING=QUOTED-PRINTABLE:=FF=FE\nEND:VCARD',
    'MECARD:', 'MECARD:TEL:123;;', 'MATMSG:SUB:x;;',
    'mailto:', 'mailto:%E0%A4%A', 'mailto:a@b.com?subject=%ZZ',
    'tel:', 'tel:abc', 'TEL:%', 'sms:', 'SMSTO:', 'sms:abc?body=%E0',
    'geo:', 'geo:999,999', 'geo:abc,def', 'geo:1,2,3,4', 'geo:1,',
    'https://', 'http://[::1', 'https:// spaced.com',
    '\u0000\u0001￿', '\uD800 lone surrogate', 'x'.repeat(5000),
  ];
  for (const raw of cases) {
    test(JSON.stringify(raw.slice(0, 40)), () => {
      let p;
      assert.doesNotThrow(() => { p = QrParse.parse(raw); });
      assert.ok(['text', 'url'].includes(p.kind), `${raw.slice(0, 30)} → ${p.kind}`);
      assert.equal(p.raw, raw);
      assert.equal(p.type, 'text');
      assert.equal(p.fields.content, raw);
    });
  }

  test('random garbage after every prefix never throws', () => {
    let seed = 7;
    const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const chars = 'WIFI:;\\,"%=&?@#\r\n abcTSPH01é😀'.split('');
    const prefixes = ['WIFI:', 'MECARD:', 'MATMSG:', 'mailto:', 'tel:', 'sms:', 'SMSTO:', 'geo:', 'BEGIN:VCARD\r\n', 'https://', 'javascript:', ''];
    for (let i = 0; i < 3000; i++) {
      let s = prefixes[i % prefixes.length];
      const n = Math.floor(rand() * 40);
      for (let j = 0; j < n; j++) s += chars[Math.floor(rand() * chars.length)];
      const p = QrParse.parse(s);
      assert.equal(p.raw, s);
      // Whatever it found, its Create fields always build a valid code or keep the raw text.
      if (p.type !== 'text') assert.equal(build(p.type, p.fields).status, 'ok', s);
    }
  });

  test('non-string input is treated as empty text', () => {
    for (const v of [null, undefined, 42, {}, []]) assert.equal(QrParse.parse(v).kind, 'text');
  });
});

describe('the qr-parse.js file itself', () => {
  test('runs without document or window', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const context = vm.createContext({ QrTypes, URL, TextEncoder, TextDecoder });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'js', 'qr-parse.js'), 'utf8'), context);
    assert.equal(context.QrParse.parse('tel:+15551234567').type, 'phone');
  });
});

describe('describe(): what Read mode shows', () => {
  const view = (t) => QrParse.describe(QrParse.parse(t));
  const rows = (t) => view(t).rows.map((r) => [r.label, r.value, r.secret]);

  test('a title for every kind', () => {
    const titles = {
      'https://example.com': 'Link', 'WIFI:S:x;;': 'WiFi network', 'MECARD:N:Doe,J;;': 'Contact',
      'mailto:a@example.com': 'Email', 'tel:+15551234567': 'Phone number', 'SMSTO:+1555123:hi': 'Text message',
      'geo:1,2': 'Location', 'hello': 'Text',
    };
    for (const [t, title] of Object.entries(titles)) assert.equal(view(t).title, title, t);
  });

  test('WiFi: the password is a secret row; open networks have none', () => {
    assert.deepEqual(rows('WIFI:T:WPA;S:Home;P:secret12;H:true;;'), [
      ['Network', 'Home', false], ['Security', 'WPA / WPA2 / WPA3', false],
      ['Hidden network', 'Yes', false], ['Password', 'secret12', true],
    ]);
    assert.deepEqual(rows('WIFI:T:nopass;S:Cafe;;'), [['Network', 'Cafe', false], ['Security', 'None (open)', false]]);
    assert.equal(rows('WIFI:T:SAE;S:New;P:password1;;')[1][1], 'WPA3 (SAE)');
  });

  test('contacts list every phone and email, and offer the .vcf', () => {
    const raw = 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nORG:Acme\r\nTITLE:Boss\r\nTEL;TYPE=CELL:+15551234567\r\nTEL;TYPE=WORK:+15557654321\r\nEMAIL:jane@example.com\r\nEND:VCARD';
    const v = view(raw);
    assert.deepEqual(v.rows.map((r) => [r.label, r.value]), [
      ['Name', 'Jane Doe'], ['Phone', '+15551234567'], ['Phone', '+15557654321'],
      ['Email', 'jane@example.com'], ['Company', 'Acme'], ['Job title', 'Boss'],
    ]);
    assert.equal(v.vcf, raw); // a vCard is saved exactly as scanned
    assert.equal(v.vcfName, 'Jane-Doe.vcf');
    // MECARD is turned into a vCard file.
    const m = view('MECARD:N:Müller,Jörg;TEL:+4930123;;');
    assert.match(m.vcf, /^BEGIN:VCARD\r\nVERSION:3\.0\r\nN:Müller;Jörg;;;\r\n/);
    assert.equal(m.vcfName, 'Jörg-Müller.vcf');
    assert.equal(view('BEGIN:VCARD\r\nFN:../../etc/passwd <x>\r\nEND:VCARD').vcfName, 'etc-passwd-x.vcf');
  });

  test('email, phone, SMS and location rows', () => {
    assert.deepEqual(rows('mailto:a@example.com,b@example.com?cc=c@example.com&subject=Hi&body=Line%201%0ALine%202').map((r) => r.slice(0, 2)), [
      ['To', 'a@example.com, b@example.com'], ['Cc', 'c@example.com'], ['Subject', 'Hi'], ['Message', 'Line 1\nLine 2'],
    ]);
    assert.deepEqual(rows('tel:+15551234567').map((r) => r.slice(0, 2)), [['Number', '+15551234567']]);
    assert.deepEqual(rows('SMSTO:+15551234567:See you').map((r) => r.slice(0, 2)), [['Number', '+15551234567'], ['Message', 'See you']]);
    assert.deepEqual(rows('geo:51.5,-0.12,30?q=Big+Ben').map((r) => r.slice(0, 2)), [
      ['Latitude', '51.5'], ['Longitude', '-0.12'], ['Altitude', '30 m'], ['Label', 'Big Ben'],
    ]);
  });

  test('links: only http(s) can be opened; other schemes, punycode and @ get warnings', () => {
    const ok = view('https://example.com/a');
    assert.deepEqual({ ...ok.link, parts: { ...ok.link.parts } }, { href: 'https://example.com/a', canOpen: true, parts: { before: 'https://', host: 'example.com', after: '/a' } });
    assert.deepEqual(ok.warnings, []);
    for (const bad of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox', 'file:///c:/x']) {
      const v = view(bad);
      assert.equal(v.link.canOpen, false, bad);
      assert.match(v.warnings[0], /^This isn’t a web address: it starts with “[a-z]+:”/, bad);
    }
    assert.match(view('https://xn--pple-43d.com').warnings[0], /shows as аpple\.com but is really xn--pple-43d\.com, so it may imitate another site/);
    assert.match(view('https://www.bank.com@evil.example/login').warnings[0], /This link goes to evil\.example\./);
  });

  test('HTML in a code stays plain text', () => {
    const t = '<img src=x onerror=alert(1)>';
    const v = view(t);
    assert.equal(v.title, 'Text');
    assert.deepEqual(v.rows, []);
    assert.equal(QrParse.parse(t).raw, t);
    assert.equal(rows('WIFI:S:<b>bold</b>;;')[0][1], '<b>bold</b>');
  });
});

describe('read, then create: the parsed fields build the same payload', () => {
  test('kinds without their own tab use the Text tab with the exact text', () => {
    for (const raw of ['https://example.com/a?b=1#c', 'Hello world', 'اردو 😀', 'javascript:alert(1)']) {
      const p = QrParse.parse(raw);
      assert.equal(p.type, 'text', raw);
      assert.equal(build(p.type, p.fields).payload, raw, raw);
    }
  });

  test('our own codes of every type come back exactly', () => {
    const payloads = [
      'WIFI:T:WPA;S:My\\;Net;P:p\\:ss\\\\word;H:true;;', 'WIFI:T:nopass;S:Cafe;;', 'WIFI:T:WEP;S:Old;P:abcde;;',
      'tel:+15551234567', 'mailto:a%3Fb@example.com?subject=Hi%20%26%20bye&body=Line%201%0ALine%202',
      'BEGIN:VCARD\r\nVERSION:3.0\r\nN:O\\\\Brien\\, Jr.;Jo\\;hn;;;\r\nFN:Jo\\;hn O\\\\Brien\\, Jr.\r\nORG:Acme\\; Inc\r\nTEL;TYPE=CELL:+442079460958\r\nEMAIL:jo@example.co.uk\r\nEND:VCARD',
    ];
    for (const raw of payloads) {
      const p = QrParse.parse(raw);
      assert.notEqual(p.type, 'text', raw);
      assert.equal(build(p.type, p.fields).payload, raw, raw);
    }
  });
});
