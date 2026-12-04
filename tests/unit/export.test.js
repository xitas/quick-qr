// Exports: print sizes, the PNG resolution chunk, file names, and the PDF
// writer (structure, and codes read back after pdf.js renders them).
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const zlib = require('node:zlib');
const { PNG } = require('pngjs');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { Render } = require('../helpers/app.js');
const { decodeBoth } = require('../helpers/pixels.js');
const { openPdf, pdfToPixels } = require('../helpers/pdf.js');
const Exporter = require(path.join(__dirname, '..', '..', 'assets', 'js', 'export.js'));

describe('print size', () => {
  test('a size and a resolution give the pixel size', () => {
    assert.deepEqual(Exporter.printSize(5, 'cm', 300), { px: 591, mm: 50, inches: 50 / 25.4, dpi: 300 });
    assert.equal(Exporter.printSize(2, 'in', 600).px, 1200);
    assert.equal(Exporter.printSize('1.5', 'in', '150').px, 225);
    for (const bad of [[0, 'cm', 300], [-1, 'cm', 300], ['x', 'cm', 300], [5, 'mm', 300], [5, 'cm', 0], [Infinity, 'in', 300]]) {
      assert.equal(Exporter.printSize(...bad), null, JSON.stringify(bad));
    }
  });
});

describe('the PNG resolution chunk', () => {
  const png = () => {
    const c = createCanvas(20, 10);
    c.getContext('2d').fillRect(0, 0, 5, 5);
    return new Uint8Array(c.toBuffer('image/png'));
  };
  const chunks = (bytes) => {
    const out = [];
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let at = 8; at < bytes.length;) {
      const len = v.getUint32(at);
      out.push({ type: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), data: bytes.subarray(at + 8, at + 8 + len), crc: v.getUint32(at + 8 + len), raw: bytes.subarray(at + 4, at + 8 + len) });
      at += 12 + len;
    }
    return out;
  };

  test('our CRC-32 matches zlib’s', () => {
    for (const s of ['', 'a', 'IHDR', 'The quick brown fox', 'ÿ'.repeat(1000)]) {
      const bytes = new Uint8Array(Buffer.from(s, 'latin1'));
      assert.equal(Exporter.crc32(bytes), zlib.crc32(bytes));
    }
  });

  test('goes right after IHDR, with pixels per metre and a valid CRC, and the image is unchanged', () => {
    const before = png();
    const after = Exporter.pngWithDpi(before, 300);
    const list = chunks(after);
    assert.deepEqual(list.slice(0, 2).map((c) => c.type), ['IHDR', 'pHYs']);
    const phys = list[1];
    const dv = new DataView(phys.data.buffer, phys.data.byteOffset, 9);
    assert.equal(dv.getUint32(0), 11811); // 300 / 0.0254
    assert.equal(dv.getUint32(4), 11811);
    assert.equal(phys.data[8], 1); // metres
    for (const c of list) assert.equal(c.crc, zlib.crc32(c.raw), c.type);
    // An independent reader sees the same pixels and the resolution.
    const a = PNG.sync.read(Buffer.from(before));
    const b = PNG.sync.read(Buffer.from(after));
    assert.deepEqual([b.width, b.height], [20, 10]);
    assert.ok(Buffer.from(a.data).equals(Buffer.from(b.data)));
  });

  test('replaces a resolution already there, and refuses anything that isn’t a PNG', () => {
    const twice = Exporter.pngWithDpi(Exporter.pngWithDpi(png(), 150), 600);
    const phys = chunks(twice).filter((c) => c.type === 'pHYs');
    assert.equal(phys.length, 1);
    assert.equal(new DataView(phys[0].data.buffer, phys[0].data.byteOffset, 4).getUint32(0), 23622);
    assert.throws(() => Exporter.pngWithDpi(new Uint8Array([1, 2, 3]), 300), /Not a PNG/);
  });
});

