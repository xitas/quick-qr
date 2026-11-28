// Writes a video file with a QR code in it, for Chromium's fake camera
// (--use-file-for-fake-video-capture). Used as Playwright's global setup.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FAKE_CAMERA_FILE = path.join(os.tmpdir(), 'quick-qr-fake-camera.y4m');
const FAKE_CAMERA_PAYLOAD = 'https://example.com/from-the-camera';

// RGBA → Y4M (YUV 4:2:0, BT.601 full range), a few identical frames.
function writeY4m(file, rgba, width, height, frames = 3) {
  const ySize = width * height;
  const cSize = (width / 2) * (height / 2);
  const yuv = Buffer.alloc(ySize + cSize * 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      yuv[y * width + x] = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    }
  }
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width / 2; x++) {
      let r = 0; let g = 0; let b = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const i = ((y * 2 + dy) * width + x * 2 + dx) * 4;
        r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2];
      }
      r /= 4; g /= 4; b /= 4;
      const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
      yuv[ySize + y * (width / 2) + x] = clamp(128 - 0.168736 * r - 0.331264 * g + 0.5 * b);
      yuv[ySize + cSize + y * (width / 2) + x] = clamp(128 + 0.5 * r - 0.418688 * g - 0.081312 * b);
    }
  }
  const parts = [Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`)];
  for (let f = 0; f < frames; f++) parts.push(Buffer.from('FRAME\n'), yuv);
  fs.writeFileSync(file, Buffer.concat(parts));
}

module.exports = async function globalSetup() {
  const { Render } = require('../helpers/app.js');
  const { fakeCanvas } = require('../helpers/pixels.js');
  const width = 640;
  const height = 480;
  // A light gray "desk" with the code in the middle, like a phone camera picture.
  const code = fakeCanvas();
  Render.drawToCanvas(code, Render.createQr(FAKE_CAMERA_PAYLOAD, 'M'), 320, '#000000', '#ffffff');
  const rgba = new Uint8ClampedArray(width * height * 4).fill(222);
  const ox = (width - 320) / 2;
  const oy = (height - 320) / 2;
  for (let y = 0; y < 320; y++) {
    for (let x = 0; x < 320; x++) {
      const s = (y * 320 + x) * 4;
      const d = ((y + oy) * width + x + ox) * 4;
      rgba[d] = code.data[s]; rgba[d + 1] = code.data[s + 1]; rgba[d + 2] = code.data[s + 2];
    }
  }
  writeY4m(FAKE_CAMERA_FILE, rgba, width, height);
};

module.exports.FAKE_CAMERA_FILE = FAKE_CAMERA_FILE;
module.exports.FAKE_CAMERA_PAYLOAD = FAKE_CAMERA_PAYLOAD;
