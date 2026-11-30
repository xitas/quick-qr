// Shared by the quick parser tests (tests/unit) and the slow ones (tests/slow):
// building, the fields a built code really holds, round trips, fuzz
// generators and random garbage.
'use strict';

const assert = require('node:assert/strict');
const { QrTypes, QrParse } = require('./app.js');

const DEFAULTS = {
  text: { content: '' },
  wifi: { ssid: '', security: 'WPA', password: '', hidden: false },
  phone: { phone: '' },
  email: { email: '', subject: '', body: '' },
  vcard: {
    first: '', last: '', phone: '', email: '', company: '', title: '', url: '',
    street: '', city: '', region: '', postal: '', country: '', note: '',
  },
  sms: { phone: '', message: '' },
  geo: { lat: '', lng: '', name: '' },
  event: { title: '', startDate: '', startTime: '', endDate: '', endTime: '', allDay: false, location: '', description: '' },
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
      title: f.title.trim(), url: f.url.trim(),
      street: f.street.trim(), city: f.city.trim(), region: f.region.trim(), postal: f.postal.trim(), country: f.country.trim(),
      note: f.note.trim(),
    };
    case 'event': return {
      title: f.title.trim(), allDay: !!f.allDay,
      startDate: f.startDate, startTime: f.allDay ? '' : f.startTime,
      endDate: f.endDate, endTime: f.allDay ? '' : f.endTime,
      location: f.location.trim(), description: f.description.trim(),
    };
    case 'sms': return { phone: QrTypes.normalisePhone(f.phone.trim()), message: f.message.trim() };
    case 'geo': return { lat: QrTypes.normaliseNumber(f.lat), lng: QrTypes.normaliseNumber(f.lng), name: f.name.trim() };
    default: throw new Error(type);
  }
}

function inZone(tz, fn) {
  const before = process.env.TZ;
  process.env.TZ = tz;
  try { return fn(); } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
}

function assertRoundTrip(type, fields, label) {
  if (type === 'event') return inZone('Asia/Karachi', () => assertRoundTripHere(type, fields, label));
  return assertRoundTripHere(type, fields, label);
}

function assertRoundTripHere(type, fields, label) {
  const built = build(type, fields);
  assert.equal(built.status, 'ok', label);
  const parsed = QrParse.parse(built.payload);
  assert.equal(parsed.type, type, label);
  assert.deepEqual({ ...parsed.fields }, canonical(type, fields), label);
  // And building again from the parsed fields gives the same code.
  assert.equal(build(parsed.type, parsed.fields).payload, built.payload, label);
}

// Random fields with special characters and emoji, for each type.
// The same seed always gives the same sequence.
function makeGenerators() {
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
      title: rand() < 0.5 ? str(0, 16) : '',
      url: rand() < 0.5 ? `https://${str(1, 8, 'abcdefgh'.split(''))}.example/${str(0, 8, 'ab;,?&=%#'.split(''))}` : '',
      street: rand() < 0.5 ? str(0, 20) : '', city: rand() < 0.5 ? str(0, 12) : '', region: rand() < 0.3 ? str(0, 8) : '',
      postal: rand() < 0.3 ? str(0, 8, '0123456789 -AB'.split('')) : '', country: rand() < 0.3 ? str(0, 10) : '',
      note: rand() < 0.5 ? str(0, 120) : '',
    }),
    sms: () => ({ phone: genPhone(), message: str(0, 40) }),
    event: () => {
      const allDay = rand() < 0.3;
      const y = 2020 + Math.floor(rand() * 11);
      const start = new Date(Date.UTC(y, Math.floor(rand() * 12), 1 + Math.floor(rand() * 28), Math.floor(rand() * 24), Math.floor(rand() * 60)));
      const end = new Date(start.getTime() + (allDay ? Math.floor(rand() * 5) * 86400000 : (1 + Math.floor(rand() * 5000)) * 60000));
      const d = (t) => t.toISOString().slice(0, 10);
      const tm = (t) => t.toISOString().slice(11, 16);
      return {
        title: str(1, 30), allDay, location: rand() < 0.6 ? str(0, 30) : '', description: rand() < 0.6 ? str(0, 150) : '',
        startDate: d(start), startTime: allDay ? '' : tm(start), endDate: d(end), endTime: allDay ? '' : tm(end),
      };
    },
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
  return generators;
}

// Run `count` random round trips for a type; returns how many were valid codes.
function fuzzRoundTrips(type, count) {
  const generators = makeGenerators();
  let checked = 0;
  for (let i = 0; i < count; i++) {
    const fields = generators[type]();
    if (build(type, fields).status !== 'ok') continue; // the builder rejects it, so nothing to read back
    assertRoundTrip(type, fields, JSON.stringify(fields));
    checked++;
  }
  return checked;
}

// Random garbage after every known prefix: parsing never throws, and any
// Create fields it gives build a valid code.
function parseGarbage(count) {
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const chars = 'WIFI:;\\,"%=&?@#\r\n abcTSPH01é😀'.split('');
  const prefixes = ['WIFI:', 'MECARD:', 'MATMSG:', 'mailto:', 'tel:', 'sms:', 'SMSTO:', 'geo:', 'BEGIN:VCARD\r\n', 'BEGIN:VEVENT\r\n', 'https://', 'javascript:', ''];
  for (let i = 0; i < count; i++) {
    let str = prefixes[i % prefixes.length];
    const n = Math.floor(rand() * 40);
    for (let j = 0; j < n; j++) str += chars[Math.floor(rand() * chars.length)];
    const p = QrParse.parse(str);
    assert.equal(p.raw, str);
    if (p.type !== 'text') assert.equal(build(p.type, p.fields).status, 'ok', str);
  }
}

const FUZZ_TYPES = () => Object.keys(makeGenerators());

module.exports = { DEFAULTS, build, canonical, assertRoundTrip, makeGenerators, fuzzRoundTrips, parseGarbage, FUZZ_TYPES };
