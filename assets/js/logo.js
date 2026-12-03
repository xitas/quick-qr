/* ============================================================
   Quick QR — logo.js
   Logos for the middle of a code: telling the file types apart, and cleaning
   SVG logos before they are used. A logo is untrusted: an SVG can carry
   scripts, event handlers, links to other sites and embedded HTML. clean()
   rebuilds the SVG from an allowlist of drawing elements and attributes, so
   anything it doesn't know is left out. The page then only ever draws the
   result as an image (never inserting it into the page), where browsers
   don't run scripts or load anything anyway.
   Pure: no document, no window.
   Exposes: Logo
   ============================================================ */
var Logo = (() => {
  'use strict';

  const MAX_FILE_BYTES = 5 * 1024 * 1024;   // larger files are refused
  const MAX_SVG_CHARS = 1024 * 1024;        // an SVG logo this long is refused
  const MAX_ELEMENTS = 20000;
  const MAX_DEPTH = 64;

  // What kind of image the file is, from its first bytes (the name and the
  // type the browser reports can't be trusted): 'png', 'jpeg', 'webp', 'svg' or null.
  function sniff(bytes) {
    const b = bytes || [];
    const at = (i, ...v) => v.every((x, k) => b[i + k] === x);
    if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
    if (at(0, 0xff, 0xd8, 0xff)) return 'jpeg';
    if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp';
    // SVG is text: skip a byte order mark and white space, then look for markup.
    let head = '';
    for (let i = 0; i < Math.min(b.length, 2048); i++) head += String.fromCharCode(b[i]);
    head = head.replace(/^\xef\xbb\xbf/, '').trimStart();
    // Markup with an <svg> element near the top; clean() checks the rest.
    if (head.startsWith('<') && /<svg[\s>/]/.test(head)) return 'svg';
    return null;
  }

  /* ------------------------------------------------------------
   * The allowlist. Elements not listed are left out with everything inside
   * them (script, foreignObject, iframe, animation, …). "a" is unwrapped:
   * its drawing is kept, the link isn't.
   * ------------------------------------------------------------ */
  const ELEMENTS = new Set([
    'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc',
    'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
    'text', 'tspan', 'textPath',
    'linearGradient', 'radialGradient', 'stop', 'pattern', 'clipPath', 'mask', 'marker',
    'filter', 'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feDropShadow', 'feFlood',
    'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR', 'feGaussianBlur', 'feMerge', 'feMergeNode', 'feMorphology', 'feOffset',
    'image', 'style',
  ]);
  const UNWRAP = new Set(['a', 'switch']);

  // Attribute names: plain ones, and these namespaced ones only.
  const NAMESPACED = new Set(['xlink:href', 'xml:space', 'xmlns:xlink']);
  const plainName = /^[a-zA-Z][a-zA-Z0-9_.-]*$/;

  // Only links within the logo itself ("#id"), and raster pictures embedded in
  // an <image> as data: URLs, which can't load anything else.
  const RASTER_DATA = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i;

  // CSS (in style="" and <style>): url() may only point within the logo, and
  // @import, expression() and script URLs are removed.
  function cleanCss(css) {
    return css
      .replace(/\\/g, '')                                   // no CSS escapes to hide things behind
      .replace(/@import[^;]*;?/gi, '')
      .replace(/url\(\s*(['"]?)\s*(?!#)[^)]*\)/gi, 'none')
      .replace(/expression\s*\(/gi, '(')
      .replace(/(java|vb)script\s*:/gi, '')
      .replace(/-moz-binding[^;]*;?/gi, '')
      .replace(/</g, '');
  }

  function cleanAttribute(element, name, value) {
    const lower = name.toLowerCase();
    if (lower.startsWith('on')) return null;                       // event handlers
    if (!(plainName.test(name) || NAMESPACED.has(name))) return null;
    if (lower === 'xmlns' || lower === 'xmlns:xlink') return null;  // written fresh on output
    if (lower === 'href' || lower === 'xlink:href') {
      const v = value.trim();
      if (/^#[A-Za-z_][\w.:-]*$/.test(v)) return v;
      if (element === 'image' && RASTER_DATA.test(v)) return v.replace(/\s+/g, '');
      return null;
    }
    if (lower === 'style') return cleanCss(value);
    // Presentation attributes may point to a gradient or filter in the logo only.
    const urls = value.match(/url\s*\([^)]*\)?/gi) || [];
    if (urls.some((u) => !/^url\(\s*['"]?#[\w.:-]+['"]?\s*\)$/i.test(u))) return null;
    if (/(java|vb)script\s*:/i.test(value)) return null;
    return value;
  }

  /* ------------------------------------------------------------
   * A small XML reader: just enough to rebuild the allowed parts. Entities are
   * never expanded (the DOCTYPE, where they'd be declared, is dropped), so no
   * "billion laughs" and no reading of local files.
   * ------------------------------------------------------------ */
  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function decodeEntities(text) {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
      }
      return Object.prototype.hasOwnProperty.call(ENTITIES, e.toLowerCase()) ? ENTITIES[e.toLowerCase()] : '';
    });
  }
  const escapeText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escapeAttr = (s) => escapeText(s).replace(/"/g, '&quot;');

  // Throws a plain Error with a message for the user when the file can't be used.
  function parse(text) {
    const root = { name: '#root', attrs: [], children: [] };
    const stack = [root];
    let i = 0;
    let elements = 0;
    const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/y;
    const attrRe = /([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;
    while (i < text.length) {
      const lt = text.indexOf('<', i);
      const top = stack[stack.length - 1];
      if (lt === -1) { top.children.push({ text: text.slice(i) }); break; }
      if (lt > i) top.children.push({ text: text.slice(i, lt) });
      i = lt;
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i + 4);
        i = end === -1 ? text.length : end + 3;
        continue;
      }
      if (text.startsWith('<![CDATA[', i)) {
        const end = text.indexOf(']]>', i + 9);
        top.children.push({ text: escapeText(text.slice(i + 9, end === -1 ? text.length : end)), raw: true });
        i = end === -1 ? text.length : end + 3;
        continue;
      }
      if (text.startsWith('<?', i)) {
        const end = text.indexOf('?>', i + 2);
        i = end === -1 ? text.length : end + 2;
        continue;
      }
      if (text.startsWith('<!', i)) {
        // DOCTYPE, with any internal subset [ … ] and its entity declarations.
        let j = i + 2;
        let depth = 0;
        while (j < text.length) {
          const ch = text[j];
          if (ch === '[') depth++;
          else if (ch === ']') depth--;
          else if (ch === '>' && depth <= 0) break;
          j++;
        }
        i = j + 1;
        continue;
      }
      tagRe.lastIndex = i;
      const m = tagRe.exec(text);
      if (!m) { top.children.push({ text: '<' }); i++; continue; }
      i = tagRe.lastIndex;
      const [, closing, name, rawAttrs, selfClosing] = m;
      if (closing) {
        // Close the nearest matching element; stray closing tags are ignored.
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k].name === name) { stack.length = k; break; }
        }
        continue;
      }
      if (++elements > MAX_ELEMENTS) throw new Error('That SVG is too complex to use as a logo.');
      const attrs = [];
      for (const a of rawAttrs.matchAll(attrRe)) {
        let v = a[2] === undefined ? '' : a[2];
        if (v[0] === '"' || v[0] === "'") v = v.slice(1, -1);
        attrs.push([a[1], decodeEntities(v)]);
      }
      const node = { name, attrs, children: [] };
      top.children.push(node);
      if (!selfClosing) {
        if (stack.length > MAX_DEPTH) throw new Error('That SVG is too complex to use as a logo.');
        stack.push(node);
      }
    }
    return root;
  }

  // The element's local name, or null for a namespace other than SVG's.
  function localName(name) {
    const colon = name.indexOf(':');
    if (colon === -1) return name;
    return name.slice(0, colon) === 'svg' ? name.slice(colon + 1) : null;
  }

  function serialize(node, inStyle = false) {
    let out = '';
    for (const child of node.children) {
      if (child.text !== undefined) {
        if (inStyle) out += escapeText(cleanCss(child.raw ? child.text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : decodeEntities(child.text)));
        else out += child.raw ? child.text : escapeText(decodeEntities(child.text));
        continue;
      }
      const name = localName(child.name);
      if (name && UNWRAP.has(name)) { out += serialize(child, inStyle); continue; }
      if (!name || !ELEMENTS.has(name)) continue;
      // An <image> is kept only with an embedded raster picture.
      let attrs = child.attrs.map(([k, v]) => [k, cleanAttribute(name, k, v)]).filter(([, v]) => v !== null);
      if (name === 'image' && !attrs.some(([k]) => k === 'href' || k === 'xlink:href')) continue;
      attrs = attrs.map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
      out += `<${name}${attrs}>${serialize(child, name === 'style')}</${name}>`;
    }
    return out;
  }

  const numberOf = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  // A cleaned copy of an SVG logo, as text, with its size: { svg, width, height }.
  // It always has a width and height (taken from the viewBox when missing), so
  // every browser can draw it as an image. Throws an Error with a message for
  // the user when it can't be used.
  function clean(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('That SVG file is empty.');
    if (text.length > MAX_SVG_CHARS) throw new Error('That SVG is too large to use as a logo.');
    const tree = parse(text.replace(/^﻿/, ''));
    const root = tree.children.find((c) => c.name !== undefined && localName(c.name) === 'svg');
    if (!root) throw new Error('That file isn’t an SVG image.');
    const get = (k) => (root.attrs.find(([n]) => n === k) || [])[1];
    const box = (get('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const hasBox = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0;
    // Percentages and other relative sizes don't give the image a size.
    const abs = (v) => (v && /^\s*[\d.]+\s*(px)?\s*$/.test(v) ? numberOf(v) : null);
    let width = abs(get('width'));
    let height = abs(get('height'));
    if (!width || !height) {
      if (hasBox) {
        width = width || (height ? (height * box[2]) / box[3] : box[2]);
        height = height || (width * box[3]) / box[2];
      } else {
        width = width || 100;
        height = height || 100;
      }
    }
    const rootCopy = { ...root, attrs: root.attrs.filter(([k]) => k !== 'width' && k !== 'height') };
    const body = serialize({ children: [rootCopy] });
    const svg = body.replace(/^<svg/, `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${+width.toFixed(3)}" height="${+height.toFixed(3)}"`);
    return { svg, width, height };
  }

  // The text as a data: URL. btoa needs Latin-1, so encode UTF-8 bytes first.
  function svgDataUrl(svg) {
    const bytes = new TextEncoder().encode(svg);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return 'data:image/svg+xml;base64,' + btoa(s);
  }

  return { MAX_FILE_BYTES, sniff, clean, cleanCss, svgDataUrl };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Logo;
