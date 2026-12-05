/* ============================================================
   Quick QR — share.js
   Share links: a code's content and style in the address's hash (#...), so
   it never reaches a server. Format: "v1" (the version), "z" (deflate-raw
   compressed) or "u" (not compressed, where the browser can't compress),
   a dot, the CRC-32 of the JSON in hex, a dot, and the data in base64url:
     #v1z.<crc32>.<base64url>
   A WiFi password is only included when the user asks. Logos aren't included.
   Opening a link checks every value (Library.check) and uses defaults for
   anything invalid; a link that is cut off or damaged is refused whole.
   Pure: no document, no window. Uses Library, Render, Exporter (globals).
   Exposes: ShareLink
   ============================================================ */
var ShareLink = (() => {
  'use strict';

  const VERSION = 'v1';
  const HOME = 'https://xitas.github.io/quick-qr/';   // used for links made from a page opened from disk
  const MAX_HASH = 8000;                              // longer hashes aren't links this page made

  /* ------------------------------------------------------------
   * base64url, deflate-raw, and the checksum.
   * ------------------------------------------------------------ */
  function toBase64url(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromBase64url(text) {
    if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
    const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
    try {
      return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    } catch {
      return null;
    }
  }

  async function pipe(bytes, stream) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  }
  async function deflate(bytes) {
    if (typeof CompressionStream === 'undefined') return null;
    try { return await pipe(bytes, new CompressionStream('deflate-raw')); } catch { return null; }
  }
  async function inflate(bytes) {
    if (typeof DecompressionStream === 'undefined') return null;
    try { return await pipe(bytes, new DecompressionStream('deflate-raw')); } catch { return null; }
  }

  const crcHex = (bytes) => Exporter.crc32(bytes).toString(16).padStart(8, '0');

  /* ------------------------------------------------------------
   * What goes in a link.
   * ------------------------------------------------------------ */
  // The content and style of a code (as Create mode has it) in short keys.
  function pack(code, { includePassword = false } = {}) {
    const fields = { ...code.fields };
    let p = 0;
    if (code.type === 'wifi' && fields.security !== 'nopass' && fields.password) {
      if (includePassword) p = 1; else fields.password = '';
    }
    const data = { t: code.type, f: fields, c: [code.fg, code.bg], s: code.size, e: code.ecl, y: code.style || {} };
    if (code.type === 'wifi') data.p = p;
    return data;
  }

  // A code from a link's data, every value checked (Library.check); null if
  // the content doesn't make a code at all.
  function unpack(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const colors = Array.isArray(data.c) ? data.c : [];
    const passwordIncluded = data.t === 'wifi' && data.p === 1;
    const record = Library.check({
      v: 1, type: data.t, fields: data.f, fg: colors[0], bg: colors[1], size: data.s, ecl: data.e,
      style: data.y && typeof data.y === 'object' && !Array.isArray(data.y) ? data.y : {},
      // A WiFi code shared without its password is still a valid link.
      passwordOmitted: data.t === 'wifi' && !passwordIncluded,
    }, { rememberWifiPasswords: passwordIncluded });
    if (!record) return null;
    const { type, fields, fg, bg, size, ecl, style } = record;
    return { type, fields, fg, bg, size, ecl, style: Render.styleDiff(style), passwordIncluded: passwordIncluded && !!fields.password, passwordOmitted: !!record.passwordOmitted };
  }

  /* ------------------------------------------------------------
   * Links.
   * ------------------------------------------------------------ */
  // The hash for a code ("#v1z.…"), compressed where the browser can.
  async function encode(code, options = {}) {
    const json = new TextEncoder().encode(JSON.stringify(pack(code, options)));
    const crc = crcHex(json);
    const packed = options.compress === false ? null : await deflate(json);
    return packed && packed.length < json.length
      ? `#${VERSION}z.${crc}.${toBase64url(packed)}`
      : `#${VERSION}u.${crc}.${toBase64url(json)}`;
  }

  // The page a link opens: this page's address, or the online version for a
  // page opened from disk (a file:// link wouldn't work for anyone else).
  function baseUrl(location) {
    if (!location || location.protocol === 'file:' || !/^https?:$/.test(location.protocol)) return HOME;
    return `${location.origin}${location.pathname}`;
  }

  const isShareHash = (hash) => typeof hash === 'string' && hash.startsWith(`#${VERSION}`);

  /**
   * Read a hash. { code } for a good link, { error: 'incomplete' } for a cut
   * off or damaged one, or { error: 'unsupported' } where this browser can't
   * decompress it. Never throws.
   */
  async function decode(hash) {
    try {
      const m = typeof hash === 'string' && hash.length <= MAX_HASH && hash.match(/^#v1([zu])\.([0-9a-f]{8})\.([A-Za-z0-9_-]+)$/);
      if (!m) return { error: 'incomplete' };
      const [, mode, crc, data] = m;
      const raw = fromBase64url(data);
      if (!raw) return { error: 'incomplete' };
      let json = raw;
      if (mode === 'z') {
        if (typeof DecompressionStream === 'undefined') return { error: 'unsupported' };
        json = await inflate(raw);
        if (!json) return { error: 'incomplete' };
      }
      if (crcHex(json) !== crc) return { error: 'incomplete' };
      const text = new TextDecoder('utf-8', { fatal: true }).decode(json);
      const code = unpack(JSON.parse(text));
      return code ? { code } : { error: 'incomplete' };
    } catch {
      return { error: 'incomplete' };
    }
  }

  return { VERSION, HOME, MAX_HASH, toBase64url, fromBase64url, pack, unpack, encode, decode, baseUrl, isShareHash };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = ShareLink;
