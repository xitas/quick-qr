// Batch mode's logic: the CSV reader, column matching, row checks, file names,
// the ZIP writer, and a sample of codes built from CSV files and read back.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { unzipSync, strFromU8 } = require('fflate');
const { Batch, Exporter, checkBatch } = require('../helpers/batch-tools.js');

const rowsOf = (text, sep) => Batch.parseCsv(text, sep).rows;

describe('the CSV reader', () => {
  test('plain rows, and every kind of line ending', () => {
    assert.deepEqual(rowsOf('a,b\n1,2\r\n3,4\r5,6'), [['a', 'b'], ['1', '2'], ['3', '4'], ['5', '6']]);
    assert.deepEqual(rowsOf('a,b\n1,2\n'), [['a', 'b'], ['1', '2']]);
  });

  test('quoted fields with separators, line breaks and "" escapes', () => {
    assert.deepEqual(rowsOf('a,b\n"x, y","line 1\nline 2"\n"say ""hi""",""'),
      [['a', 'b'], ['x, y', 'line 1\nline 2'], ['say "hi"', '']]);
    assert.deepEqual(rowsOf('"a\r\nb",c'), [['a\r\nb', 'c']]);
    // A quote in the middle of an unquoted field is just a character.
    assert.deepEqual(rowsOf('5" screen,x'), [['5" screen', 'x']]);
  });

  test('a byte order mark is skipped', () => {
    assert.deepEqual(rowsOf('﻿name,phone\nAda,123'), [['name', 'phone'], ['Ada', '123']]);
  });

  test('the separator is found from the header: comma, semicolon or tab', () => {
    assert.equal(Batch.parseCsv('a,b,c\n1,2,3').separator, ',');
    assert.equal(Batch.parseCsv('a;b;c\n1,5;2,5;3').separator, ';'); // decimal commas, as in Excel in many countries
    assert.equal(Batch.parseCsv('a\tb\n1\t2').separator, '\t');
    assert.equal(Batch.parseCsv('"a;b",c\n1,2').separator, ','); // quoted separators don't count
    assert.equal(Batch.parseCsv('single').separator, ',');
    assert.deepEqual(rowsOf('a;b\n"1;5";2'), [['a', 'b'], ['1;5', '2']]);
  });

  test('empty lines are left out; uneven rows are kept as they are', () => {
    assert.deepEqual(rowsOf('a,b\n\n1,2\n\n\n3\n4,5,6\n'), [['a', 'b'], ['1', '2'], ['3'], ['4', '5', '6']]);
    // A line of separators, or an empty quoted field, is a row.
    assert.deepEqual(rowsOf('a,b\n,\n""'), [['a', 'b'], ['', ''], ['']]);
    assert.deepEqual(rowsOf(''), []);
    assert.deepEqual(rowsOf('\n\n'), []);
  });

  test('very long fields, and an unclosed quote runs to the end', () => {
    const long = 'x'.repeat(200000);
    assert.deepEqual(rowsOf(`a,b\n"${long}",2`), [['a', 'b'], [long, '2']]);
    assert.deepEqual(rowsOf('a\n"never closed\nstill'), [['a'], ['never closed\nstill']]);
  });
});