describe('file names', () => {
  test('characters that aren’t allowed in file names are replaced', () => {
    assert.equal(Exporter.cleanFileName('My/Logo:1'), 'My-Logo-1');
    assert.equal(Exporter.cleanFileName('a<b>c"d|e?f*g\\h'), 'a-b-c-d-e-f-g-h');
    assert.equal(Exporter.cleanFileName('  spaced   out  '), 'spaced-out');
    assert.equal(Exporter.cleanFileName('tab\there\u0000nul'), 'tab-here-nul');
    assert.equal(Exporter.cleanFileName('...hidden'), 'hidden');
    assert.equal(Exporter.cleanFileName('trailing dots...'), 'trailing-dots');
    assert.equal(Exporter.cleanFileName('Café ☕ 😀'), 'Café-☕-😀');
  });

  test('reserved Windows names, empty names and long names', () => {
    assert.equal(Exporter.cleanFileName('CON'), 'CON-file');
    assert.equal(Exporter.cleanFileName('lpt1'), 'lpt1-file');
    assert.equal(Exporter.cleanFileName('nul.txt'), 'nul.txt-file');
    assert.equal(Exporter.cleanFileName(''), 'qr-code');
    assert.equal(Exporter.cleanFileName('///'), 'qr-code');
    assert.equal(Exporter.cleanFileName(null), 'qr-code');
    const long = Exporter.cleanFileName('😀'.repeat(200));
    assert.equal(Array.from(long).length, 80);
    assert.ok(!/[\ud800-\udbff]$/.test(long), 'no half emoji at the end');
  });

  test('the default name comes from the type and content', () => {
    assert.equal(Exporter.defaultFileName('wifi', 'MyHome'), 'qr-wifi-MyHome');
    assert.equal(Exporter.defaultFileName('text', 'https://example.com/a?b=c'), 'qr-text-https-example.com-a-b=c');
    assert.equal(Exporter.defaultFileName('phone', ''), 'qr-phone');
    assert.ok(Array.from(Exporter.defaultFileName('text', 'x'.repeat(300))).length <= 48);
  });

  test('repeats get -2, -3, … (ignoring case, as Windows and macOS do)', () => {
    assert.deepEqual(Exporter.uniqueNames(['a.png', 'a.png', 'A.png', 'b.png', 'a-2.png', 'a.png']),
      ['a.png', 'a-2.png', 'A-3.png', 'b.png', 'a-2-2.png', 'a-4.png']);
    assert.deepEqual(Exporter.uniqueNames(['x', 'x']), ['x', 'x-2']);
  });
});

