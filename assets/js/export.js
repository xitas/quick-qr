/* ============================================================
   Quick QR — export.js
   File formats and names for exports: print sizes, the PNG resolution chunk,
   a small PDF writer, ZIP files, and safe, unique file names.
   Pure: no document, no window.
   Exposes: Exporter
   ============================================================ */
var Exporter = (() => {
  'use strict';

  /* ------------------------------------------------------------
   * Print size: a physical size and a resolution give the pixel size.
   * ------------------------------------------------------------ */
  const MM_PER_INCH = 25.4;
  const DPIS = [150, 300, 600];
  const MAX_PIXELS = 4800;   // larger images get slow and use a lot of memory
  const MIN_PIXELS = 64;

  // { px, mm } for a size in 'cm' or 'in' at `dpi`, or null if the input isn't usable.
  function printSize(value, unit, dpi) {
    const v = Number(value);
    const d = Number(dpi);
    if (!(v > 0) || !Number.isFinite(v) || !(d > 0) || !['cm', 'in'].includes(unit)) return null;
    const inches = unit === 'in' ? v : (v * 10) / MM_PER_INCH;
    return { px: Math.round(inches * d), mm: inches * MM_PER_INCH, inches, dpi: d };
  }

  /* ------------------------------------------------------------
   * CRC-32 (used by PNG chunks and ZIP files).
   * ------------------------------------------------------------ */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes, crc = 0) {
    let c = ~crc >>> 0;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return ~c >>> 0;
  }

  /* ------------------------------------------------------------
   * PNG: write the resolution (a pHYs chunk) so print programs use the
   * intended size. It goes right after IHDR, replacing any pHYs already there.
   * ------------------------------------------------------------ */
  const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const ascii = (s) => Array.from(s, (ch) => ch.charCodeAt(0));

  function pngWithDpi(png, dpi) {
    const bytes = png instanceof Uint8Array ? png : new Uint8Array(png);
    if (!PNG_SIGNATURE.every((b, i) => bytes[i] === b)) throw new Error('Not a PNG file');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const perMetre = Math.round(dpi / 0.0254);
    const body = [...ascii('pHYs'), ...u32(perMetre), ...u32(perMetre), 1]; // unit 1: metres
    const chunk = new Uint8Array([...u32(9), ...body, ...u32(crc32(new Uint8Array(body)))]);
    const parts = [bytes.subarray(0, 8)];
    let at = 8;
    while (at < bytes.length) {
      const length = view.getUint32(at);
      const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      const end = at + 12 + length;
      if (type !== 'pHYs') parts.push(bytes.subarray(at, end));
      if (type === 'IHDR') parts.push(chunk);
      at = end;
    }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  /* ------------------------------------------------------------
   * File names: from the code's content, cleaned of characters that aren't
   * allowed in file names (on Windows, macOS or Linux), and made unique.
   * ------------------------------------------------------------ */
  const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  const MAX_NAME = 80;

  function cleanFileName(name, fallback = 'qr-code') {
    let s = String(name == null ? '' : name)
      .normalize('NFC')
      .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '-')   // not allowed, or control characters
      .replace(/\s+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-.]+|[-. ]+$/g, '');                      // no leading dots, no trailing dots or spaces
    // Cut by characters, not UTF-16 units, so an emoji isn't split in half.
    const chars = Array.from(s);
    if (chars.length > MAX_NAME) s = chars.slice(0, MAX_NAME).join('').replace(/[-. ]+$/, '');
    if (!s || RESERVED.test(s.split('.')[0])) s = s ? `${s}-file` : fallback;
    return s;
  }

  // The name a code gets by default: qr-<type>-<what it holds>, e.g. qr-wifi-MyHome.
  function defaultFileName(type, summary) {
    const what = cleanFileName(summary || '', '');
    return cleanFileName(what ? `qr-${type}-${Array.from(what).slice(0, 40).join('')}` : `qr-${type}`);
  }

  // Unique names, case-insensitively (as on Windows and macOS): repeats get -2, -3, …
  function uniqueNames(names) {
    const used = new Set();
    return names.map((name) => {
      const dot = name.lastIndexOf('.');
      const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
      let candidate = name;
      for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base}-${n}${ext}`;
      used.add(candidate.toLowerCase());
      return candidate;
    });
  }

  /* ------------------------------------------------------------
   * PDF: a single page with the code drawn as vector shapes (flat colors), or
   * as an embedded JPEG (gradients and logos), and an optional caption.
   * Paths come from Render (SVG path data in module units) and are turned into
   * PDF path operators here: arcs and quadratic curves become cubic Béziers.
   * ------------------------------------------------------------ */
  const fmt = (n) => {
    const v = Math.round(n * 10000) / 10000;
    return Object.is(v, -0) ? '0' : String(v);
  };

  // Split SVG path data into commands with their numbers.
  function parsePath(d) {
    const out = [];
    const re = /([MmLlHhVvQqCcAaZz])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
    let current = null;
    for (const m of d.matchAll(re)) {
      if (m[1]) { current = { cmd: m[1], args: [] }; out.push(current); } else if (current) current.args.push(Number(m[2]));
    }
    return out;
  }

  // Cubic Bézier pieces for a circular or elliptical arc (SVG endpoint form,
  // no rotation), at most a quarter turn each.
  function arcToCubics(x1, y1, rx, ry, large, sweep, x2, y2) {
    if (!rx || !ry || (x1 === x2 && y1 === y2)) return [];
    const dx = (x1 - x2) / 2;
    const dy = (y1 - y2) / 2;
    const lambda = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
    if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
    const sign = large === sweep ? -1 : 1;
    const num = rx * rx * ry * ry - rx * rx * dy * dy - ry * ry * dx * dx;
    const coef = sign * Math.sqrt(Math.max(0, num / (rx * rx * dy * dy + ry * ry * dx * dx)));
    const cxp = (coef * rx * dy) / ry;
    const cyp = (-coef * ry * dx) / rx;
    const cx = cxp + (x1 + x2) / 2;
    const cy = cyp + (y1 + y2) / 2;
    const angle = (ux, uy, vx, vy) => {
      const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      return a;
    };
    const t1 = angle(1, 0, (dx - cxp) / rx, (dy - cyp) / ry);
    let delta = angle((dx - cxp) / rx, (dy - cyp) / ry, (-dx - cxp) / rx, (-dy - cyp) / ry);
    if (!sweep && delta > 0) delta -= 2 * Math.PI;
    if (sweep && delta < 0) delta += 2 * Math.PI;
    const pieces = Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9);
    const step = delta / pieces;
    const k = (4 / 3) * Math.tan(step / 4);
    const out = [];
    let a = t1;
    for (let i = 0; i < pieces; i++) {
      const b = a + step;
      const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
      out.push([
        cx + rx * (ca - k * sa), cy + ry * (sa + k * ca),
        cx + rx * (cb + k * sb), cy + ry * (sb - k * cb),
        cx + rx * cb, cy + ry * sb,
      ]);
      a = b;
    }
    return out;
  }

  // SVG path data (absolute or relative M, L, H, V, Q, C, A, Z) as PDF path operators.
  function pathToPdf(d) {
    let x = 0;
    let y = 0;
    let sx = 0;
    let sy = 0;
    const ops = [];
    for (const { cmd, args } of parsePath(d)) {
      const rel = cmd === cmd.toLowerCase();
      const C = cmd.toUpperCase();
      const ox = rel ? x : 0;
      const oy = rel ? y : 0;
      if (C === 'Z') { ops.push('h'); x = sx; y = sy; continue; }
      const size = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, A: 7 }[C];
      for (let i = 0; i + size <= args.length; i += size) {
        const a = args.slice(i, i + size);
        const bx = rel ? x : 0;
        const by = rel ? y : 0;
        if (C === 'M' && i === 0) {
          x = a[0] + ox; y = a[1] + oy; sx = x; sy = y;
          ops.push(`${fmt(x)} ${fmt(y)} m`);
        } else if (C === 'M' || C === 'L') {
          x = a[0] + bx; y = a[1] + by;
          ops.push(`${fmt(x)} ${fmt(y)} l`);
        } else if (C === 'H') {
          x = a[0] + bx;
          ops.push(`${fmt(x)} ${fmt(y)} l`);
        } else if (C === 'V') {
          y = a[0] + by;
          ops.push(`${fmt(x)} ${fmt(y)} l`);
        } else if (C === 'Q') {
          const [qx, qy, ex, ey] = [a[0] + bx, a[1] + by, a[2] + bx, a[3] + by];
          ops.push(`${fmt(x + (2 / 3) * (qx - x))} ${fmt(y + (2 / 3) * (qy - y))} ${fmt(ex + (2 / 3) * (qx - ex))} ${fmt(ey + (2 / 3) * (qy - ey))} ${fmt(ex)} ${fmt(ey)} c`);
          x = ex; y = ey;
        } else if (C === 'C') {
          const p = a.map((v, k) => v + (k % 2 ? by : bx));
          ops.push(`${p.map(fmt).join(' ')} c`);
          x = p[4]; y = p[5];
        } else if (C === 'A') {
          const [rx, ry, , large, sweep] = a;
          const ex = a[5] + bx;
          const ey = a[6] + by;
          for (const c of arcToCubics(x, y, Math.abs(rx), Math.abs(ry), large ? 1 : 0, sweep ? 1 : 0, ex, ey)) ops.push(`${c.map(fmt).join(' ')} c`);
          x = ex; y = ey;
        }
      }
    }
    return ops.join('\n');
  }

  const rgb = (hex) => [1, 3, 5].map((i) => fmt(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');

  // Helvetica's widths (thousandths of the font size) for printable ASCII; other
  // characters count as an average letter. Used to center the caption.
  const HELVETICA = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  const textWidth = (bytes, size) => bytes.reduce((w, b) => w + (b >= 32 && b <= 126 ? HELVETICA[b - 32] : 556), 0) * size / 1000;

  // Text in the PDF's standard font encoding (WinAnsi): Latin-1 as is, a few
  // common punctuation marks mapped, anything else shown as "?".
  const WIN_ANSI = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };
  function winAnsi(text) {
    return Array.from(String(text).replace(/[\r\n\t]+/g, ' '), (ch) => {
      const c = ch.codePointAt(0);
      if ((c >= 32 && c <= 126) || (c >= 0xa0 && c <= 0xff)) return c;
      return WIN_ANSI[ch] || 0x3f;
    });
  }
  const pdfString = (bytes) => '(' + bytes.map((b) => (b === 0x28 || b === 0x29 || b === 0x5c ? '\\' + String.fromCharCode(b) : b < 32 || b > 126 ? '\\' + b.toString(8).padStart(3, '0') : String.fromCharCode(b))).join('') + ')';

  /**
   * A one-page PDF. Sizes are in points (1/72 inch).
   *   sizePt:  the code's width and height (the page is as wide as the code)
   *   vector:  { view: [x, y, w, h] in module units, background: color|null,
   *              layers: [{ color, d }] }  — drawn as shapes, or
   *   image:   { jpeg: Uint8Array, width, height } — drawn over the code's square
   *   caption: optional text under the code
   * Returns a Uint8Array.
   */
  function pdf({ sizePt, vector = null, image = null, caption = '' }) {
    const captionBytes = caption ? winAnsi(caption.trim()).slice(0, 200) : [];
    const fontSize = Math.max(6, Math.min(14, sizePt * 0.06));
    const captionHeight = captionBytes.length ? fontSize * 2.4 : 0;
    const pageW = sizePt;
    const pageH = sizePt + captionHeight;

    let content = '';
    if (vector) {
      const [vx, vy, vw] = vector.view;
      const scale = sizePt / vw;
      // Module units to points: scale, flip y (PDF's y goes up), move the view's corner to the code's.
      content += `q\n${fmt(scale)} 0 0 ${fmt(-scale)} ${fmt(-vx * scale)} ${fmt(pageH + vy * scale)} cm\n`;
      if (vector.background) {
        content += `${rgb(vector.background)} rg\n${fmt(vx)} ${fmt(vy)} ${fmt(vw)} ${fmt(vector.view[3])} re f\n`;
      }
      for (const layer of vector.layers) content += `${rgb(layer.color)} rg\n${pathToPdf(layer.d)}\nf\n`;
      content += 'Q\n';
    } else if (image) {
      content += `q\n${fmt(sizePt)} 0 0 ${fmt(sizePt)} 0 ${fmt(captionHeight)} cm\n/Im0 Do\nQ\n`;
    }
    if (captionBytes.length) {
      const w = textWidth(captionBytes, fontSize);
      const x = Math.max(fontSize * 0.5, (pageW - w) / 2);
      content += `BT\n/F1 ${fmt(fontSize)} Tf\n0 0 0 rg\n${fmt(x)} ${fmt(captionHeight * 0.38)} Td\n${pdfString(captionBytes)} Tj\nET\n`;
    }

    // Objects: 1 catalog, 2 pages, 3 page, 4 content, 5 font, 6 image.
    const enc = new TextEncoder();
    const objects = [];
    const resources = [];
    if (captionBytes.length) resources.push('/Font << /F1 5 0 R >>');
    if (image && !vector) resources.push('/XObject << /Im0 6 0 R >>');
    objects[1] = enc.encode('<< /Type /Catalog /Pages 2 0 R >>');
    objects[2] = enc.encode('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    objects[3] = enc.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(pageW)} ${fmt(pageH)}] /Resources << ${resources.join(' ')} >> /Contents 4 0 R >>`);
    const body = enc.encode(content);
    objects[4] = concat([enc.encode(`<< /Length ${body.length} >>\nstream\n`), body, enc.encode('\nendstream')]);
    objects[5] = enc.encode('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    if (image && !vector) {
      objects[6] = concat([enc.encode(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.jpeg.length} >>\nstream\n`), image.jpeg, enc.encode('\nendstream')]);
    }

    // The header, then a comment of raw high bytes (not UTF-8) that marks the file as binary.
    const parts = [new Uint8Array([...ascii('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])];
    let offset = parts[0].length;
    const offsets = [];
    const count = objects.length;
    for (let i = 1; i < count; i++) {
      if (!objects[i]) { offsets[i] = null; continue; }
      offsets[i] = offset;
      const chunk = concat([enc.encode(`${i} 0 obj\n`), objects[i], enc.encode('\nendobj\n')]);
      parts.push(chunk);
      offset += chunk.length;
    }
    let xref = `xref\n0 ${count}\n0000000000 65535 f \n`;
    for (let i = 1; i < count; i++) {
      xref += offsets[i] === null ? '0000000000 65535 f \n' : `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    parts.push(enc.encode(`${xref}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
    return concat(parts);
  }

  /* ------------------------------------------------------------
   * ZIP files, without libraries. Entries are deflated with the browser's
   * CompressionStream('deflate-raw') where it exists and it helps, and stored
   * as they are otherwise (PNGs are compressed already). File names are UTF-8
   * (general purpose flag bit 11).
   * ------------------------------------------------------------ */
  async function deflateRaw(bytes) {
    if (typeof CompressionStream === 'undefined') return null;
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
      return null; // a browser without deflate-raw: store instead
    }
  }

  // MS-DOS time and date, as ZIP files keep them.
  function dosDateTime(d) {
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return [time, date];
  }

  /**
   * files: [{ name, data: Uint8Array, compress = true }]. Returns a Uint8Array.
   */
  async function zip(files, { date = new Date() } = {}) {
    const enc = new TextEncoder();
    const [time, day] = dosDateTime(date);
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const file of files) {
      const name = enc.encode(file.name);
      const data = file.data;
      const crc = crc32(data);
      let method = 0;
      let body = data;
      if (file.compress !== false) {
        const packed = await deflateRaw(data);
        if (packed && packed.length < data.length) { method = 8; body = packed; }
      }
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);              // version needed: 2.0
      local.setUint16(6, 0x0800, true);          // UTF-8 names
      local.setUint16(8, method, true);
      local.setUint16(10, time, true);
      local.setUint16(12, day, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, body.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      locals.push(new Uint8Array(local.buffer), name, body);

      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true);
      central.setUint16(4, 20, true);            // made by: 2.0
      central.setUint16(6, 20, true);
      central.setUint16(8, 0x0800, true);
      central.setUint16(10, method, true);
      central.setUint16(12, time, true);
      central.setUint16(14, day, true);
      central.setUint32(16, crc, true);
      central.setUint32(20, body.length, true);
      central.setUint32(24, data.length, true);
      central.setUint16(28, name.length, true);
      central.setUint32(42, offset, true);       // where its local header is
      centrals.push(new Uint8Array(central.buffer), name);
      offset += 30 + name.length + body.length;
    }
    const directory = concat(centrals);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, directory.length, true);
    end.setUint32(16, offset, true);
    return concat([...locals, directory, new Uint8Array(end.buffer)]);
  }

  function concat(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  return {
    DPIS, MAX_PIXELS, MIN_PIXELS, MM_PER_INCH,
    printSize, crc32, pngWithDpi, cleanFileName, defaultFileName, uniqueNames,
    parsePath, arcToCubics, pathToPdf, winAnsi, pdf, zip, concat,
  };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Exporter;
