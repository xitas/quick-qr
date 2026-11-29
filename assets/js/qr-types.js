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

  /* ------------------------------------------------------------
   * Coordinates for the Location type. Both "." and "," work as the decimal
   * mark, and a pasted "lat, lng" pair is recognised. Nothing is looked up.
   * ------------------------------------------------------------ */
  const NUMBER_RE = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/;

  // "51,5" → "51.5"; "+0.120" → "0.120". Returns null if it isn't a plain number.
  function normaliseNumber(raw) {
    const t = String(raw).trim();
    if (!NUMBER_RE.test(t)) return null;
    let s = t.replace(',', '.').replace(/^\+/, '');
    if (s.startsWith('.')) s = '0' + s;
    if (s.startsWith('-.')) s = '-0' + s.slice(1);
    if (s.endsWith('.')) s = s.slice(0, -1);
    return s;
  }

  // Split text like "51.5007, -0.1246" or "51,5007; -0,1246" into two numbers.
  // A lone "51,5007" is one number with a decimal comma, not a pair.
  function splitCoordinatePair(raw) {
    const t = String(raw).trim();
    let parts = null;
    if (t.includes(';')) parts = t.split(';');
    else if (/,\s|\s/.test(t)) parts = t.split(/\s*,\s+|\s+/);
    else if (t.includes('.') && t.includes(',')) parts = t.split(',');
    if (!parts || parts.length !== 2) return null;
    const lat = normaliseNumber(parts[0]);
    const lng = normaliseNumber(parts[1]);
    return lat !== null && lng !== null ? { lat, lng } : null;
  }

  // geo: and the ?q= label need ( ) encoded too, which encodeURIComponent leaves alone.
  const encodeGeoLabel = (s) => encodeURIComponent(s).replace(/[()!'*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

  /* ------------------------------------------------------------
   * Calendar events (iCalendar, RFC 5545)
   * ------------------------------------------------------------ */

  // TEXT values: escape \ ; , and write line breaks as \n.
  const escapeICal = (s) => String(s)
    .replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');

  const utf8Bytes = (ch) => {
    const c = ch.codePointAt(0);
    return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  };

  // Fold a content line at 75 bytes (RFC 5545 3.1, and RFC 2425 for vCard):
  // continuation lines start with one space. Splits only between characters,
  // never inside a UTF-8 one.
  function foldLine(line) {
    const out = [];
    let cur = '';
    let bytes = 0;
    let limit = 75;
    for (const ch of line) {
      const n = utf8Bytes(ch);
      if (bytes + n > limit) {
        out.push(cur);
        cur = ' ';
        bytes = 1;
        limit = 75;
      }
      cur += ch;
      bytes += n;
    }
    out.push(cur);
    return out.join('\r\n');
  }

  const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;
  const pad = (n, w = 2) => String(n).padStart(w, '0');

  // "2026-11-29" → [2026, 11, 29], or null if it isn't a real date.
  function parseDate(s) {
    const m = DATE_RE.exec(String(s || '').trim());
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const t = new Date(Date.UTC(y, mo - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? [y, mo, d] : null;
  }

  function parseTime(s) {
    const m = TIME_RE.exec(String(s || '').trim());
    if (!m) return null;
    const [h, mi, se = 0] = [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
    return h < 24 && mi < 60 && se < 60 ? [h, mi, se] : null;
  }

  // Local date and time (the user's time zone) → a Date.
  const localDate = ([y, mo, d], [h, mi, se]) => new Date(y, mo - 1, d, h, mi, se);

  // A Date → "20261129T083000Z" (UTC).
  const icalUtc = (t) => `${pad(t.getUTCFullYear(), 4)}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}Z`;

  // [2026, 11, 29] → "20261129"; with days added, using UTC so time zones can't shift it.
  function icalDate([y, mo, d], addDays = 0) {
    const t = new Date(Date.UTC(y, mo - 1, d + addDays));
    return `${pad(t.getUTCFullYear(), 4)}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}`;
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
        const website = (f.url || '').trim();
        if (/\s/.test(website)) return invalid('url', 'Website addresses can’t contain spaces.');
        const fullName = [first, last].filter(Boolean).join(' ');
        const opt = (name) => (f[name] || '').trim();
        const lines = [
          'BEGIN:VCARD',
          'VERSION:3.0',
          `N:${escapeVCard(last)};${escapeVCard(first)};;;`,
          `FN:${escapeVCard(fullName)}`,
        ];
        if (f.company.trim()) lines.push(`ORG:${escapeVCard(f.company.trim())}`);
        if (opt('title')) lines.push(`TITLE:${escapeVCard(opt('title'))}`);
        if (phone) lines.push(`TEL;TYPE=CELL:${normalisePhone(phone)}`);
        if (email) lines.push(`EMAIL:${escapeVCard(email)}`);
        // URL is a URI value, not text, so it isn't escaped (it can't contain spaces).
        if (website) lines.push(`URL:${website}`);
        // ADR: post office box; extended address; street; city; region; postal code; country.
        const address = ['street', 'city', 'region', 'postal', 'country'].map(opt);
        if (address.some(Boolean)) lines.push(`ADR;TYPE=WORK:;;${address.map(escapeVCard).join(';')}`);
        if (opt('note')) lines.push(`NOTE:${escapeVCard(opt('note'))}`);
        lines.push('END:VCARD');
        // Long lines are folded at 75 bytes, as RFC 2425 recommends; short ones are unchanged.
        return ok(lines.map(foldLine).join('\r\n'), truncate(fullName, 80));
      },
    },

    sms: {
      label: 'SMS',
      build(f) {
        const raw = f.phone.trim();
        if (!raw) return empty('phone', 'Enter the phone number the message should go to.');
        const err = phoneError(raw);
        if (err) return invalid('phone', err);
        // SMSTO:number:message is read by most scanner apps. The message is
        // everything after the second colon, so it needs no escaping.
        const message = f.message.trim();
        return ok(`SMSTO:${normalisePhone(raw)}:${message}`, raw);
      },
    },

    geo: {
      label: 'Location',
      build(f) {
        let latRaw = f.lat.trim();
        let lngRaw = f.lng.trim();
        // A pasted "lat, lng" pair in either box fills both.
        const pair = splitCoordinatePair(latRaw) || (!latRaw && splitCoordinatePair(lngRaw));
        if (pair && (!lngRaw || !latRaw || lngRaw === latRaw)) {
          latRaw = pair.lat;
          lngRaw = pair.lng;
        }
        if (!latRaw) return empty('lat', 'Enter the latitude, or paste “latitude, longitude” to fill both.');
        if (!lngRaw) return empty('lng', 'Enter the longitude.');
        const lat = normaliseNumber(latRaw);
        if (lat === null) return invalid('lat', 'Latitude must be a number, like 51.5007.');
        const lng = normaliseNumber(lngRaw);
        if (lng === null) return invalid('lng', 'Longitude must be a number, like -0.1246.');
        if (Math.abs(Number(lat)) > 90) return invalid('lat', 'Latitude must be between −90 and 90.');
        if (Math.abs(Number(lng)) > 180) return invalid('lng', 'Longitude must be between −180 and 180.');
        const name = f.name.trim();
        let payload = `geo:${lat},${lng}`;
        if (name) payload += `?q=${lat},${lng}(${encodeGeoLabel(name)})`;
        return ok(payload, truncate(name || `${lat}, ${lng}`, 80));
      },
    },

    event: {
      label: 'Event',
      build(f) {
        const title = f.title.trim();
        if (!title) return empty('title', 'Enter a title for the event.');
        const allDay = !!f.allDay;
        const startDate = parseDate(f.startDate);
        if (!String(f.startDate || '').trim()) return empty('startDate', 'Enter the date the event starts.');
        if (!startDate) return invalid('startDate', 'That start date isn’t a real date.');
        const endDate = parseDate(f.endDate);
        if (!String(f.endDate || '').trim()) return empty('endDate', 'Enter the date the event ends.');
        if (!endDate) return invalid('endDate', 'That end date isn’t a real date.');

        let dtstart;
        let dtend;
        if (allDay) {
          // All-day: dates only, and the end is the day after the last day (exclusive).
          if (icalDate(endDate) < icalDate(startDate)) {
            return invalid('endDate', 'The event must end after it starts. The last day can’t be before the first day.');
          }
          dtstart = `DTSTART;VALUE=DATE:${icalDate(startDate)}`;
          dtend = `DTEND;VALUE=DATE:${icalDate(endDate, 1)}`;
        } else {
          if (!String(f.startTime || '').trim()) return empty('startTime', 'Enter the time the event starts, or choose All day.');
          const startTime = parseTime(f.startTime);
          if (!startTime) return invalid('startTime', 'That start time isn’t valid.');
          if (!String(f.endTime || '').trim()) return empty('endTime', 'Enter the time the event ends, or choose All day.');
          const endTime = parseTime(f.endTime);
          if (!endTime) return invalid('endTime', 'That end time isn’t valid.');
          // Times are entered in the user's time zone and written in UTC.
          const start = localDate(startDate, startTime);
          const end = localDate(endDate, endTime);
          if (!(end > start)) {
            const field = icalDate(endDate) === icalDate(startDate) ? 'endTime' : 'endDate';
            return invalid(field, 'The event must end after it starts.');
          }
          dtstart = `DTSTART:${icalUtc(start)}`;
          dtend = `DTEND:${icalUtc(end)}`;
        }

        const lines = ['BEGIN:VEVENT', `SUMMARY:${escapeICal(title)}`, dtstart, dtend];
        const location = f.location.trim();
        const description = f.description.trim();
        if (location) lines.push(`LOCATION:${escapeICal(location)}`);
        if (description) lines.push(`DESCRIPTION:${escapeICal(description)}`);
        lines.push('END:VEVENT');
        return ok(lines.map(foldLine).join('\r\n'), truncate(title, 80));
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
    normaliseNumber,
    splitCoordinatePair,
    escapeICal,
    foldLine,
    icalDate,
    icalUtc,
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
