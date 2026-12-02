// Drawing styled codes in Node and comparing the PNG with the SVG.
// The PNG is drawn on a real canvas (@napi-rs/canvas, with Path2D), the SVG is
// rendered by resvg, and both are read with jsQR and ZXing.
'use strict';

const { createCanvas } = require('@napi-rs/canvas');
const { Render } = require('./app.js');
const { svgToPixels, decodeBoth } = require('./pixels.js');

// The PNG as the page draws it: the canvas, at `size` pixels.
function pngPixels(qr, size, style) {
  const canvas = createCanvas(1, 1);
  const box = Render.drawToCanvas(canvas, qr, size, style);
  const img = canvas.getContext('2d').getImageData(0, 0, size, size);
  return { data: img.data, width: size, height: size, box, canvas };
}

const svgPixels = (qr, size, style) => svgToPixels(Render.buildSvg(qr, size, style), size);

// Transparent pixels over a white surface, as a scanner would see a transparent
// code printed or shown on white.
function onWhite({ data, width, height }) {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    out[i] = data[i] * a + 255 * (1 - a);
    out[i + 1] = data[i + 1] * a + 255 * (1 - a);
    out[i + 2] = data[i + 2] * a + 255 * (1 - a);
    out[i + 3] = 255;
  }
  return { data: out, width, height };
}

const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

const isDefaultLook = (style) => Object.keys(Render.styleDiff(style)).length === 0;

// Where the modules are in an output. The PNG and every styled SVG use
// Render.layout; the default style's SVG keeps its plain viewBox (the code
// plus its quiet zone, scaled to the size), as it always had.
function moduleBox(n, size, style, { svg = false } = {}) {
  const s = Render.normalizeStyle(style);
  const box = Render.layout(n, size, s.quiet);
  if (svg && (isDefaultLook(s) || !box.even)) {
    const module = size / (n + s.quiet * 2);
    return { module, offset: s.quiet * module };
  }
  return box;
}

// Modules whose center pixel is on the wrong side of mid-gray: dark modules
// must look dark and light ones light. `skip(r, c)` leaves modules out (a logo).
function wrongModules(pixels, qr, size, style, { svg = false, skip = () => false } = {}) {
  const n = qr.getModuleCount();
  const box = moduleBox(n, size, style, { svg });
  const img = onWhite(pixels);
  const wrong = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (skip(r, c)) continue;
      const x = Math.floor(box.offset + (c + 0.5) * box.module);
      const y = Math.floor(box.offset + (r + 0.5) * box.module);
      const looksDark = lum(img.data, (y * size + x) * 4) < 128;
      if (looksDark !== qr.isDark(r, c)) wrong.push([r, c]);
    }
  }
  return wrong;
}

// Share of pixels that differ clearly (more than a quarter of the range in
// brightness) between two images of the same size, both seen over white.
function differingShare(a, b) {
  const A = onWhite(a);
  const B = onWhite(b);
  let differ = 0;
  for (let i = 0; i < A.data.length; i += 4) if (Math.abs(lum(A.data, i) - lum(B.data, i)) > 64) differ++;
  return differ / (A.data.length / 4);
}

// Read both outputs with both readers (over white, for transparent codes).
async function decodeOutputs(qr, size, style) {
  const png = await decodeBoth(onWhite(pngPixels(qr, size, style)));
  const svg = await decodeBoth(onWhite(svgPixels(qr, size, style)));
  return { png, svg };
}

// Which of the four reads failed, e.g. ['svg jsQR'].
const failedReads = ({ png, svg }, payload) => [['png jsQR', png.jsqr], ['png ZXing', png.zxing], ['svg jsQR', svg.jsqr], ['svg ZXing', svg.zxing]]
  .filter(([, text]) => text !== payload).map(([name]) => name);

module.exports = { isDefaultLook, moduleBox, pngPixels, svgPixels, onWhite, wrongModules, differingShare, decodeOutputs, failedReads };
