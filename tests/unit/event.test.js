// Calendar events (iCalendar VEVENT, RFC 5545). Each code is also imported
// with an independent parser (ical.js) and every field is compared.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const ICAL = require('ical.js');
const { QrTypes, Render } = require('../helpers/app.js');
const { fakeCanvas, decodeBoth } = require('../helpers/pixels.js');

const BASE = {
  title: 'Team lunch', startDate: '2026-11-29', startTime: '12:30', endDate: '2026-11-29', endTime: '13:45',
  allDay: false, location: '', description: '',
};
const build = (over = {}) => QrTypes.TYPES.event.build({ ...BASE, ...over });

// Times are local, so run each check in a known time zone.
function inZone(tz, fn) {
  const before = process.env.TZ;
  process.env.TZ = tz;
  try { return fn(); } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
}

// Import with ical.js and read every field back.
function importEvent(payload) {
  const ev = new ICAL.Component(ICAL.parse(payload));
  const start = ev.getFirstPropertyValue('dtstart');
  const end = ev.getFirstPropertyValue('dtend');
  return {
    title: ev.getFirstPropertyValue('summary'),
    location: ev.getFirstPropertyValue('location'),
    description: ev.getFirstPropertyValue('description'),
    allDay: start.isDate,
    start: start.isDate ? start.toString() : start.toJSDate().toISOString(),
    end: end.isDate ? end.toString() : end.toJSDate().toISOString(),
  };
}

describe('the VEVENT', () => {
  test('CRLF line endings, no trailing line break, and the fields in order', () => {
    const res = inZone('UTC', () => build({ location: 'Room 1', description: 'Bring ideas' }));
    assert.equal(res.status, 'ok');
    assert.deepEqual(res.payload.split('\r\n'), [
      'BEGIN:VEVENT', 'SUMMARY:Team lunch', 'DTSTART:20261129T123000Z', 'DTEND:20261129T134500Z',
      'LOCATION:Room 1', 'DESCRIPTION:Bring ideas', 'END:VEVENT',
    ]);
    assert.doesNotMatch(res.payload.replace(/\r\n/g, ''), /[\r\n]/);
    assert.equal(res.summary, 'Team lunch');
  });

  test('escapes \\ ; , and line breaks in text', () => {
    assert.equal(QrTypes.escapeICal('a\\b;c,d\r\ne\nf\rg'), 'a\\\\b\\;c\\,d\\ne\\nf\\ng');
    const res = inZone('UTC', () => build({ title: 'a;b,c\\d', location: 'x,y', description: 'one\ntwo' }));
    assert.match(res.payload, /\r\nSUMMARY:a\\;b\\,c\\\\d\r\n/);
    assert.match(res.payload, /\r\nLOCATION:x\\,y\r\n/);
    assert.match(res.payload, /\r\nDESCRIPTION:one\\ntwo\r\n/);
  });

  test('folds lines at 75 bytes without splitting a UTF-8 character', () => {
    for (const text of ['x'.repeat(300), 'é'.repeat(200), '😀'.repeat(120), ('ab✓😀اردو' + 'z').repeat(30)]) {
      const folded = QrTypes.foldLine(`DESCRIPTION:${text}`);
      const lines = folded.split('\r\n');
      for (const [i, line] of lines.entries()) {
        assert.ok(Buffer.byteLength(line) <= 75, `line ${i} is ${Buffer.byteLength(line)} bytes`);
        if (i > 0) assert.equal(line[0], ' ');
        assert.equal(line.isWellFormed(), true); // no half of a surrogate pair
        assert.doesNotMatch(Buffer.from(line).toString(), /�/); // no broken UTF-8
      }
      // Unfolding (remove CRLF + one space) gives the line back exactly.
      assert.equal(folded.replace(/\r\n /g, ''), `DESCRIPTION:${text}`);
    }
    assert.equal(QrTypes.foldLine('short'), 'short');
    assert.equal(Buffer.byteLength(QrTypes.foldLine('x'.repeat(75))), 75);
  });

  test('a long event folds and still imports exactly', () => {
    const description = 'Agenda: ' + 'review the plan, café ☕, 😀; '.repeat(12);
    const res = inZone('UTC', () => build({ description, title: 'Planning ' + 'é'.repeat(60) }));
    assert.ok(res.payload.split('\r\n').length > 8);
    const ev = importEvent(res.payload);
    assert.equal(ev.description, description.trim());
    assert.equal(ev.title, 'Planning ' + 'é'.repeat(60));
  });
});

