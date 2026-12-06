/* ============================================================
   Quick QR — render.js
   Uses the bundled qrcode-generator library (global `qrcode`) only to compute
   the QR module grid. All drawing (canvas + SVG) is done here so colors,
   size and quiet zone are fully under our control.
   The matrix, layout, capacity and SVG parts don't touch document or window;
   drawToCanvas only touches the canvas it is given.
   Exposes: Render
   ============================================================ */
var Render = (() => {
  'use strict';

  const QUIET_ZONE = 4;            // blank modules around the code (QR spec minimum)
  const MIN_SCAN_MODULE = 3;       // modules smaller than this many pixels may not scan
  const SIZE_STEP = 32;            // the size slider's step
  const MIN_SIZE = 128;            // the size slider's minimum
  const MAX_SIZE = 1024;           // the size slider's maximum

  // Most bytes each error correction level holds (version 40, byte mode).
  const CAPACITY = { L: 2953, M: 2331, Q: 1663, H: 1273 };

  // True when the QR library loaded. Also switches it to UTF-8 encoding.
  function setupLibrary() {
    if (typeof qrcode !== 'function') return false;
    // Encode text as UTF-8 so accents, emoji and non-Latin scripts scan correctly.
    qrcode.stringToBytes = (s) => Array.from(new TextEncoder().encode(s));
    return true;
  }

  // Build the module matrix. typeNumber 0 = smallest version that fits.
  // Throws if the data is too long for any QR version.
  function createQr(payload, ecl) {
    const qr = qrcode(0, ecl);
    qr.addData(payload, 'Byte');
    qr.make();
    return qr;
  }

  const utf8Length = (s) => new TextEncoder().encode(s).length;
  const versionOf = (count) => (count - 17) / 4;

  // How full the code is at this error correction level, as a whole percent.
  // Never shows 100% unless it is completely full, or 0% when there is data.
  function capacity(payload, ecl) {
    const bytes = utf8Length(payload);
    const max = CAPACITY[ecl];
    let percent = Math.round((bytes / max) * 100);
    if (percent >= 100 && bytes < max) percent = 99;
    if (percent === 0 && bytes > 0) percent = 1;
    return { bytes, max, percent };
  }

  // Message for data that doesn't fit. At level L shortening is the only fix,
  // so say roughly how many characters are over.
  function tooMuchDataMessage(payload, ecl) {
    if (ecl !== 'L') {
      return 'That’s too much data for one QR code. Shorten it, or choose a lower error-correction level.';
    }
    const bytes = utf8Length(payload);
    const chars = Array.from(payload).length || 1;
    const over = Math.max(1, Math.ceil((bytes - CAPACITY.L) / (bytes / chars)));
    return `That’s too much data for one QR code. Shorten it by about ${over} character${over === 1 ? '' : 's'}.`;
  }

  /* ------------------------------------------------------------
   * Style: everything about how a code looks, in one object. The canvas and
   * the SVG are both drawn from it, so the PNG and the SVG always match.
   * Styles come from the page and from saved history (untrusted), so
   * normalizeStyle() keeps only known values and fills in the defaults.
   * ------------------------------------------------------------ */
  const MODULE_SHAPES = ['square', 'rounded', 'dots', 'connected'];
  const EYE_FRAMES = ['square', 'rounded', 'circle'];
  const EYE_BALLS = ['square', 'rounded', 'circle', 'dot'];
  // Centers that scan reliably inside each frame (measured by the scan matrix):
  // scanners find the corners by a 1:1:3:1:1 run of dark and light across,
  // down and diagonally, and only these pairs keep it in every direction. The
  // page only offers these, and any other pair (from older saved history) is
  // changed to the nearest one that scans.
  const EYE_MATCHES = { square: ['square', 'rounded'], rounded: ['rounded', 'circle'], circle: ['circle', 'dot'] };
  const NEAREST_BALL = {
    square: { circle: 'rounded', dot: 'rounded' },
    rounded: { square: 'rounded', dot: 'circle' },
    circle: { square: 'circle', rounded: 'circle' },
  };
  const eyeBallsFor = (frame) => EYE_MATCHES[EYE_FRAMES.includes(frame) ? frame : 'square'].slice();
  const DEFAULT_STYLE = Object.freeze({
    fg: '#000000',
    bg: '#ffffff',
    quiet: QUIET_ZONE,           // blank modules around the code
    modules: 'square',           // one of MODULE_SHAPES
    eyeFrame: 'square',          // the corner squares' outer ring: one of EYE_FRAMES
    eyeBall: 'square',           // and their center: one of EYE_BALLS
    eyeColor: null,              // a color for the corner squares, or null for the foreground
    gradient: null,              // { type: 'linear', to, angle } or { type: 'radial', to }, from fg to `to`
    transparent: false,          // no background: a PNG with transparency, an SVG with no background shape
    logo: null,                  // see normalizeLogo; never saved in history
  });
  const MAX_QUIET = 8;

  const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

  function normalizeStyle(input) {
    const s = input && typeof input === 'object' ? input : {};
    const quiet = Number(s.quiet);
    return {
      fg: isHex(s.fg) ? s.fg.toLowerCase() : DEFAULT_STYLE.fg,
      bg: isHex(s.bg) ? s.bg.toLowerCase() : DEFAULT_STYLE.bg,
      quiet: Number.isInteger(quiet) && quiet >= 0 && quiet <= MAX_QUIET ? quiet : DEFAULT_STYLE.quiet,
      modules: MODULE_SHAPES.includes(s.modules) ? s.modules : DEFAULT_STYLE.modules,
      eyeFrame: EYE_FRAMES.includes(s.eyeFrame) ? s.eyeFrame : DEFAULT_STYLE.eyeFrame,
      eyeBall: supportedBall(s.eyeFrame, s.eyeBall),
      eyeColor: isHex(s.eyeColor) ? s.eyeColor.toLowerCase() : null,
      gradient: normalizeGradient(s.gradient),
      transparent: s.transparent === true,
      logo: normalizeLogo(s.logo),
    };
  }

  /* ------------------------------------------------------------
   * Logo in the middle. The logo covers modules, and the code's error
   * correction has to make up for them, so its size is capped for each level
   * (measured by the scan matrix in tests/slow, with a margin to spare).
   *   href:   a data: URL (PNG, or a cleaned SVG: see Logo.clean)
   *   image:  the same picture, loaded, for the canvas (the page provides it)
   *   width, height: its own size, for its shape
   *   size:   the logo's width as a share of the code's width
   *   pad:    'none', or a 'square', 'rounded' or 'circle' pad in the background color
   * ------------------------------------------------------------ */
  const LOGO_PADS = ['none', 'square', 'rounded', 'circle'];
  const MIN_LOGO = 0.1;
  const DEFAULT_LOGO = 0.2;
  // Every pad, module shape and code length scanned with both readers up to:
  // H 25%, Q 25%, M 15%, and at L not even 10% (it recovers only about 7%).
  // So L can't have a logo, and the others stop a little below what passed.
  const LOGO_LIMITS = { L: 0, M: 0.125, Q: 0.2, H: 0.25 };
  const MAX_LOGO = LOGO_LIMITS.H;
  const maxLogoSize = (ecl) => (Object.prototype.hasOwnProperty.call(LOGO_LIMITS, ecl) ? LOGO_LIMITS[ecl] : 0);

  function normalizeLogo(logo) {
    if (!logo || typeof logo !== 'object') return null;
    if (typeof logo.href !== 'string' || !/^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(logo.href)) return null;
    const width = Number(logo.width);
    const height = Number(logo.height);
    if (!(width > 0 && height > 0)) return null;
    const size = Number(logo.size);
    return {
      href: logo.href,
      image: logo.image || null,
      width,
      height,
      size: Number.isFinite(size) ? Math.min(MAX_LOGO, Math.max(MIN_LOGO, size)) : DEFAULT_LOGO,
      pad: LOGO_PADS.includes(logo.pad) ? logo.pad : 'square',
    };
  }

  // Where the logo and its pad go, in module units within the code (0 to count).
  // The pad is an odd number of modules wide, so it lines up with the modules
  // around the code's center; it leaves at least half a module around the logo,
  // and a circle pad is wide enough for the logo's corners.
  function logoPlacement(logo, count) {
    const side = logo.size * count;
    const wide = logo.width >= logo.height;
    const w = wide ? side : (side * logo.width) / logo.height;
    const h = wide ? (side * logo.height) / logo.width : side;
    const c = count / 2;
    const box = { x: c - w / 2, y: c - h / 2, w, h };
    if (logo.pad === 'none') return { box, pad: null };
    const needed = logo.pad === 'circle' ? Math.hypot(w, h) + 0.5 : Math.max(w, h) + 1;
    let padSide = Math.ceil(needed);
    if (padSide % 2 !== count % 2) padSide++;
    return { box, pad: { shape: logo.pad, x: c - padSide / 2, y: c - padSide / 2, side: padSide } };
  }

  // Measured by the scan matrix (tests/slow): on small codes, dots with a
  // rounded corner frame or center plus a logo can stop some scanners finding
  // the code, at any logo size, so it gets a warning. Version 4 and under (the
  // matrix's small code is version 2 or 3; one more version for margin).
  const LOGO_DOTS_MAX_VERSION = 4;
  function logoWarning(styleInput, count) {
    const s = normalizeStyle(styleInput);
    if (!s.logo || s.modules !== 'dots' || versionOf(count) > LOGO_DOTS_MAX_VERSION) return '';
    if (s.eyeFrame !== 'rounded' && s.eyeBall !== 'rounded') return '';
    return 'On a code this small, dots with rounded corners and a logo are hard for some scanners to read. Use square or circle corners, or another module shape.';
  }

  // Is a point inside the pad? (Points in module units within the code.)
  function inPad(pad, px, py) {
    const half = pad.side / 2;
    const cx = pad.x + half;
    const cy = pad.y + half;
    const dx = Math.abs(px - cx);
    const dy = Math.abs(py - cy);
    if (dx > half || dy > half) return false;
    if (pad.shape === 'circle') return Math.hypot(dx, dy) <= half;
    if (pad.shape === 'rounded') {
      const r = pad.side * PAD_ROUNDING;
      const ex = dx - (half - r);
      const ey = dy - (half - r);
      return ex <= 0 || ey <= 0 || Math.hypot(ex, ey) <= r;
    }
    return true;
  }
  const PAD_ROUNDING = 0.25;

  // The center for a frame: the one asked for if it scans with that frame,
  // otherwise the nearest one that does.
  function supportedBall(frame, ball) {
    const f = EYE_FRAMES.includes(frame) ? frame : DEFAULT_STYLE.eyeFrame;
    const b = EYE_BALLS.includes(ball) ? ball : DEFAULT_STYLE.eyeBall;
    return EYE_MATCHES[f].includes(b) ? b : NEAREST_BALL[f][b];
  }

  // A gradient from the foreground color to `to`. Linear ones have an angle in
  // degrees: 0 runs left to right, 90 top to bottom.
  function normalizeGradient(g) {
    if (!g || typeof g !== 'object' || !isHex(g.to)) return null;
    const to = g.to.toLowerCase();
    if (g.type === 'radial') return { type: 'radial', to };
    if (g.type !== 'linear') return null;
    const angle = Number(g.angle);
    return { type: 'linear', to, angle: Number.isInteger(angle) ? ((angle % 360) + 360) % 360 : 0 };
  }


  // The settings history saves: only those that differ from the default, and
  // never the colors (entries keep fg and bg separately, as they always have).
  function styleDiff(style) {
    const n = normalizeStyle(style);
    const diff = {};
    for (const key of Object.keys(DEFAULT_STYLE)) {
      if (key === 'fg' || key === 'bg' || key === 'logo') continue;
      if (JSON.stringify(n[key]) !== JSON.stringify(DEFAULT_STYLE[key])) diff[key] = n[key];
    }
    return diff;
  }

  // drawToCanvas and buildSvg take a style object, or (older callers) a
  // foreground and background color.
  const styleFrom = (style, bg) => normalizeStyle(typeof style === 'string' ? { fg: style, bg } : style);

  // Where modules go on a square image of `size` pixels.
  // Every module is a whole number of pixels, so all modules are the same width.
  // The leftover pixels go into the quiet zone, split evenly between the sides.
  // If even 1 px modules don't fit, modules are scaled with rounded edges instead
  // (even: false); such a code is far too dense to scan and the app warns about it.
  function layout(count, size, quiet = QUIET_ZONE) {
    const module = Math.floor(size / (count + quiet * 2));
    if (module >= 1) {
      return { module, offset: Math.floor((size - count * module) / 2), even: true };
    }
    if (count <= size) {
      // Shrink the quiet zone rather than lose the even grid.
      return { module: 1, offset: Math.floor((size - count) / 2), even: true };
    }
    return { module: size / count, offset: 0, even: false };
  }

  // Smallest slider size that gives every module at least `min` pixels
  // with the full quiet zone, or null if no allowed size does.
  function sizeForModule(count, min = MIN_SCAN_MODULE, quiet = QUIET_ZONE) {
    const size = Math.max(MIN_SIZE, Math.ceil((min * (count + quiet * 2)) / SIZE_STEP) * SIZE_STEP);
    return size <= MAX_SIZE ? size : null;
  }

  /* ------------------------------------------------------------
   * Function patterns: the parts scanners use to find and line up the code.
   * Only data modules take the chosen shape. The three corner squares (finder
   * patterns), the alignment patterns and the timing lines keep their normal
   * square modules, so styled codes still scan.
   * ------------------------------------------------------------ */
  const FINDER = 1;
  const ALIGNMENT = 2;
  const TIMING = 3;

  // Centers of the alignment patterns along each axis (QR spec, annex E).
  function alignmentCenters(count) {
    const version = versionOf(count);
    if (version < 2) return [];
    const n = Math.floor(version / 7) + 2;
    const step = version === 32 ? 26 : Math.ceil((count - 13) / (2 * n - 2)) * 2;
    const centers = [6];
    for (let i = 1; i < n; i++) centers.push(count - 7 - (n - 1 - i) * step);
    return centers;
  }

  // One byte per module: 0 for data, or FINDER, ALIGNMENT or TIMING.
  function functionPatterns(count) {
    const mask = new Uint8Array(count * count);
    const mark = (r, c, kind) => { if (r >= 0 && c >= 0 && r < count && c < count) mask[r * count + c] = kind; };
    for (const [r0, c0] of [[0, 0], [0, count - 7], [count - 7, 0]]) {
      for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) mark(r0 + r, c0 + c, FINDER);
    }
    for (let i = 8; i < count - 8; i++) {
      mark(6, i, TIMING);
      mark(i, 6, TIMING);
    }
    const centers = alignmentCenters(count);
    const last = centers[centers.length - 1];
    for (const r of centers) {
      for (const c of centers) {
        // The three that would sit on a corner square aren't there.
        if ((r === 6 && (c === 6 || c === last)) || (r === last && c === 6)) continue;
        for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) mark(r + dr, c + dc, ALIGNMENT);
      }
    }
    return mask;
  }

  /* ------------------------------------------------------------
   * Module shapes, as SVG path data in module units. A shape is its start
   * point plus a relative path that ends back at the start ([x, y, body]), so
   * shapes chain with short relative moves and the SVG stays compact. Every
   * shape is drawn clockwise, so touching shapes join (nonzero fill) and
   * nothing cuts holes.
   * ------------------------------------------------------------ */
  // Short numbers: at most 3 decimals and no leading zero (".25", "-.5").
  const num = (n) => String(Math.round(n * 1000) / 1000 + 0).replace(/^(-?)0\./, '$1.');

  // Numbers joined as compactly as SVG path syntax allows: no space before a
  // minus sign, or before ".5" when the previous number already has a dot.
  function nums(...values) {
    let out = '';
    for (const v of values) {
      const t = typeof v === 'string' ? v : num(v);
      const glue = out && !(t[0] === '-' || (t[0] === '.' && /\.\d*$/.test(out)));
      out += (glue ? ' ' : '') + t;
    }
    return out;
  }

  // Arc pieces keep a space before their flags: some parsers can't split "011".
  // sweep 1 turns clockwise on screen, 0 counterclockwise.
  const arc = (r, large, dx, dy, sweep = 1) => `a${nums(r, r)} 0 ${large} ${sweep}${dx < 0 ? '' : ' '}${nums(dx, dy)}`;

  // A 1×1 square with a radius on each corner (top-left, top-right,
  // bottom-right, bottom-left), starting at its top edge. A radius of .5 on
  // both corners of a side makes a round end.
  const cellBodies = new Map();
  // `quad` draws the corners as quadratic curves: shorter to write, and for
  // small radii they look the same as circular arcs.
  function cellShape(x, y, corners, quad = false) {
    const [tl, tr, br, bl] = corners;
    const key = corners.join() + quad;
    if (!cellBodies.has(key)) {
      const line = (cmd, v) => (Math.abs(v) > 1e-9 ? cmd + num(v) : '');
      // A corner of radius r turning by (dx, dy); the control point is the square's corner.
      const corner = (r, dx, dy, horizontalFirst) => {
        if (!r) return '';
        if (!quad) return arc(r, 0, dx, dy);
        return 'q' + (horizontalFirst ? nums(dx, 0, dx, dy) : nums(0, dy, dx, dy));
      };
      cellBodies.set(key,
        line('h', 1 - tl - tr) + corner(tr, tr, tr, true) +
        line('v', 1 - tr - br) + corner(br, -br, br, false) +
        line('h', -(1 - br - bl)) + corner(bl, -bl, -bl, true) +
        // The last side needs no line when its corner is square: z closes it.
        (tl ? line('v', -(1 - bl - tl)) + corner(tl, tl, -tl, false) : '') + 'z');
    }
    return [x + tl, y, cellBodies.get(key)];
  }

  const SQUARE = [0, 0, 0, 0];
  const ROUNDED_RADIUS = 0.3;
  const DOT_RADIUS = 0.42;
  const CONNECTED_RADIUS = 0.5;  // round ends where a shape stops
  const FILLET_RADIUS = 0.25;    // smooth inside corners where shapes meet

  const DOT_BODY = arc(DOT_RADIUS, 1, 2 * DOT_RADIUS, 0) + arc(DOT_RADIUS, 1, -2 * DOT_RADIUS, 0) + 'z';
  const dotShape = (x, y) => [x + 0.5 - DOT_RADIUS, y + 0.5, DOT_BODY];

  // Fills the inside corner of a light module whose two neighbors on that
  // corner, and the one diagonally between them, are dark, so the dark
  // shapes around it join with a smooth curve. Starts at the corner.
  const k = FILLET_RADIUS;
  const fillet = (cmd, v, dx, dy) => `${cmd}${num(v)}a${nums(k, k)} 0 0 0${dx < 0 ? '' : ' '}${nums(dx, dy)}z`;
  const CORNERS = [  // [corner offset, its two neighbors, the diagonal between them, body]
    [[0, 0], [-1, 0], [0, -1], [-1, -1], fillet('h', k, -k, k)],
    [[1, 0], [-1, 0], [0, 1], [-1, 1], fillet('v', k, -k, -k)],
    [[1, 1], [1, 0], [0, 1], [1, 1], fillet('h', -k, k, -k)],
    [[0, 1], [1, 0], [0, -1], [1, -1], fillet('v', -k, k, k)],
  ];

  /* ------------------------------------------------------------
   * Corner eyes: the three finder patterns, drawn as an outer frame (7×7 with
   * a 5×5 hole) and a 3×3 center. The hole is drawn counterclockwise, so it
   * cuts through the frame. A shape here may end away from its start, so it
   * carries its end point: [x, y, body, endX, endY].
   * ------------------------------------------------------------ */
  // A w×w square with corner radius r, starting r along its top edge.
  function roundSquare(w, r, clockwise) {
    const side = (cmd, v) => (Math.abs(v) > 1e-9 ? cmd + num(v) : '');
    const s = w - 2 * r;
    const turn = (dx, dy) => (r ? arc(r, 0, dx, dy, clockwise ? 1 : 0) : '');
    return clockwise
      ? side('h', s) + turn(r, r) + side('v', s) + turn(-r, r) + side('h', -s) + turn(-r, -r) + side('v', -s) + turn(r, -r) + 'z'
      : turn(-r, r) + side('v', s) + turn(r, r) + side('h', s) + turn(r, -r) + side('v', -s) + turn(-r, -r) + 'z';
  }
  // A circle of radius R, starting at its leftmost point.
  const circle = (R, clockwise) => arc(R, 1, 2 * R, 0, clockwise ? 1 : 0) + arc(R, 1, -2 * R, 0, clockwise ? 1 : 0) + 'z';

  // [outline at (0, 0) of a w×w box, start point within that box]
  function outline(kind, w, clockwise) {
    if (kind === 'circle') return [circle(w / 2, clockwise), [0, w / 2]];
    // Rounded corners are concentric: the hole's radius is 1 less, the center's 2 less.
    const r = kind === 'rounded' ? EYE_RADIUS - (7 - w) / 2 : 0;
    return [roundSquare(w, r, clockwise), [r, 0]];
  }
  const EYE_RADIUS = 2.5;        // outer corner radius of a rounded eye frame (it is 7 wide)
  const DOT_BALL = 1.35;         // radius of the "dot" center (a circle center is 1.5)

  function eyeShapes(fx, fy, frame, ball) {
    const [outer, [ox, oy]] = outline(frame, 7, true);
    const [inner, [ix, iy]] = outline(frame, 5, false);
    // From the outer start to the hole's start (the hole sits 1 module in).
    const hx = 1 + ix - ox;
    const hy = 1 + iy - oy;
    const ring = [fx + ox, fy + oy, `${outer}m${nums(hx, hy)}${inner}`, hx, hy];
    const center = ball === 'dot'
      ? [fx + 3.5 - DOT_BALL, fy + 3.5, circle(DOT_BALL, true)]
      : (() => { const [body, [bx, by]] = outline(ball, 3, true); return [fx + 2 + bx, fy + 2 + by, body]; })();
    return [ring, center];
  }

  // Preset styles, applied in one click. All are monochrome-friendly, use a
  // frame and center that match, and scan (tests/unit/presets.test.js and the
  // scan matrix). Each one sets every look setting, so applying one is the
  // same however the code looked before; a logo stays as it is.
  const PRESETS = Object.freeze([
    { id: 'classic', name: 'Classic', style: { fg: '#000000', bg: '#ffffff' } },
    { id: 'soft', name: 'Soft', style: { fg: '#2b2b2b', bg: '#ffffff', modules: 'rounded', eyeFrame: 'rounded', eyeBall: 'rounded' } },
    { id: 'dots', name: 'Dots', style: { fg: '#1f1f1f', bg: '#ffffff', modules: 'dots', eyeFrame: 'circle', eyeBall: 'dot' } },
    { id: 'bold-eyes', name: 'Bold eyes', style: { fg: '#4a4a4a', bg: '#ffffff', modules: 'dots', eyeFrame: 'square', eyeBall: 'square', eyeColor: '#000000' } },
    { id: 'gradient', name: 'Gradient', style: { fg: '#000000', bg: '#ffffff', modules: 'connected', eyeFrame: 'rounded', eyeBall: 'circle', gradient: { type: 'linear', to: '#5c5c5c', angle: 45 } } },
  ].map((p) => Object.freeze({ ...p, style: Object.freeze(normalizeStyle(p.style)) })));

  // The preset a style matches (everything but the logo), or null.
  function presetOf(styleInput) {
    const { logo, ...s } = normalizeStyle(styleInput);
    const key = JSON.stringify(s);
    return PRESETS.find((p) => { const { logo: _l, ...ps } = p.style; return JSON.stringify(ps) === key; }) || null;
  }


  /* ------------------------------------------------------------
   * The drawing plan: what to draw, in module units, with the quiet zone
   * included (the code starts at `quiet`). Both outputs follow it:
   * drawToCanvas paints it and buildSvg writes it out.
   *   background: a color, or null for none
   *   layers: [{ fill, cells, shapes }], painted in order
   *     fill:   { color }
   *     cells:  [x, y] of whole 1×1 squares
   *     shapes: [x, y, body] of shaped modules, or [x, y, body, endX, endY]
   *             for shapes that end away from their start (see above)
   * The corner eyes get a layer of their own when they have their own color.
   * ------------------------------------------------------------ */
  function plan(qr, styleInput) {
    const style = normalizeStyle(styleInput);
    const count = qr.getModuleCount();
    const q = style.quiet;
    const mask = functionPatterns(count);
    const isData = (r, c) => mask[r * count + c] === 0;
    const dark = (r, c) => r >= 0 && c >= 0 && r < count && c < count && qr.isDark(r, c);
    // Connected shapes only join data modules, so function patterns keep their exact outline.
    const darkData = (r, c) => dark(r, c) && isData(r, c);
    const cells = [];
    const shapes = [];
    const logo = style.logo ? logoPlacement(style.logo, count) : null;
    // Modules whose center is under the logo's pad are left out (the pad covers them).
    const covered = (r, c) => !!(logo && logo.pad) && inPad(logo.pad, c + 0.5, r + 0.5);
    // Eyes in a shape, or a color, of their own are drawn separately below.
    const squareEyes = style.eyeFrame === 'square' && style.eyeBall === 'square';
    const ownEyes = !squareEyes || style.eyeColor;
    const eyeCells = [];
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        const x = c + q;
        const y = r + q;
        if (ownEyes && mask[r * count + c] === FINDER) {
          if (dark(r, c)) eyeCells.push([x, y]);
          continue;
        }
        if (covered(r, c)) continue;
        if (!dark(r, c)) {
          if (style.modules === 'connected' && isData(r, c)) {
            for (const [[ox, oy], [ar, ac], [br, bc], [dr, dc], body] of CORNERS) {
              if (darkData(r + ar, c + ac) && darkData(r + br, c + bc) && darkData(r + dr, c + dc)) {
                shapes.push([x + ox, y + oy, body]);
              }
            }
          }
          continue;
        }
        if (style.modules === 'square' || !isData(r, c)) {
          cells.push([x, y]);
        } else if (style.modules === 'rounded') {
          const rr = ROUNDED_RADIUS;
          shapes.push(cellShape(x, y, [rr, rr, rr, rr], true));
        } else if (style.modules === 'dots') {
          shapes.push(dotShape(x, y));
        } else {
          // Round a corner only where neither neighbor on that corner is dark.
          const up = darkData(r - 1, c);
          const down = darkData(r + 1, c);
          const left = darkData(r, c - 1);
          const right = darkData(r, c + 1);
          const rr = CONNECTED_RADIUS;
          shapes.push(cellShape(x, y, [!up && !left ? rr : 0, !up && !right ? rr : 0, !down && !right ? rr : 0, !down && !left ? rr : 0]));
        }
      }
    }
    // A gradient spans the code itself (not its margin), the same in both outputs.
    const fill = style.gradient ? { color: style.fg, gradient: gradientGeometry(style, q, count) } : { color: style.fg };
    const layers = [{ fill, cells, shapes }];
    if (ownEyes) {
      // Square eyes stay whole-pixel squares; other shapes are outlines.
      const eyes = squareEyes ? { cells: eyeCells, shapes: [] } : {
        cells: [],
        shapes: [[0, 0], [count - 7, 0], [0, count - 7]].flatMap(([c, r]) => eyeShapes(c + q, r + q, style.eyeFrame, style.eyeBall)),
      };
      if (style.eyeColor) layers.push({ fill: { color: style.eyeColor }, ...eyes });
      else {
        cells.push(...eyes.cells);
        shapes.push(...eyes.shapes);
      }
    }
    return {
      style,
      count,
      quiet: q,
      total: count + q * 2,
      background: style.transparent ? null : style.bg,
      layers,
      logo: logo && {
        ...style.logo,
        x: logo.box.x + q, y: logo.box.y + q, w: logo.box.w, h: logo.box.h,
        // On a transparent code the pad stays clear: the modules under it are already gone.
        pad: logo.pad && !style.transparent ? { ...logo.pad, x: logo.pad.x + q, y: logo.pad.y + q, color: style.bg } : null,
      },
    };
  }

  // The pad's outline as path data, in module units.
  function padPath(pad) {
    if (pad.shape === 'circle') return `M${nums(pad.x, pad.y + pad.side / 2)}${circle(pad.side / 2, true)}`;
    const r = pad.shape === 'rounded' ? pad.side * PAD_ROUNDING : 0;
    return `M${nums(pad.x + r, pad.y)}${roundSquare(pad.side, r, true)}`;
  }

  // Where a gradient starts and ends, in module units.
  function gradientGeometry(style, q, count) {
    const c = q + count / 2;
    const g = { type: style.gradient.type, from: style.fg, to: style.gradient.to };
    if (g.type === 'radial') return { ...g, cx: c, cy: c, r: (count / 2) * Math.SQRT2 };
    // Long enough that the far corners get the end colors exactly.
    const rad = (style.gradient.angle * Math.PI) / 180;
    const dx = Math.cos(rad);
    const dy = Math.sin(rad);
    const half = (count / 2) * (Math.abs(dx) + Math.abs(dy));
    return { ...g, x1: c - dx * half, y1: c - dy * half, x2: c + dx * half, y2: c + dy * half };
  }

  const isShaped = (p) => p.layers.some((layer) => layer.shapes.length);

  // A layer as one SVG path. Squares only: absolute squares, exactly as before
  // styles existed. With shapes: everything chained with relative moves.
  function layerPath(layer) {
    if (!layer.shapes.length) return layer.cells.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join('');
    let d = '';
    let px = null;
    let py = null;
    for (const [x, y, body, ex = 0, ey = 0] of layer.cells.map(([cx, cy]) => cellShape(cx, cy, SQUARE)).concat(layer.shapes)) {
      d += (px === null ? `M${nums(x, y)}` : `m${nums(x - px, y - py)}`) + body;
      // After its last "z" the pen is back at the start of that last outline.
      px = x + ex;
      py = y + ey;
    }
    return d;
  }

  // Draw onto a canvas at the exact pixel size, using layout() above.
  // Returns the layout so callers can report the module size.
  function drawToCanvas(canvas, qr, size, styleOrFg, bg) {
    const p = plan(qr, styleFrom(styleOrFg, bg));
    const box = layout(p.count, size, p.quiet);
    canvas.width = size;
    canvas.height = size;
    // willReadFrequently: the scan check reads these pixels back, and a canvas
    // kept in memory (not on the GPU) is faster to read. It also spares the
    // page starting the GPU for its first drawing, which Lighthouse measured
    // as over a second of blocked main thread on a fresh mobile profile.
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (p.background) {
      ctx.fillStyle = p.background;
      ctx.fillRect(0, 0, size, size);
    }
    // Edges are rounded so that, in the uneven fallback, there are no hairline
    // gaps between modules. In the even case they are already whole pixels.
    // The plan counts from the quiet zone's corner; the layout from the code's.
    const edge = (i) => box.offset + Math.round((i - p.quiet) * box.module);
    for (const layer of p.layers) {
      ctx.fillStyle = layer.fill.color;
      if (!layer.shapes.length && !layer.fill.gradient) {
        for (const [x, y] of layer.cells) {
          const x0 = edge(x);
          const y0 = edge(y);
          ctx.fillRect(x0, y0, edge(x + 1) - x0, edge(y + 1) - y0);
        }
        continue;
      }
      // Shaped modules: the same path data as the SVG, scaled to pixels. With
      // whole-pixel modules the square cells in it still land on whole pixels.
      ctx.save();
      ctx.translate(box.offset - p.quiet * box.module, box.offset - p.quiet * box.module);
      ctx.scale(box.module, box.module);
      const g = layer.fill.gradient;
      if (g) {
        // Gradient coordinates are in module units too, like the SVG's.
        const paint = g.type === 'radial'
          ? ctx.createRadialGradient(g.cx, g.cy, 0, g.cx, g.cy, g.r)
          : ctx.createLinearGradient(g.x1, g.y1, g.x2, g.y2);
        paint.addColorStop(0, g.from);
        paint.addColorStop(1, g.to);
        ctx.fillStyle = paint;
      }
      ctx.fill(new Path2D(layerPath(layer)));
      ctx.restore();
    }
    const logo = p.logo;
    if (logo) {
      ctx.save();
      ctx.translate(box.offset - p.quiet * box.module, box.offset - p.quiet * box.module);
      ctx.scale(box.module, box.module);
      if (logo.pad) {
        ctx.fillStyle = logo.pad.color;
        ctx.fill(new Path2D(padPath(logo.pad)));
      }
      // The page loads the picture before drawing; without it only the pad shows.
      if (logo.image) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(logo.image, logo.x, logo.y, logo.w, logo.h);
      }
      ctx.restore();
    }
    return box;
  }

  // The part of the plan an image of `size` pixels shows, in module units.
  // The modules line up with whole pixels at that size, exactly as in the PNG
  // (layout() above), so the two match. Modules on fractional pixels blur, and
  // dense codes at the smallest allowed size then didn't scan. Only codes too
  // dense for 1 px modules get the plain view (the code and its quiet zone).
  function viewOf(p, size) {
    const box = layout(p.count, size, p.quiet);
    if (!box.even) return [0, 0, p.total, p.total];
    const start = p.quiet - box.offset / box.module;
    return [start, start, size / box.module, size / box.module];
  }

  // The drawing as flat-colored vector paths, for formats other than SVG (the
  // PDF). `raster` is true when the code has a gradient or a logo, which those
  // paths can't show; such codes are embedded as an image instead.
  function vectorParts(qr, size, styleInput) {
    const p = plan(qr, normalizeStyle(styleInput));
    const layers = p.layers.map((layer) => ({ color: layer.fill.color, d: layerPath(layer) })).filter((l) => l.d);
    if (p.logo && p.logo.pad) layers.push({ color: p.logo.pad.color, d: padPath(p.logo.pad) });
    return {
      view: viewOf(p, size),
      background: p.background,
      layers,
      raster: !!(p.logo || p.layers.some((layer) => layer.fill.gradient)),
    };
  }

  // Vector version: a <path> per layer in module units, scaled by the viewBox.
  // `options.physical` (for example "5cm") sets the printed size; the pixel
  // `size` still decides how the modules line up.
  function buildSvg(qr, size, styleOrFg, bgOrOptions) {
    const legacy = typeof styleOrFg === 'string';
    const p = plan(qr, styleFrom(styleOrFg, legacy ? bgOrOptions : undefined));
    const options = !legacy && bgOrOptions && typeof bgOrOptions === 'object' ? bgOrOptions : {};
    const shaped = isShaped(p);
    const view = viewOf(p, size);
    // Six decimals, so the modules land within a millionth of a pixel.
    const [vx, vy, vw, vh] = view.map((v) => String(Math.round(v * 1e6) / 1e6 + 0));
    const at = vx === '0' && vy === '0' ? '' : `x="${vx}" y="${vy}" `;
    let body = p.background ? `<rect ${at}width="${vw}" height="${vh}" fill="${p.background}"/>` : '';
    let defs = '';
    p.layers.forEach((layer, i) => {
      const d = layerPath(layer);
      if (!d) return;
      const g = layer.fill.gradient;
      if (!g) {
        body += `<path d="${d}" fill="${layer.fill.color}"/>`;
        return;
      }
      // A real vector gradient, in the same module units as the path.
      const id = `qr-fill-${i}`;
      const stops = `<stop offset="0" stop-color="${g.from}"/><stop offset="1" stop-color="${g.to}"/>`;
      const at = (v) => String(Math.round(v * 1e4) / 1e4 + 0);
      defs += g.type === 'radial'
        ? `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${at(g.cx)}" cy="${at(g.cy)}" r="${at(g.r)}">${stops}</radialGradient>`
        : `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${at(g.x1)}" y1="${at(g.y1)}" x2="${at(g.x2)}" y2="${at(g.y2)}">${stops}</linearGradient>`;
      body += `<path d="${d}" fill="url(#${id})"/>`;
    });
    if (defs) body = `<defs>${defs}</defs>${body}`;
    if (p.logo) {
      const at = (v) => String(Math.round(v * 1e4) / 1e4 + 0);
      if (p.logo.pad) body += `<path d="${padPath(p.logo.pad)}" fill="${p.logo.pad.color}"/>`;
      // The picture itself, as a data: URL (a PNG, or the cleaned SVG).
      body += `<image x="${at(p.logo.x)}" y="${at(p.logo.y)}" width="${at(p.logo.w)}" height="${at(p.logo.h)}" href="${p.logo.href}"/>`;
    }
    // Crisp edges suit squares only; curves need smoothing.
    const crisp = shaped ? '' : ' shape-rendering="crispEdges"';
    const physical = typeof options.physical === 'string' && /^\d+(\.\d+)?(cm|in|mm)$/.test(options.physical) ? options.physical : null;
    return `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<svg xmlns="http://www.w3.org/2000/svg" width="${physical || size}" height="${physical || size}" viewBox="${vx} ${vy} ${vw} ${vh}"${crisp}>` +
      `${body}</svg>\n`;
  }

  return {
    QUIET_ZONE, MAX_QUIET, MIN_SCAN_MODULE, MODULE_SHAPES, EYE_FRAMES, EYE_BALLS, LOGO_PADS, MIN_LOGO, MAX_LOGO, DEFAULT_LOGO, LOGO_LIMITS, FINDER, ALIGNMENT, TIMING, SIZE_STEP, MIN_SIZE, MAX_SIZE, CAPACITY, DEFAULT_STYLE,
    setupLibrary, createQr, utf8Length, versionOf, capacity, tooMuchDataMessage,
    PRESETS, presetOf, normalizeStyle, styleDiff, maxLogoSize, logoWarning, logoPlacement, eyeBallsFor, EYE_MATCHES, alignmentCenters, functionPatterns, plan, layout, sizeForModule, drawToCanvas, buildSvg, vectorParts,
  };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Render;
