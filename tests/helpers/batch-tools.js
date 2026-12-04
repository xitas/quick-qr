// Batch scan tests: random CSV files for every type, built into a ZIP, and
// every file in it read back as its own row's payload. Shared by the quick
// sample (tests/unit) and the full 1,000-row run (tests/slow).
'use strict';

const path = require('node:path');
const assert = require('node:assert/strict');
const { unzipSync, strFromU8 } = require('fflate');
const { createCanvas } = require('@napi-rs/canvas');
const { Render, QrTypes } = require('./app.js');
const { makeGenerators } = require('./roundtrip.js');
const { decodeBoth, pngToPixels, svgToPixels } = require('./pixels.js');

const JS = path.join(__dirname, '..', '..', 'assets', 'js');
globalThis.QrTypes = QrTypes;
globalThis.Render = Render;
const Exporter = require(path.join(JS, 'export.js'));
globalThis.Exporter = Exporter;
const Batch = require(path.join(JS, 'batch.js'));

// A CSV field, always quoted, with quotes doubled.
const quote = (v) => `"${String(v).replace(/"/g, '""')}"`;

// `count` random rows of a type as CSV text: the field names as the header,
// a file name column on some rows, and the given separator.
function makeCsv(type, count, separator = ',') {
  const gen = makeGenerators()[type];
  const fields = Batch.FIELDS[type].map((f) => f.name);
  const lines = [[...fields, 'File name'].map(quote).join(separator)];
  for (let i = 0; i < count; i++) {
    const values = gen();
    const cells = fields.map((f) => {
      const v = values[f];
      return typeof v === 'boolean' ? (v ? 'yes' : 'no') : v == null ? '' : v;
    });
    cells.push(i % 3 === 0 ? `code ${i % 7}` : ''); // repeats, to test unique names
    lines.push(cells.map(quote).join(separator));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

async function makePng(qr, size, style) {
  const canvas = createCanvas(1, 1);
  Render.drawToCanvas(canvas, qr, size, style);
  return new Uint8Array(canvas.toBuffer('image/png'));
}

// Build a ZIP from a CSV and check every file reads back as its row's payload.
async function checkBatch(type, count, { separator = ',', formats = ['png', 'svg'], size = 384 } = {}) {
  const csv = Batch.parseCsv(makeCsv(type, count, separator));
  assert.equal(csv.separator, separator);
  const mapping = Batch.guessColumns(csv.rows[0], type);
  for (const [name, col] of Object.entries(mapping.fields)) assert.ok(col >= 0, `${type}: column for ${name}`);
  const checked = Batch.checkRows(csv.rows, type, mapping, { ecl: 'M' });
  const valid = checked.rows.filter((r) => r.ok);
  // Each valid row's payload is what Create mode builds from the same fields.
  for (const r of valid) {
    const cells = csv.rows[r.line - 1];
    const fields = {};
    for (const f of Batch.FIELDS[type]) fields[f.name] = Batch.fieldValue(f, cells[mapping.fields[f.name]]);
    assert.equal(QrTypes.TYPES[type].build(fields).payload, r.payload);
  }
  const zip = await Batch.buildZip({ rows: checked.rows, type, style: {}, size, ecl: 'M', formats }, { makePng });
  const files = unzipSync(zip);
  const names = Batch.fileNames(valid, type);
  assert.equal(Object.keys(files).length, valid.length * formats.length);
  const failed = [];
  for (let i = 0; i < valid.length; i++) {
    for (const ext of formats) {
      const data = files[`${names[i]}.${ext}`];
      assert.ok(data, `${names[i]}.${ext} is in the ZIP`);
      const pixels = ext === 'png' ? pngToPixels(Buffer.from(data)) : svgToPixels(strFromU8(data), size);
      const read = await decodeBoth(pixels);
      if (read.jsqr !== valid[i].payload || read.zxing !== valid[i].payload) failed.push(`${type} row ${valid[i].line} ${ext}`);
    }
  }
  return { rows: checked.rows.length, valid: valid.length, files: Object.keys(files).length, failed };
}

module.exports = { Batch, Exporter, makeCsv, checkBatch };
