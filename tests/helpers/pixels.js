// Pixel helpers: a fake canvas for Render.drawToCanvas, SVG rasterizing,
// and decoding with two independent QR readers (jsQR and ZXing).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const jsQR = require('jsqr');
const { PNG } = require('pngjs');
const { Resvg } = require('@resvg/resvg-js');
const { prepareZXingModule, readBarcodes } = require('zxing-wasm/reader');

// Load ZXing's WASM from node_modules so tests never touch the network.
prepareZXingModule({
  overrides: {
    wasmBinary: fs.readFileSync(path.join(path.dirname(require.resolve('zxing-wasm/reader')), '..', '..', 'reader', 'zxing_reader.wasm')),
  },
  fireImmediately: true,
});

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Implements just what drawToCanvas uses: width/height, fillStyle and fillRect.
// drawToCanvas rounds every rectangle to whole pixels, so filling whole pixels
// here matches what a browser canvas draws.
function fakeCanvas() {
  const canvas = {
    width: 0,
    height: 0,
    data: null,
    rects: [],
    getContext() {
      canvas.data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
      const ctx = {
        fillStyle: '#000000',
        fillRect(x, y, w, h) {
          canvas.rects.push([x, y, w, h, ctx.fillStyle]);
          const [r, g, b] = hexToRgb(ctx.fillStyle);
          for (let yy = Math.max(0, y); yy < Math.min(canvas.height, y + h); yy++) {
            for (let xx = Math.max(0, x); xx < Math.min(canvas.width, x + w); xx++) {
              const i = (yy * canvas.width + xx) * 4;
              canvas.data[i] = r; canvas.data[i + 1] = g; canvas.data[i + 2] = b; canvas.data[i + 3] = 255;
            }
          }
        },
      };
      return ctx;
    },
  };
  return canvas;
}

function svgToPixels(svg, width) {
  const img = new Resvg(svg, { fitTo: { mode: 'width', value: width }, shapeRendering: 2 }).render();
  return { data: new Uint8ClampedArray(img.pixels), width: img.width, height: img.height };
}

function pngToPixels(buf) {
  const png = PNG.sync.read(buf);
  return { data: new Uint8ClampedArray(png.data), width: png.width, height: png.height };
}

function decodeJsQR({ data, width, height }) {
  const r = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
  return r ? r.data : null;
}

async function decodeZXing({ data, width, height }) {
  const results = await readBarcodes({ data, width, height, colorSpace: 'srgb' }, {
    formats: ['QRCode'], tryHarder: true, tryInvert: true, maxNumberOfSymbols: 1, textMode: 'Plain',
  });
  const r = results.find((x) => x.isValid);
  return r ? r.text : null;
}

async function decodeBoth(img) {
  return { jsqr: decodeJsQR(img), zxing: await decodeZXing(img) };
}

module.exports = { fakeCanvas, svgToPixels, pngToPixels, decodeJsQR, decodeZXing, decodeBoth };
