'use strict';
/*
 * A small animated GIF writer for tools/make-readme-media.js, so the README's
 * demo needs no extra package. The interface is monochrome, so frames are
 * written in 256 shades of gray. Each frame after the first only stores the
 * rectangle that changed, which keeps the file small.
 */

/** RGBA pixels → one gray level (0–255) per pixel (Rec. 709 luma). */
function toGray({ data, width, height }) {
  const out = new Uint8Array(width * height);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    out[j] = Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
  }
  return out;
}

/** GIF's LZW compression of palette indices, as data sub-blocks. */
function lzw(indices, minCodeSize = 8) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const bytes = [];
  let acc = 0;
  let bits = 0;
  let size = minCodeSize + 1;
  const write = (code) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) { bytes.push(acc & 255); acc >>>= 8; bits -= 8; }
  };
  let table = new Map();
  let next = eoi + 1;
  write(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const found = table.get(key);
    if (found !== undefined) { prefix = found; continue; }
    write(prefix);
    if (next === 4096) {
      write(clear);
      table = new Map();
      next = eoi + 1;
      size = minCodeSize + 1;
    } else {
      if (next >= 1 << size) size++;
      table.set(key, next++);
    }
    prefix = k;
  }
  write(prefix);
  write(eoi);
  if (bits > 0) bytes.push(acc & 255);
  const blocks = [minCodeSize];
  for (let i = 0; i < bytes.length; i += 255) {
    const part = bytes.slice(i, i + 255);
    blocks.push(part.length, ...part);
  }
  blocks.push(0);
  return Buffer.from(blocks);
}

const u16 = (n) => [n & 255, (n >> 8) & 255];

/**
 * frames: [{ pixels: { data, width, height } (RGBA), delay: ms }], all the same size.
 * Returns the GIF file, looping forever.
 */
function encode(frames) {
  const { width, height } = frames[0].pixels;
  const parts = [Buffer.from('GIF89a'), Buffer.from([...u16(width), ...u16(height), 0xf7, 0, 0])];
  const palette = Buffer.alloc(256 * 3);
  for (let i = 0; i < 256; i++) palette.fill(i, i * 3, i * 3 + 3);
  parts.push(palette);
  parts.push(Buffer.from([0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0]));
  let prev = null;
  for (const { pixels, delay } of frames) {
    const gray = toGray(pixels);
    // The rectangle that changed since the last frame (all of it for the first).
    let x0 = 0, y0 = 0, x1 = width - 1, y1 = height - 1;
    if (prev) {
      x0 = width; y0 = height; x1 = -1; y1 = -1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (gray[y * width + x] !== prev[y * width + x]) {
            if (x < x0) x0 = x; if (x > x1) x1 = x;
            if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
        }
      }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = 0; y1 = 0; } // nothing changed: one pixel
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const sub = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) sub.set(gray.subarray((y0 + y) * width + x0, (y0 + y) * width + x0 + w), y * w);
    // Graphic control: keep the previous frame underneath (disposal 1).
    parts.push(Buffer.from([0x21, 0xf9, 4, 0x04, ...u16(Math.round(delay / 10)), 0, 0]));
    parts.push(Buffer.from([0x2c, ...u16(x0), ...u16(y0), ...u16(w), ...u16(h), 0]));
    parts.push(lzw(sub));
    prev = gray;
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

module.exports = { encode, lzw, toGray };