describe('the PDF writer', () => {
  const qr = Render.createQr('https://example.com/pdf-test', 'M');
  const payload = 'https://example.com/pdf-test';

  test('arcs become cubic curves that stay on the circle', () => {
    // A circle of radius 2 around (2, 0), from (0, 0), in two half turns.
    const ops = Exporter.pathToPdf('M0 0a2 2 0 1 1 4 0a2 2 0 1 1 -4 0z').split('\n');
    const curves = ops.filter((o) => o.endsWith(' c'));
    assert.equal(curves.length, 4);
    for (const c of curves) {
      const [, , , , x, y] = c.split(' ').map(Number);
      assert.ok(Math.abs(Math.hypot(x - 2, y) - 2) < 1e-3);
    }
    assert.equal(ops[0], '0 0 m');
    assert.equal(ops.at(-1), 'h');
  });

  test('relative moves, lines and quadratic curves', () => {
    assert.equal(Exporter.pathToPdf('M1 2h3v1h-3zm5 0h1v1h-1z'), '1 2 m\n4 2 l\n4 3 l\n1 3 l\nh\n6 2 m\n7 2 l\n7 3 l\n6 3 l\nh');
    assert.equal(Exporter.pathToPdf('M0 0q3 0 3 3'), '0 0 m\n2 0 3 1 3 3 c');
    assert.equal(Exporter.pathToPdf('M0 0h.4q.3 0 .3.3'), '0 0 m\n0.4 0 l\n0.6 0 0.7 0.1 0.7 0.3 c');
  });

  test('the file is well formed: header, objects, a correct cross-reference table and trailer', () => {
    const bytes = Exporter.pdf({ sizePt: 144, vector: Render.vectorParts(qr, 512, {}), caption: 'Hi (there) \\ you' });
    const text = Buffer.from(bytes).toString('latin1');
    assert.ok(text.startsWith('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'));
    assert.ok(text.endsWith('%%EOF\n'));
    const startxref = Number(text.match(/startxref\n(\d+)\n/)[1]);
    assert.ok(text.slice(startxref).startsWith('xref\n0 6\n'));
    const entries = text.slice(startxref).split('\n').slice(2, 8);
    entries.slice(1).forEach((e, i) => assert.ok(text.slice(Number(e.slice(0, 10))).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
    assert.match(text, /\/MediaBox \[0 0 144 [\d.]+\]/);
    // The content stream's /Length is its byte count.
    const m = text.match(/<< \/Length (\d+) >>\nstream\n/);
    const start = m.index + m[0].length;
    assert.equal(text.slice(start + Number(m[1]), start + Number(m[1]) + 10), '\nendstream');
    assert.match(text, /\(Hi \\\(there\\\) \\\\ you\) Tj/);
  });

  test('a flat code is vector shapes, a page the size of the code, and reads back with both readers', async () => {
    for (const style of [{}, { modules: 'connected', eyeFrame: 'circle', eyeBall: 'dot', fg: '#1a3d7c' }, { modules: 'rounded', transparent: true, eyeColor: '#444444' }]) {
      const vector = Render.vectorParts(qr, 512, style);
      assert.equal(vector.raster, false);
      const bytes = Exporter.pdf({ sizePt: 141.73, vector });
      assert.doesNotMatch(Buffer.from(bytes).toString('latin1'), /\/Image/);
      const info = await openPdf(bytes);
      assert.deepEqual([info.pages, Math.round(info.width * 100) / 100, Math.round(info.height * 100) / 100], [1, 141.73, 141.73]);
      assert.deepEqual(await decodeBoth(await pdfToPixels(bytes, 600)), { jsqr: payload, zxing: payload }, JSON.stringify(style));
    }
  });

  test('a caption goes under the code: the page grows, and the text is there', async () => {
    const bytes = Exporter.pdf({ sizePt: 144, vector: Render.vectorParts(qr, 512, {}), caption: 'Guest WiFi — Café' });
    const info = await openPdf(bytes);
    assert.ok(info.height > 144);
    assert.equal(info.text, 'Guest WiFi — Café');
    assert.deepEqual(await decodeBoth(await pdfToPixels(bytes, 600)), { jsqr: payload, zxing: payload });
    // Characters the standard font can't show become "?".
    assert.deepEqual(Exporter.winAnsi('a€✓'), [0x61, 0x80, 0x3f]);
  });

  test('gradients and logos are embedded as a high-resolution image, and read back', async () => {
    const c = createCanvas(60, 60);
    c.getContext('2d').fillRect(0, 0, 60, 60);
    const logoPng = c.toBuffer('image/png');
    const logo = { href: 'data:image/png;base64,' + logoPng.toString('base64'), image: await loadImage(logoPng), width: 60, height: 60, size: 0.2, pad: 'circle' };
    const H = Render.createQr(payload, 'H');
    for (const style of [{ gradient: { type: 'linear', to: '#555555', angle: 45 } }, { logo }]) {
      const q = style.logo ? H : qr;
      assert.equal(Render.vectorParts(q, 512, style).raster, true);
      const canvas = createCanvas(1, 1);
      Render.drawToCanvas(canvas, q, 1200, style);
      const jpeg = new Uint8Array(canvas.toBuffer('image/jpeg', 95));
      const bytes = Exporter.pdf({ sizePt: 200, image: { jpeg, width: 1200, height: 1200 } });
      assert.match(Buffer.from(bytes).toString('latin1'), /\/Subtype \/Image \/Width 1200 \/Height 1200 .*\/Filter \/DCTDecode/);
      assert.deepEqual(await decodeBoth(await pdfToPixels(bytes, 700)), { jsqr: payload, zxing: payload }, Object.keys(style)[0]);
    }
  });
});