describe('time zones: entered in local time, written in UTC', () => {
  const cases = [
    ['UTC', '2026-11-29T12:30:00.000Z', '2026-11-29T13:45:00.000Z'],
    ['Asia/Karachi', '2026-11-29T07:30:00.000Z', '2026-11-29T08:45:00.000Z'], // UTC+5
    ['America/New_York', '2026-11-29T17:30:00.000Z', '2026-11-29T18:45:00.000Z'], // UTC−5 in November
    ['Asia/Kolkata', '2026-11-29T07:00:00.000Z', '2026-11-29T08:15:00.000Z'], // UTC+5:30
  ];
  for (const [tz, start, end] of cases) {
    test(tz, () => {
      const ev = inZone(tz, () => importEvent(build().payload));
      assert.deepEqual(ev, { title: 'Team lunch', location: null, description: null, allDay: false, start, end });
    });
  }

  test('across a daylight saving change (New York, 1 November 2026)', () => {
    const ev = inZone('America/New_York', () => importEvent(build({
      startDate: '2026-10-31', startTime: '22:00', endDate: '2026-11-01', endTime: '10:00',
    }).payload));
    assert.equal(ev.start, '2026-11-01T02:00:00.000Z'); // EDT, UTC−4
    assert.equal(ev.end, '2026-11-01T15:00:00.000Z'); // EST, UTC−5
  });
});

describe('all-day events', () => {
  test('VALUE=DATE, and the end date is exclusive (the day after the last day)', () => {
    const res = inZone('Pacific/Kiritimati', () => build({ allDay: true, startDate: '2026-12-31', endDate: '2027-01-02' }));
    assert.match(res.payload, /\r\nDTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270103\r\n/);
    assert.deepEqual(importEvent(res.payload), {
      title: 'Team lunch', location: null, description: null, allDay: true, start: '2026-12-31', end: '2027-01-03',
    });
  });

  test('a one-day event ends the next day, and times are ignored', () => {
    const res = build({ allDay: true, startTime: '', endTime: '' });
    assert.match(res.payload, /DTSTART;VALUE=DATE:20261129\r\nDTEND;VALUE=DATE:20261130/);
  });

  test('a leap day and the end of February', () => {
    assert.match(build({ allDay: true, startDate: '2028-02-29', endDate: '2028-02-29' }).payload, /DTEND;VALUE=DATE:20280301/);
  });
});

describe('validation', () => {
  test('the end must be after the start', () => {
    for (const over of [{ endTime: '12:30' }, { endTime: '12:00' }, { endDate: '2026-11-28', endTime: '14:00' }]) {
      const res = build(over);
      assert.equal(res.status, 'invalid', JSON.stringify(over));
      assert.equal(res.message, 'The event must end after it starts.');
    }
    assert.equal(build({ endTime: '12:30' }).field, 'endTime');
    assert.equal(build({ endDate: '2026-11-28', endTime: '14:00' }).field, 'endDate');
    const allDay = build({ allDay: true, endDate: '2026-11-28' });
    assert.equal(allDay.field, 'endDate');
    assert.match(allDay.message, /^The event must end after it starts\./);
    assert.equal(build({ endTime: '12:31' }).status, 'ok');
  });

  test('required fields, and real dates and times only', () => {
    assert.deepEqual([build({ title: ' ' }).status, build({ title: ' ' }).field], ['empty', 'title']);
    assert.equal(build({ startDate: '' }).field, 'startDate');
    assert.equal(build({ endDate: '' }).field, 'endDate');
    assert.equal(build({ startTime: '' }).message, 'Enter the time the event starts, or choose All day.');
    assert.equal(build({ startDate: '2026-02-30' }).message, 'That start date isn’t a real date.');
    assert.equal(build({ endTime: '25:00' }).message, 'That end time isn’t valid.');
  });
});

test('event codes scan with both readers', async () => {
  const res = inZone('UTC', () => build({ location: 'Café ☕, 2nd floor', description: 'Bring the plan; and ideas 😀' }));
  const canvas = fakeCanvas();
  Render.drawToCanvas(canvas, Render.createQr(res.payload, 'M'), 640, '#000000', '#ffffff');
  assert.deepEqual(await decodeBoth({ data: canvas.data, width: 640, height: 640 }), { jsqr: res.payload, zxing: res.payload });
});
