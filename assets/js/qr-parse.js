/* ============================================================
   Quick QR — qr-parse.js
   Turns decoded QR text back into a type and fields: the reverse of
   qr-types.js, plus the formats other apps use (MECARD, MATMSG, SMSTO,
   vCard 2.1 and 4.0, sms:, geo:). Decoded text is untrusted: anything that
   doesn't parse cleanly falls back to plain text, and nothing here throws.
   Pure logic: no document, no window, so it runs in Node.
   Depends on: QrTypes
   Exposes: QrParse
   ============================================================ */
var QrParse = (() => {
  'use strict';

  /* ------------------------------------------------------------
   * Small helpers
   * ------------------------------------------------------------ */

  // Split on `sep` where it isn't escaped with a backslash. Parts keep their escapes.
  function splitUnescaped(s, sep) {
    const parts = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '\\' && i + 1 < s.length) { cur += c + s[i + 1]; i++; continue; }
      if (c === sep) { parts.push(cur); cur = ''; continue; }
      cur += c;
    }
    parts.push(cur);
    return parts;
  }

  // Index of the first `ch` that isn't escaped, or -1.
  function indexUnescaped(s, ch) {
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\') { i++; continue; }
      if (s[i] === ch) return i;
    }
    return -1;
  }

  // WiFi and MECARD values: a backslash makes the next character literal.
  const unescapeBackslash = (s) => s.replace(/\\(.)/gs, '$1');

  // vCard text values: \n or \N is a line break; \\ \, \; are literal.
  const unescapeVCard = (s) => s.replace(/\\([nN\\,;:])/g, (m, c) => (c === 'n' || c === 'N' ? '\n' : c));

  function decodePercent(s) {
    try { return decodeURIComponent(s); } catch { return null; }
  }

  // Quoted-printable (vCard 2.1), decoded as UTF-8 bytes.
  function decodeQuotedPrintable(s) {
    const bytes = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '=' && /^[0-9a-f]{2}$/i.test(s.slice(i + 1, i + 3))) {
        bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        for (const b of new TextEncoder().encode(s[i])) bytes.push(b);
      }
    }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); } catch { return null; }
  }

  /* ------------------------------------------------------------
   * Punycode (RFC 3492), to show xn-- domains as they would look
   * ------------------------------------------------------------ */
  const PUNY = { base: 36, tMin: 1, tMax: 26, skew: 38, damp: 700, bias: 72, n: 128 };

  function adapt(delta, numPoints, firstTime) {
    delta = firstTime ? Math.floor(delta / PUNY.damp) : delta >> 1;
    delta += Math.floor(delta / numPoints);
    let k = 0;
    while (delta > ((PUNY.base - PUNY.tMin) * PUNY.tMax) >> 1) {
      delta = Math.floor(delta / (PUNY.base - PUNY.tMin));
      k += PUNY.base;
    }
    return Math.floor(k + ((PUNY.base - PUNY.tMin + 1) * delta) / (delta + PUNY.skew));
  }

  function digitOf(c) {
    if (c >= 48 && c <= 57) return c - 22;  // 0-9 → 26-35
    if (c >= 65 && c <= 90) return c - 65;  // A-Z → 0-25
    if (c >= 97 && c <= 122) return c - 97; // a-z → 0-25
    return PUNY.base;
  }

  // Decode one label without its "xn--" prefix. Returns null if it's malformed.
  function punycodeDecode(input) {
    const out = [];
    let i = 0;
    let n = PUNY.n;
    let bias = PUNY.bias;
    const basic = Math.max(0, input.lastIndexOf('-'));
    for (let j = 0; j < basic; j++) {
      const c = input.charCodeAt(j);
      if (c >= 0x80) return null;
      out.push(c);
    }
    for (let index = basic > 0 ? basic + 1 : 0; index < input.length;) {
      const oldi = i;
      let w = 1;
      for (let k = PUNY.base; ; k += PUNY.base) {
        if (index >= input.length) return null;
        const digit = digitOf(input.charCodeAt(index++));
        if (digit >= PUNY.base) return null;
        i += digit * w;
        const t = k <= bias ? PUNY.tMin : k >= bias + PUNY.tMax ? PUNY.tMax : k - bias;
        if (digit < t) break;
        w *= PUNY.base - t;
        if (w > 0x7fffffff) return null;
      }
      const len = out.length + 1;
      bias = adapt(i - oldi, len, oldi === 0);
      n += Math.floor(i / len);
      i %= len;
      if (n > 0x10ffff) return null;
      out.splice(i++, 0, n);
    }
    try { return String.fromCodePoint(...out); } catch { return null; }
  }

  // "xn--pple-43d.com" → { unicode: "аpple.com", punycode: true }
  function decodeHostname(host) {
    let punycode = false;
    const labels = String(host).split('.').map((label) => {
      if (!/^xn--/i.test(label)) return label;
      const decoded = punycodeDecode(label.slice(4).toLowerCase());
      if (decoded === null) return label;
      punycode = true;
      return decoded;
    });
    return { unicode: labels.join('.'), punycode };
  }

  /* ------------------------------------------------------------
   * Formats
   * ------------------------------------------------------------ */

  // WIFI:T:WPA;S:name;P:pass;H:true;;  (fields in any order)
  function parseWifi(body) {
    const values = {};
    for (const part of splitUnescaped(body, ';')) {
      const colon = indexUnescaped(part, ':');
      if (colon < 1) continue;
      const key = part.slice(0, colon).toUpperCase();
      let raw = part.slice(colon + 1);
      // Some apps put the SSID or password in plain double quotes.
      if (raw.length >= 2 && raw[0] === '"' && raw[raw.length - 1] === '"' && raw[raw.length - 2] !== '\\') raw = raw.slice(1, -1);
      if (!(key in values)) values[key] = unescapeBackslash(raw);
    }
    const ssid = values.S;
    if (!ssid) return null;
    const password = values.P || '';
    const t = (values.T || '').toUpperCase();
    const security = t === 'WEP' ? 'WEP' : t === 'NOPASS' || (!t && !password) ? 'nopass' : 'WPA';
    const hidden = /^true$/i.test(values.H || '');
    return {
      kind: 'wifi',
      type: 'wifi',
      fields: { ssid, security, password: security === 'nopass' ? '' : password, hidden },
      details: { ssid, security: values.T || (password ? 'WPA' : 'nopass'), password, hidden },
    };
  }

  const contact = (c) => ({
    kind: 'vcard',
    type: 'vcard',
    fields: { first: c.first || '', last: c.last || '', phone: c.phone || '', email: c.email || '', company: c.company || '' },
    details: c,
  });

  // vCard 2.1, 3.0 and 4.0.
  function parseVCard(text) {
    // Unfold: a line break followed by a space or tab continues the line.
    const lines = text.replace(/\r\n[ \t]|\n[ \t]|\r[ \t]/g, '').split(/\r\n|\n|\r/);
    const c = { phones: [], emails: [] };
    let hasEnd = false;
    for (let li = 0; li < lines.length; li++) {
      let line = lines[li];
      const colon = line.indexOf(':');
      if (colon < 1) continue;
      const left = line.slice(0, colon).split(';');
      const name = left[0].replace(/^[^.]*\./, '').toUpperCase(); // drop "item1." groups
      const params = left.slice(1).map((p) => p.toUpperCase());
      let value = line.slice(colon + 1);
      if (name === 'END') { hasEnd = true; break; }
      if (params.some((p) => p === 'QUOTED-PRINTABLE' || p === 'ENCODING=QUOTED-PRINTABLE')) {
        // Soft line breaks: a trailing "=" joins the next line.
        while (value.endsWith('=') && li + 1 < lines.length) value = value.slice(0, -1) + lines[++li];
        const decoded = decodeQuotedPrintable(value);
        if (decoded === null) return null;
        value = decoded;
      }
      const typeParam = params.join(';');
      switch (name) {
        case 'N': {
          const [last = '', first = '', middle = ''] = splitUnescaped(value, ';').map(unescapeVCard);
          Object.assign(c, { last, first, middle });
          break;
        }
        case 'FN': c.fullName = unescapeVCard(value); break;
        case 'ORG': c.company = unescapeVCard(splitUnescaped(value, ';')[0]); break;
        case 'TITLE': c.title = unescapeVCard(value); break;
        case 'TEL': c.phones.push({ number: value.replace(/^tel:/i, ''), type: typeParam }); break;
        case 'EMAIL': c.emails.push(unescapeVCard(value)); break;
        case 'URL': c.url = unescapeVCard(value); break;
        case 'ADR': c.address = splitUnescaped(value, ';').map(unescapeVCard).filter(Boolean).join(', '); break;
        case 'NOTE': c.note = unescapeVCard(value); break;
        default: break;
      }
    }
    if (!hasEnd && !c.first && !c.last && !c.fullName) return null;
    if (!c.first && !c.last && c.fullName) c.first = c.fullName;
    if (!c.first && !c.last) return null;
    const cell = c.phones.find((p) => /CELL/.test(p.type)) || c.phones[0];
    c.phone = cell ? cell.number : '';
    c.email = c.emails[0] || '';
    return contact(c);
  }

  // MECARD:N:Doe,John;TEL:+1555;EMAIL:a@b.c;ORG:Acme;;
  function parseMecard(body) {
    const c = { phones: [], emails: [] };
    for (const part of splitUnescaped(body, ';')) {
      const colon = indexUnescaped(part, ':');
      if (colon < 1) continue;
      const key = part.slice(0, colon).toUpperCase();
      const raw = part.slice(colon + 1);
      if (key === 'N') {
        const [last = '', first = ''] = splitUnescaped(raw, ',').map(unescapeBackslash);
        Object.assign(c, { last, first });
      } else if (key === 'TEL') c.phones.push({ number: unescapeBackslash(raw), type: '' });
      else if (key === 'EMAIL') c.emails.push(unescapeBackslash(raw));
      else if (key === 'ORG') c.company = unescapeBackslash(raw);
      else if (key === 'URL') c.url = unescapeBackslash(raw);
      else if (key === 'ADR') c.address = unescapeBackslash(raw);
      else if (key === 'NOTE') c.note = unescapeBackslash(raw);
    }
    if (!c.first && !c.last) return null;
    c.phone = c.phones[0] ? c.phones[0].number : '';
    c.email = c.emails[0] || '';
    return contact(c);
  }

  // mailto:a@b.c?subject=..&body=..  (RFC 6068; "+" is a literal plus)
  function parseMailto(rest) {
    const q = rest.indexOf('?');
    const to = (q < 0 ? rest : rest.slice(0, q)).split(',').map(decodePercent);
    if (to.includes(null)) return null;
    const params = {};
    if (q >= 0) {
      for (const pair of rest.slice(q + 1).split('&')) {
        if (!pair) continue;
        const eq = pair.indexOf('=');
        const key = decodePercent(eq < 0 ? pair : pair.slice(0, eq));
        const value = decodePercent(eq < 0 ? '' : pair.slice(eq + 1));
        if (key === null || value === null) return null;
        const k = key.toLowerCase();
        if (!(k in params)) params[k] = value;
      }
    }
    const recipients = to.filter(Boolean).concat(params.to ? params.to.split(',') : []);
    if (!recipients.length) return null;
    return email(recipients, params.subject || '', params.body || '', params.cc || '');
  }

  // MATMSG:TO:a@b.c;SUB:Hello;BODY:Text;;
  function parseMatmsg(body) {
    const v = {};
    for (const part of splitUnescaped(body, ';')) {
      const colon = indexUnescaped(part, ':');
      if (colon < 1) continue;
      const key = part.slice(0, colon).toUpperCase();
      if (!(key in v)) v[key] = unescapeBackslash(part.slice(colon + 1));
    }
    if (!v.TO) return null;
    return email(v.TO.split(','), v.SUB || '', v.BODY || '', '');
  }

  function email(recipients, subject, body, cc) {
    const to = recipients.map((s) => s.trim()).filter(Boolean);
    return {
      kind: 'email',
      type: 'email',
      fields: { email: to[0], subject, body },
      details: { to, subject, body, cc },
    };
  }

  function parseTel(rest) {
    const number = decodePercent(rest);
    if (!number || !/\d/.test(number)) return null;
    return { kind: 'phone', type: 'phone', fields: { phone: number }, details: { phone: number } };
  }

  // SMSTO:+1555:Hello  or  sms:+1555?body=Hello  (also sms:+1555;?&body=)
  function parseSms(scheme, rest) {
    let number;
    let body = '';
    if (scheme === 'SMSTO') {
      const colon = rest.indexOf(':');
      number = colon < 0 ? rest : rest.slice(0, colon);
      body = colon < 0 ? '' : rest.slice(colon + 1);
    } else {
      const q = rest.indexOf('?');
      number = decodePercent((q < 0 ? rest : rest.slice(0, q)).replace(/;$/, ''));
      if (q >= 0) {
        for (const pair of rest.slice(q + 1).split('&')) {
          const [k, v = ''] = pair.split('=');
          if (k.toLowerCase() === 'body') { body = decodePercent(v); break; }
        }
      }
    }
    if (number === null || body === null || !/\d/.test(number || '')) return null;
    return { kind: 'sms', type: 'sms', fields: { phone: number, message: body }, details: { phone: number, body } };
  }

  // geo:lat,lon[,alt][;params][?q=label]
  function parseGeo(rest) {
    const q = rest.indexOf('?');
    const coords = (q < 0 ? rest : rest.slice(0, q)).split(';')[0].split(',');
    if (coords.length < 2 || coords.length > 3) return null;
    const nums = coords.map((x) => (/^-?\d+(\.\d+)?$/.test(x.trim()) ? Number(x) : NaN));
    const [lat, lon, alt] = nums;
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || (coords.length === 3 && !Number.isFinite(alt))) return null;
    let label = '';
    if (q >= 0) {
      for (const pair of rest.slice(q + 1).split('&')) {
        const [k, v = ''] = pair.split('=');
        if (k.toLowerCase() === 'q') label = decodePercent(v.replace(/\+/g, ' ')) || '';
      }
    }
    // "?q=lat,lng(Name)" (what Quick QR and many apps write): the name is in brackets.
    const named = /^\s*-?[\d.]+\s*,\s*-?[\d.]+\s*\(([\s\S]*)\)\s*$/.exec(label);
    if (named) label = named[1];
    else if (/^\s*-?[\d.]+\s*,\s*-?[\d.]+\s*$/.test(label)) label = '';
    return {
      kind: 'geo',
      type: 'geo',
      fields: { lat: coords[0].trim(), lng: coords[1].trim(), name: label },
      details: { lat, lon, alt: coords.length === 3 ? alt : null, label },
    };
  }

  // Any single token that looks like "scheme:something" and parses as a URL.
  function parseUrl(text) {
    if (/\s/.test(text) || !/^[a-z][a-z0-9+.-]*:./i.test(text)) return null;
    let url;
    try { url = new URL(text); } catch { return null; }
    const scheme = url.protocol.slice(0, -1).toLowerCase();
    const web = scheme === 'http' || scheme === 'https';
    if (web && !url.hostname) return null;
    const details = { href: text, scheme, safe: web, host: '', hostUnicode: '', punycode: false, userinfo: false, parts: null };
    if (web) {
      const host = decodeHostname(url.hostname);
      details.host = url.hostname;
      details.hostUnicode = host.unicode;
      details.punycode = host.punycode;
      details.userinfo = !!(url.username || url.password);
      // Split the address as written, so the domain can be emphasized.
      const start = text.indexOf('//') + 2;
      let authorityEnd = text.slice(start).search(/[/?#]/);
      authorityEnd = authorityEnd < 0 ? text.length : start + authorityEnd;
      const authority = text.slice(start, authorityEnd);
      const at = authority.lastIndexOf('@');
      const hostStart = start + (at >= 0 ? at + 1 : 0);
      const hostText = text.slice(hostStart, authorityEnd).replace(/:\d*$/, '');
      details.parts = {
        before: text.slice(0, hostStart),
        host: host.punycode ? host.unicode : hostText,
        after: text.slice(hostStart + hostText.length),
      };
    }
    return { kind: 'url', type: 'text', fields: null, details };
  }

  /* ------------------------------------------------------------
   * Entry point
   * ------------------------------------------------------------ */
  function detect(text) {
    const t = text.trim();
    const m = /^([a-z]+):/i.exec(t);
    const scheme = m ? m[1].toUpperCase() : '';
    const rest = m ? t.slice(m[0].length) : '';
    if (scheme === 'WIFI') return parseWifi(rest);
    if (scheme === 'MECARD') return parseMecard(rest);
    if (scheme === 'MATMSG') return parseMatmsg(rest);
    if (scheme === 'MAILTO') return parseMailto(rest);
    if (scheme === 'TEL') return parseTel(rest);
    if (scheme === 'SMSTO' || scheme === 'SMS') return parseSms(scheme, rest);
    if (scheme === 'GEO') return parseGeo(rest);
    if (/^BEGIN:VCARD/i.test(t)) return parseVCard(t);
    return parseUrl(t);
  }

  // Parse decoded QR text. Always returns an object, never throws:
  //   kind    what it is: url, wifi, vcard, email, phone, sms, geo or text
  //   details readable fields for showing the result
  //   type    the Create tab that makes this code again, and
  //   fields  its form values. Only set when they rebuild a valid code;
  //           otherwise the Text tab with the exact raw text.
  function parse(text) {
    const raw = typeof text === 'string' ? text : '';
    let found = null;
    try { found = detect(raw); } catch { found = null; }
    const result = found || { kind: 'text', type: 'text', fields: null, details: { text: raw } };
    let { type, fields } = result;
    if (fields) {
      let ok = false;
      try { ok = QrTypes.TYPES[type].build({ ...emptyFields(type), ...fields }).status === 'ok'; } catch { ok = false; }
      if (!ok) fields = null;
    }
    if (!fields) {
      type = 'text';
      fields = { content: raw };
    }
    return { kind: result.kind, raw, details: result.details, type, fields: { ...emptyFields(type), ...fields } };
  }

  /* ------------------------------------------------------------
   * What to show for a parsed code (Read mode). Pure, so it's tested in Node;
   * the page puts every value on screen as plain text.
   * ------------------------------------------------------------ */
  const TITLES = {
    url: 'Link', wifi: 'WiFi network', vcard: 'Contact', email: 'Email',
    phone: 'Phone number', sms: 'Text message', geo: 'Location', text: 'Text',
  };

  function securityLabel(raw) {
    const t = String(raw || '').toUpperCase();
    if (!t || t === 'NOPASS') return 'None (open)';
    if (t === 'SAE') return 'WPA3 (SAE)';
    if (t === 'WPA') return 'WPA / WPA2 / WPA3';
    return String(raw);
  }

  // A safe file name for a contact: letters and digits only.
  function fileSlug(name) {
    const slug = String(name).normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return slug || 'contact';
  }

  //   title     heading for the result, e.g. "WiFi network"
  //   rows      [{ label, value, secret }] readable fields; secret values start hidden
  //   warnings  plain-text warnings to show
  //   link      for links: { href, parts, canOpen }; only http(s) can be opened
  //   vcf       for contacts: the .vcf file text, and vcfName its file name
  function describe(p) {
    const d = (p && p.details) || {};
    const rows = [];
    const warnings = [];
    let link = null;
    let vcf = null;
    let vcfName = null;
    const add = (label, value, extra) => {
      if (value === undefined || value === null || String(value) === '') return;
      rows.push({ label, value: String(value), secret: false, ...extra });
    };

    switch (p && p.kind) {
      case 'url':
        link = { href: d.href, parts: d.parts, canOpen: !!d.safe };
        if (!d.safe) {
          warnings.push(`This isn’t a web address: it starts with “${d.scheme}:”. Links like this can run code or open another app, so it can’t be opened from here.`);
        }
        if (d.punycode) {
          warnings.push(`This address uses international characters. It shows as ${d.hostUnicode} but is really ${d.host}, so it may imitate another site.`);
        }
        if (d.userinfo) {
          warnings.push(`The part before “@” isn’t the website. This link goes to ${d.hostUnicode}.`);
        }
        break;
      case 'wifi':
        add('Network', d.ssid);
        add('Security', securityLabel(d.security));
        if (d.hidden) add('Hidden network', 'Yes');
        if (p.fields.security !== 'nopass' || d.password) add('Password', d.password, { secret: true });
        break;
      case 'vcard': {
        const name = [d.first, d.middle, d.last].filter(Boolean).join(' ') || d.fullName;
        add('Name', name);
        (d.phones || []).forEach((ph) => add('Phone', ph.number));
        (d.emails || []).forEach((em) => add('Email', em));
        add('Company', d.company);
        add('Job title', d.title);
        add('Address', d.address);
        add('Website', d.url);
        add('Note', d.note);
        if (/^BEGIN:VCARD/i.test(p.raw.trim())) {
          vcf = p.raw.trim();
        } else {
          const built = QrTypes.TYPES.vcard.build(p.fields);
          vcf = built.status === 'ok' ? built.payload : null;
        }
        vcfName = `${fileSlug(name)}.vcf`;
        break;
      }
      case 'email':
        add('To', (d.to || []).join(', '));
        add('Cc', d.cc);
        add('Subject', d.subject);
        add('Message', d.body);
        break;
      case 'phone':
        add('Number', d.phone);
        break;
      case 'sms':
        add('Number', d.phone);
        add('Message', d.body);
        break;
      case 'geo':
        add('Latitude', d.lat);
        add('Longitude', d.lon);
        if (d.alt !== null && d.alt !== undefined) add('Altitude', `${d.alt} m`);
        add('Label', d.label);
        break;
      default:
        break;
    }
    return { title: TITLES[p && p.kind] || 'Text', rows, warnings, link, vcf, vcfName };
  }

  function emptyFields(type) {
    return {
      text: { content: '' },
      wifi: { ssid: '', security: 'WPA', password: '', hidden: false },
      phone: { phone: '' },
      email: { email: '', subject: '', body: '' },
      vcard: { first: '', last: '', phone: '', email: '', company: '' },
      sms: { phone: '', message: '' },
      geo: { lat: '', lng: '', name: '' },
    }[type];
  }

  return { parse, describe, decodeHostname, punycodeDecode, splitUnescaped, unescapeVCard };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = QrParse;