describe('matching columns to fields', () => {
  test('exact names, labels and the usual other names', () => {
    const g = Batch.guessColumns(['Network', 'Password', 'Security', 'Hidden', 'File name', 'Caption'], 'wifi');
    assert.deepEqual(g, { fields: { ssid: 0, password: 1, security: 2, hidden: 3 }, name: 4, caption: 5 });
    const v = Batch.guessColumns(['Surname', 'First Name', 'E-mail', 'Mobile', 'Organisation', 'ZIP', 'Notes'], 'vcard');
    assert.equal(v.fields.last, 0);
    assert.equal(v.fields.first, 1);
    assert.equal(v.fields.email, 2);
    assert.equal(v.fields.phone, 3);
    assert.equal(v.fields.company, 4);
    assert.equal(v.fields.postal, 5);
    assert.equal(v.fields.note, 6);
    assert.equal(v.fields.url, -1);
  });

  test('a column is used once, and exact names win over looser ones', () => {
    // "Name" is the Location field's own name, so it isn't taken as the file name.
    const g = Batch.guessColumns(['Latitude', 'Longitude', 'Name', 'Label'], 'geo');
    assert.deepEqual(g.fields, { lat: 0, lng: 1, name: 2 });
    assert.equal(g.caption, 3);
    const t = Batch.guessColumns(['url', 'link'], 'text');
    assert.deepEqual(t.fields, { content: 0 });
  });

  test('values: yes/no for checkboxes, the usual security names', () => {
    const [hidden] = Batch.FIELDS.wifi.filter((f) => f.name === 'hidden');
    const [security] = Batch.FIELDS.wifi.filter((f) => f.name === 'security');
    for (const yes of ['yes', 'Y', 'true', '1', 'x', 'Ja']) assert.equal(Batch.fieldValue(hidden, yes), true, yes);
    for (const no of ['no', '', '0', 'false', 'maybe']) assert.equal(Batch.fieldValue(hidden, no), false, no);
    assert.equal(Batch.fieldValue(security, 'WPA2'), 'WPA');
    assert.equal(Batch.fieldValue(security, 'wpa2/wpa3'), 'WPA');
    assert.equal(Batch.fieldValue(security, 'none'), 'nopass');
    assert.equal(Batch.fieldValue(security, 'Open'), 'nopass');
    assert.equal(Batch.fieldValue(security, 'wep'), 'WEP');
    assert.equal(Batch.fieldValue(security, ''), 'WPA');
  });

  test('the fields match the Create panels', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
    for (const [type, fields] of Object.entries(Batch.FIELDS)) {
      const start = html.indexOf(`id="panel-${type}"`);
      const end = html.indexOf('role="tabpanel"', start + 30);
      const panel = html.slice(start, end === -1 ? html.indexOf('</fieldset>', start) : end);
      const names = [...new Set([...panel.matchAll(/<(?:input|select|textarea)[^>]*\bname="([^"]+)"/g)].map((m) => m[1]))]
        .filter((n) => !['ecl', 'modules', 'eyeFrame', 'eyeBall', 'fill', 'logoPad'].includes(n));
      assert.deepEqual(fields.map((f) => f.name).sort(), names.sort(), type);
    }
  });
});

describe('checking rows', () => {
  const csv = Batch.parseCsv('ssid,password,security,file name,caption\nHome,secret123,WPA,home,Home WiFi\n,nopass,WPA,,\nCafe,,none,cafe,\nHome,again123,WPA,home,\n').rows;
  const mapping = Batch.guessColumns(csv[0], 'wifi');

  test('valid rows get their payload; invalid ones the same message Create mode shows', () => {
    const out = Batch.checkRows(csv, 'wifi', mapping);
    assert.deepEqual([out.valid, out.skipped, out.truncated], [3, 1, false]);
    assert.deepEqual(out.rows.map((r) => r.line), [2, 3, 4, 5]);
    assert.equal(out.rows[0].payload, 'WIFI:T:WPA;S:Home;P:secret123;;');
    assert.equal(out.rows[0].caption, 'Home WiFi');
    assert.equal(out.rows[1].ok, false);
    assert.ok(out.rows[1].message.length > 5);
    assert.equal(out.rows[2].payload, 'WIFI:T:nopass;S:Cafe;;');
  });

  test('rows too long for the level are skipped with the usual message', () => {
    const rows = [['text'], ['x'.repeat(3000)], ['short']];
    const out = Batch.checkRows(rows, 'text', Batch.guessColumns(rows[0], 'text'), { ecl: 'H' });
    assert.equal(out.rows[0].ok, false);
    assert.match(out.rows[0].message, /too much data/);
    assert.equal(out.rows[1].ok, true);
  });

  test('at most 1,000 rows are used', () => {
    const rows = [['text'], ...Array.from({ length: 1200 }, (_, i) => [`row ${i}`])];
    const out = Batch.checkRows(rows, 'text', { fields: { content: 0 }, name: -1, caption: -1 });
    assert.equal(out.rows.length, 1000);
    assert.equal(out.truncated, true);
  });

  test('file names: the name column, cleaned and made unique, or made from the content', () => {
    const out = Batch.checkRows(csv, 'wifi', mapping);
    assert.deepEqual(Batch.fileNames(out.rows.filter((r) => r.ok), 'wifi'), ['home', 'cafe', 'home-2']);
    const named = [{ name: 'a/b', summary: 'x' }, { name: '', summary: 'Guest WiFi' }, { name: 'CON', summary: '' }];
    assert.deepEqual(Batch.fileNames(named, 'wifi'), ['a-b', 'qr-wifi-Guest-WiFi', 'CON-file']);
  });
});

describe('the ZIP writer', () => {
  test('an independent reader opens it: names (UTF-8), contents, stored and deflated entries', async () => {
    const text = new TextEncoder().encode('<svg>' + 'x'.repeat(5000) + '</svg>');
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const zip = await Exporter.zip([
      { name: 'café ☕/naïve 😀.svg', data: text },
      { name: 'plain.png', data: png, compress: false },
      { name: 'empty.txt', data: new Uint8Array(0) },
    ], { date: new Date(2026, 11, 3, 14, 30, 10) });
    const files = unzipSync(zip);
    assert.deepEqual(Object.keys(files), ['café ☕/naïve 😀.svg', 'plain.png', 'empty.txt']);
    assert.equal(strFromU8(files['café ☕/naïve 😀.svg']), strFromU8(text));
    assert.deepEqual([...files['plain.png']], [...png]);
    assert.equal(files['empty.txt'].length, 0);
    // The text was deflated (much smaller); the PNG was stored.
    const buf = Buffer.from(zip);
    assert.equal(buf.readUInt16LE(8), 8);
    assert.ok(buf.length < 1000);
    const second = buf.indexOf(Buffer.from('plain.png')) - 30;
    assert.equal(buf.readUInt16LE(second + 8), 0);
    // UTF-8 flag, and the date and time.
    assert.equal(buf.readUInt16LE(6) & 0x0800, 0x0800);
    assert.equal(buf.readUInt16LE(12), ((2026 - 1980) << 9) | (12 << 5) | 3);
  });

  test('without CompressionStream, everything is stored and still opens', async () => {
    const saved = globalThis.CompressionStream;
    globalThis.CompressionStream = undefined;
    try {
      const zip = await Exporter.zip([{ name: 'a.txt', data: new TextEncoder().encode('hello '.repeat(50)) }]);
      assert.equal(Buffer.from(zip).readUInt16LE(8), 0);
      assert.equal(strFromU8(unzipSync(zip)['a.txt']), 'hello '.repeat(50));
    } finally {
      globalThis.CompressionStream = saved;
    }
  });
});

describe('batch scan (sample)', () => {
  test('20 rows across the types: every PNG and SVG in the ZIP reads back as its own row', async () => {
    const types = Object.keys(Batch.FIELDS);
    const failed = [];
    let files = 0;
    for (let i = 0; i < types.length; i++) {
      const out = await checkBatch(types[i], i < 4 ? 3 : 2, { separator: [',', ';', '\t'][i % 3] });
      files += out.files;
      failed.push(...out.failed);
    }
    assert.ok(files >= 30, `${files} files`);
    assert.deepEqual(failed, []);
  });
});
