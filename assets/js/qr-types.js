/* ============================================================
   Quick QR — qr-types.js
   Turns each type's form fields into a QR payload string and validates
   the input. Pure logic: no document, no window, so it runs in Node.
   Exposes: QrTypes
   ============================================================ */
var QrTypes = (() => {
  'use strict';

  // Split into what people see as single characters, so an emoji or an accented
  // letter is never cut in half. Falls back to code points without Intl.Segmenter.
  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const graphemes = (s) => (segmenter ? Array.from(segmenter.segment(s), (x) => x.segment) : Array.from(s));

  // Shorten to at most n visible characters, ending with … when cut.
  function truncate(s, n) {
    const chars = graphemes(s);
    return chars.length > n ? chars.slice(0, n - 1).join('') + '…' : s;
  }

  /* ------------------------------------------------------------
   * Escaping & validation helpers
   * ------------------------------------------------------------ */

  // WiFi QR format (MECARD-style): \ ; , : " must be backslash-escaped.
  const escapeWifi = (s) => s.replace(/([\\;,:"])/g, '\\$1');

  // vCard 3.0 text values: escape \ , ; and encode newlines as \n.
  const escapeVCard = (s) =>
    s.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r\n|\r|\n/g, '\\n');

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/;

  // mailto: addresses (RFC 6068): percent-encode everything except unreserved
  // characters and the "some-delims" the RFC allows, so ? & % # can't end the
  // address early or start the query part.
  const encodeMailtoPart = (s) => encodeURIComponent(s)
    .replace(/%(24|2B|2C|3B|3A)/gi, (m) => decodeURIComponent(m));
  function encodeMailtoAddress(address) {
    const at = address.lastIndexOf('@');
    return encodeMailtoPart(address.slice(0, at)) + '@' + encodeMailtoPart(address.slice(at + 1));
  }

  // Returns an error message, or null if the phone number looks usable.
  function phoneError(raw) {
    if (!/^\+?[\d\s().-]+$/.test(raw)) {
      return 'Phone numbers can only contain digits, spaces, +, -, ( ) and dots.';
    }
    const digits = raw.replace(/\D/g, '').length;
    if (digits < 3) return 'That phone number looks too short.';
    if (digits > 15) return 'That phone number looks too long (15 digits max).';
    return null;
  }

  // Normalise to a tel: friendly form: keep a leading + and digits only.
  const normalisePhone = (raw) => (raw.trim().startsWith('+') ? '+' : '') + raw.replace(/\D/g, '');

  // Only strings that clearly try to be links are validated as URLs; anything else is plain text.
  function urlError(value) {
    if (/\s/.test(value)) return 'URLs can’t contain spaces. Check for a stray space or line break.';
    const candidate = /^www\./i.test(value) ? 'https://' + value : value;
    let url;
    try { url = new URL(candidate); } catch { url = null; }
    const host = url && url.hostname;
    const hostOk = host && (host === 'localhost' || (/\./.test(host) && !/^\.|\.$|\.\./.test(host)));
    if (!hostOk) return 'That URL doesn’t look quite right. Try something like https://example.com';
    return null;
  }

  // WiFi payload. History leaves the password out unless the user asks to keep it.
  function wifiPayload(f, { includePassword = true } = {}) {
    let payload = `WIFI:T:${f.security};S:${escapeWifi(f.ssid)};`;
    if (includePassword && f.security !== 'nopass') payload += `P:${escapeWifi(f.password || '')};`;
    if (f.hidden) payload += 'H:true;';
    return payload + ';';
  }

  // Result constructors used by every type builder.
  const ok = (payload, summary, hint = '') => ({ status: 'ok', payload, summary, hint });
  const empty = (field, message) => ({ status: 'empty', field, message });
  const invalid = (field, message) => ({ status: 'invalid', field, message });

  /* ------------------------------------------------------------
   * QR types: each turns form fields into a QR payload string
   * ------------------------------------------------------------ */
  const TYPES = {
    text: {
      label: 'Text / URL',
      build(f) {
        const value = f.content.trim();
        if (!value) return empty('content', 'Type some text or paste a link to get started.');

        if (/^(https?:\/\/|www\.)/i.test(value)) {
          const err = urlError(value);
          if (err) return invalid('content', err);
        }

        let hint = '';
        if (/^www\./i.test(value) || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(value)) {
          hint = 'Tip: start the link with https:// so every scanner opens it as a website.';
        }
        return ok(value, truncate(value.replace(/^https?:\/\//i, ''), 80), hint);
      },
    },

    wifi: {
      label: 'WiFi',
      build(f) {
        if (!f.ssid.trim()) return empty('ssid', 'Enter your network name (SSID).');
        const secured = f.security !== 'nopass';
        if (secured && !f.password) {
          return empty('password', 'Enter the WiFi password, or set security to “None”.');
        }
        if (f.security === 'WPA') {
          const len = f.password.length;
          const isHexKey = len === 64 && /^[0-9a-f]+$/i.test(f.password);
          if ((len < 8 || len > 63) && !isHexKey) {
            return invalid('password', 'WPA passwords are 8 to 63 characters long.');
          }
        }
        return ok(wifiPayload(f), truncate(f.ssid, 80));
      },
    },

    phone: {
      label: 'Phone',
      build(f) {
        const raw = f.phone.trim();
        if (!raw) return empty('phone', 'Enter a phone number, including the country code if you can.');
        const err = phoneError(raw);
        if (err) return invalid('phone', err);
        return ok('tel:' + normalisePhone(raw), raw);
      },
    },

    email: {
      label: 'Email',
      build(f) {
        const address = f.email.trim();
        if (!address) return empty('email', 'Enter the email address messages should go to.');
        if (!EMAIL_RE.test(address)) return invalid('email', 'That email address doesn’t look right, e.g. name@example.com');
        const params = [];
        if (f.subject.trim()) params.push('subject=' + encodeURIComponent(f.subject.trim()));
        if (f.body.trim()) params.push('body=' + encodeURIComponent(f.body.trim()));
        return ok(`mailto:${encodeMailtoAddress(address)}${params.length ? '?' + params.join('&') : ''}`, address);
      },
    },

    vcard: {
      label: 'Contact',
      build(f) {
        const first = f.first.trim();
        const last = f.last.trim();
        if (!first && !last) return empty('first', 'Enter at least a first or last name.');
        const phone = f.phone.trim();
        if (phone) {
          const err = phoneError(phone);
          if (err) return invalid('phone', err);
        }
        const email = f.email.trim();
        if (email && !EMAIL_RE.test(email)) {
          return invalid('email', 'That email address doesn’t look right, e.g. name@example.com');
        }
        // ; and , separate values in a vCard and break some scanners even when escaped.
        if (/[;,]/.test(email)) {
          return invalid('email', 'Email addresses in a contact card can’t contain ; or ,');
        }
        const fullName = [first, last].filter(Boolean).join(' ');
        const lines = [
          'BEGIN:VCARD',
          'VERSION:3.0',
          `N:${escapeVCard(last)};${escapeVCard(first)};;;`,
          `FN:${escapeVCard(fullName)}`,
        ];
        if (f.company.trim()) lines.push(`ORG:${escapeVCard(f.company.trim())}`);
        if (phone) lines.push(`TEL;TYPE=CELL:${normalisePhone(phone)}`);
        if (email) lines.push(`EMAIL:${escapeVCard(email)}`);
        lines.push('END:VCARD');
        return ok(lines.join('\r\n'), truncate(fullName, 80));
      },
    },
  };

  return {
    TYPES,
    escapeWifi,
    escapeVCard,
    EMAIL_RE,
    encodeMailtoAddress,
    wifiPayload,
    graphemes,
    phoneError,
    normalisePhone,
    urlError,
    truncate,
    ok,
    empty,
    invalid,
  };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = QrTypes;
