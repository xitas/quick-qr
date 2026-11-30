// Reading the new types back: events, the new contact fields, SMS and
// Location in Read mode, and the .ics file.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const ICAL = require('ical.js');
const { QrParse, QrTypes } = require('../helpers/app.js');
const { assertRoundTrip } = require('../helpers/roundtrip.js');

function inZone(tz, fn) {
  const before = process.env.TZ;
  process.env.TZ = tz;
  try { return fn(); } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
}
const CRLF = (lines) => lines.join('\r\n');

describe('events', () => {
  const ours = {
    title: 'Team lunch; café ☕', startDate: '2026-12-03', startTime: '12:30', endDate: '2026-12-03', endTime: '13:45',
    allDay: false, location: 'Main St, 2nd floor', description: 'Line 1\nLine 2 \\ end',
  };

  test('our own event codes round-trip in several time zones', () => {
    for (const tz of ['UTC', 'Asia/Karachi', 'Asia/Kolkata', 'America/New_York', 'Pacific/Kiritimati']) {
      inZone(tz, () => {
        const payload = QrTypes.TYPES.event.build(ours).payload;
        const p = QrParse.parse(payload);
        assert.equal(p.type, 'event', tz);
        assert.deepEqual({ ...p.fields }, ours, tz);
        assert.equal(QrTypes.TYPES.event.build(p.fields).payload, payload, tz);
      });
    }
    assertRoundTrip('event', { ...ours, allDay: true, startTime: '', endTime: '', endDate: '2026-12-05' }, 'all day');
  });

  test('all-day: the exclusive end date becomes the last day', () => {
    const p = QrParse.parse(CRLF(['BEGIN:VEVENT', 'SUMMARY:Trip', 'DTSTART;VALUE=DATE:20261220', 'DTEND;VALUE=DATE:20261223', 'END:VEVENT']));
    assert.deepEqual({ ...p.fields }, { title: 'Trip', allDay: true, startDate: '2026-12-20', startTime: '', endDate: '2026-12-22', endTime: '', location: '', description: '' });
    const oneDay = QrParse.parse(CRLF(['BEGIN:VEVENT', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20261225', 'END:VEVENT']));
    assert.equal(oneDay.fields.endDate, '2026-12-25');
  });

  test('other apps: VCALENDAR wrapper, TZID, DURATION, folding and lower-case names', () => {
    inZone('Asia/Karachi', () => {
      const p = QrParse.parse(CRLF([
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Other//EN', 'BEGIN:VEVENT', 'uid:123@other',
        'summary:Meeting in Paris\\, room 2', 'dtstart;tzid=Europe/Paris:20261203T090000', 'DURATION:PT1H30M',
        'DESCRIPTION:A description that is long enough to be folded by the app that ma', ' de it.',
        'END:VEVENT', 'END:VCALENDAR',
      ]));
      assert.equal(p.type, 'event');
      // 09:00 in Paris (UTC+1 in December) is 13:00 in Karachi (UTC+5).
      assert.deepEqual({ ...p.fields }, {
        title: 'Meeting in Paris, room 2', allDay: false, startDate: '2026-12-03', startTime: '13:00',
        endDate: '2026-12-03', endTime: '14:30', location: '',
        description: 'A description that is long enough to be folded by the app that made it.',
      });
    });
  });

  test('floating times (no Z, no TZID) stay at the same clock time', () => {
    inZone('America/New_York', () => {
      const p = QrParse.parse(CRLF(['BEGIN:VEVENT', 'SUMMARY:Gym', 'DTSTART:20261203T070000', 'DTEND:20261203T080000', 'END:VEVENT']));
      assert.equal(p.fields.startTime, '07:00');
      assert.equal(p.fields.endTime, '08:00');
    });
  });

  test('a timed event without an end opens as text, keeping the exact code', () => {
    const raw = CRLF(['BEGIN:VEVENT', 'SUMMARY:Call', 'DTSTART:20261203T070000Z', 'END:VEVENT']);
    const p = QrParse.parse(raw);
    assert.equal(p.kind, 'event'); // still shown as an event
    assert.equal(p.type, 'text');
    assert.equal(p.fields.content, raw);
  });

  test('damaged events fall back to text without throwing', () => {
    for (const raw of ['BEGIN:VEVENT', 'BEGIN:VEVENT\r\nDTSTART:nope\r\nEND:VEVENT', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
      'BEGIN:VEVENT\r\nSUMMARY:x\r\nDTSTART:20261303T070000Z\r\nDTEND:20261303T080000Z\r\nEND:VEVENT',
      'BEGIN:VEVENT\r\nDTSTART;TZID=Nowhere/Land:20261203T090000\r\nDTEND;TZID=Nowhere/Land:20261203T100000\r\nEND:VEVENT']) {
      let p;
      assert.doesNotThrow(() => { p = QrParse.parse(raw); });
      assert.ok(p.type === 'text' || p.type === 'event', raw);
      if (p.type === 'event') assert.equal(QrTypes.TYPES.event.build(p.fields).status, 'ok');
    }
  });

  test('Read mode shows the title, times, place and description, with Download .ics', () => {
    inZone('UTC', () => {
      const v = QrParse.describe(QrParse.parse(QrTypes.TYPES.event.build(ours).payload));
      assert.equal(v.title, 'Calendar event');
      assert.deepEqual(v.rows.map((r) => r.label), ['Title', 'Starts', 'Ends', 'Location', 'Description']);
      assert.match(v.rows[1].value, /2026/);
      assert.deepEqual(v.notes, ['Times are shown in your time zone.']);
      assert.equal(v.ics, true);
      assert.equal(v.icsName, 'Team-lunch-café.ics');
      const day = QrParse.describe(QrParse.parse(CRLF(['BEGIN:VEVENT', 'SUMMARY:Trip', 'DTSTART;VALUE=DATE:20261220', 'DTEND;VALUE=DATE:20261223', 'END:VEVENT'])));
      assert.deepEqual(day.rows.map((r) => r.label), ['Title', 'Starts', 'Ends', 'All day']);
    });
  });

  test('the .ics file imports with every field, a UID and a DTSTAMP', () => {
    inZone('Asia/Karachi', () => {
      const p = QrParse.parse(QrTypes.TYPES.event.build(ours).payload);
      const ics = QrParse.icsFile(p, { uid: 'abc-123@quick-qr', now: new Date('2026-11-29T10:00:00Z') });
      assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\nPRODID:-\/\/Quick QR\/\/EN\r\n/);
      assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
      const cal = new ICAL.Component(ICAL.parse(ics));
      const ev = cal.getFirstSubcomponent('vevent');
      assert.equal(ev.getFirstPropertyValue('uid'), 'abc-123@quick-qr');
      assert.equal(ev.getFirstPropertyValue('dtstamp').toString(), '2026-11-29T10:00:00Z');
      assert.equal(ev.getFirstPropertyValue('summary'), ours.title);
      assert.equal(ev.getFirstPropertyValue('location'), ours.location);
      assert.equal(ev.getFirstPropertyValue('description'), ours.description);
      assert.equal(ev.getFirstPropertyValue('dtstart').toJSDate().toISOString(), '2026-12-03T07:30:00.000Z');
      assert.equal(ev.getFirstPropertyValue('dtend').toJSDate().toISOString(), '2026-12-03T08:45:00.000Z');
    });
  });
});

describe('contacts: the new fields', () => {
  test('vCard 4.0 and 2.1 addresses, titles, websites and notes', () => {
    const p = QrParse.parse(CRLF([
      'BEGIN:VCARD', 'VERSION:4.0', 'N:Public;Jane;;;', 'TITLE:Head of Design',
      'ADR;TYPE=work:PO Box 7;Suite 4;1 Main St;Springfield;IL;62701;USA',
      'URL:https://example.com', 'NOTE:Line 1\\nLine 2\\, with a comma', 'END:VCARD',
    ]));
    assert.deepEqual({ ...p.fields }, {
      first: 'Jane', last: 'Public', phone: '', email: '', company: '', title: 'Head of Design', url: 'https://example.com',
      street: 'PO Box 7, Suite 4, 1 Main St', city: 'Springfield', region: 'IL', postal: '62701', country: 'USA',
      note: 'Line 1\nLine 2, with a comma',
    });
  });

  test('MECARD addresses, websites and notes', () => {
    const p = QrParse.parse('MECARD:N:Doe,John;ADR:,,1 Main St,Springfield,IL,62701,USA;URL:https\\://example.com;NOTE:Met at the fair;;');
    assert.equal(p.fields.street, '1 Main St');
    assert.equal(p.fields.country, 'USA');
    assert.equal(p.fields.url, 'https://example.com');
    assert.equal(p.fields.note, 'Met at the fair');
  });

  test('every new field round-trips', () => {
    assertRoundTrip('vcard', {
      first: 'Jane', last: 'Doe', title: 'Head of Design, R&D', url: 'https://example.com/a?b=1,2;3',
      street: '1 Main St; Unit 2', city: 'Springfield', region: 'IL', postal: '62701', country: 'USA',
      note: 'Met at the conference.\nLikes coffee ☕ and a long note that folds past seventy-five bytes.',
    }, 'all new fields');
  });

  test('history entries saved before the new fields still build the same card', () => {
    const old = { first: 'Jo;hn', last: 'O\\Brien, Jr.', phone: '+44 20 7946 0958', email: 'jo@example.co.uk', company: 'Acme; Inc, \\ Co' };
    const recorded = require('../fixtures/recorded-payloads.json').cases.find((c) => c.label === 'vcard full specials');
    assert.equal(QrTypes.TYPES.vcard.build({ ...old, title: undefined, url: undefined }).payload, recorded.payload);
  });
});

describe('SMS and Location in Read mode', () => {
  test('Location shows the coordinates, the name and a note that nothing is looked up', () => {
    const v = QrParse.describe(QrParse.parse('geo:51.5007,-0.1246?q=51.5007,-0.1246(Big%20Ben)'));
    assert.deepEqual(v.rows.map((r) => [r.label, r.value]), [['Latitude', '51.5007'], ['Longitude', '-0.1246'], ['Name', 'Big Ben']]);
    assert.deepEqual(v.notes, ['This location isn’t looked up online: the code only holds these coordinates.']);
  });

  test('SMS shows the number and message', () => {
    const v = QrParse.describe(QrParse.parse('SMSTO:+15551234567:See you at 7'));
    assert.deepEqual(v.rows.map((r) => [r.label, r.value]), [['Number', '+15551234567'], ['Message', 'See you at 7']]);
  });
});
