// Scan.decodeCanvas reading the app's own preview, with the built-in
// BarcodeDetector available (a stand-in) and turned off.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp, fillSample, SAMPLES } = require('./helpers.js');

const TYPES = Object.keys(SAMPLES);

// Desktop Chromium on Windows and Linux, and Firefox, don't have BarcodeDetector,
// so "available" uses a stand-in with the same API. It reads with jsQR, counts
// its calls, and can be told to find nothing, to throw, or to not support QR.
function installDetector(mode) {
  window.__native = { mode, calls: 0, options: null };
  class StandInBarcodeDetector {
    static async getSupportedFormats() {
      return window.__native.mode === 'no-qr' ? ['ean_13', 'code_128'] : ['qr_code', 'ean_13'];
    }
    constructor(options) { window.__native.options = options; }
    async detect(source) {
      window.__native.calls++;
      if (window.__native.mode === 'throws') throw new Error('detector failed');
      if (window.__native.mode === 'empty') return [];
      const c = document.createElement('canvas');
      c.width = source.width;
      c.height = source.height;
      c.getContext('2d').drawImage(source, 0, 0);
      const img = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      const r = jsQR(img.data, img.width, img.height);
      return r ? [{ format: 'qr_code', rawValue: r.data, boundingBox: {}, cornerPoints: [] }] : [];
    }
  }
  Object.defineProperty(window, 'BarcodeDetector', { value: StandInBarcodeDetector, configurable: true, writable: true });
}

function removeDetector() {
  Object.defineProperty(window, 'BarcodeDetector', { value: undefined, configurable: true, writable: true });
}

const readPreview = (page, options) => page.evaluate((o) => Scan.decodeCanvas(document.getElementById('qrCanvas'), o), options);
const nativeState = (page) => page.evaluate(() => window.__native);

for (const mode of ['file', 'http']) {
  test.describe(`opened from ${mode === 'file' ? 'file://' : 'a local server'}`, () => {
    test('BarcodeDetector turned off: jsQR reads every type', async ({ page }) => {
      test.slow(); // five types, each with a redraw and a decode
      await page.addInitScript(removeDetector);
      await openApp(page, mode);
      expect(await page.evaluate(() => typeof BarcodeDetector)).toBe('undefined');
      for (const type of TYPES) {
        await fillSample(page, type);
        expect(await readPreview(page), type).toBe(SAMPLES[type].payload);
      }
    });

    test('BarcodeDetector available: it is tried first and its result is used', async ({ page }) => {
      test.slow(); // five types, each with a redraw and a decode
      await page.addInitScript(installDetector, 'works');
      await openApp(page, mode);
      for (const type of TYPES) {
        await fillSample(page, type);
        expect(await readPreview(page), type).toBe(SAMPLES[type].payload);
      }
      const state = await nativeState(page);
      expect(state.calls).toBe(TYPES.length);
      expect(state.options).toEqual({ formats: ['qr_code'] });
    });
  });
}

test.describe('falling back to jsQR', () => {
  for (const [mode, expectedCalls] of [['empty', 1], ['throws', 1], ['no-qr', 0]]) {
    test(`when BarcodeDetector ${{ empty: 'finds nothing', throws: 'throws', 'no-qr': 'does not support QR' }[mode]}`, async ({ page }) => {
      await page.addInitScript(installDetector, mode);
      await openApp(page);
      await fillSample(page, 'vcard');
      expect(await readPreview(page)).toBe(SAMPLES.vcard.payload);
      expect((await nativeState(page)).calls).toBe(expectedCalls);
    });
  }

  test('when asked to skip it with { native: false }', async ({ page }) => {
    await page.addInitScript(installDetector, 'works');
    await openApp(page);
    await fillSample(page, 'text');
    expect(await readPreview(page, { native: false })).toBe(SAMPLES.text.payload);
    expect((await nativeState(page)).calls).toBe(0);
  });
});

test.describe('large and dense previews', () => {
  const setSize = (page, size) => page.locator('#sizeRange').evaluate((el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, size);

  test('UTF-8 text at 1024 px comes back exactly', async ({ page }) => {
    await page.addInitScript(removeDetector);
    await openApp(page);
    await setSize(page, 1024);
    const text = 'اردو ایک خوبصورت زبان ہے — Zoë 😀👍🏽 你好';
    await page.locator('#text-content').fill(text);
    await page.waitForTimeout(400);
    await expect(page.locator('#qrCanvas')).toBeVisible();
    await expect(page.locator('#sizeNote')).toContainText('1024 × 1024 px');
    expect(await readPreview(page)).toBe(text);
  });

  test('a code at maximum length at 1024 px (needs the full-size fallback)', async ({ page }) => {
    await page.addInitScript(removeDetector);
    await openApp(page);
    await setSize(page, 1024);
    const text = 'x'.repeat(2331);
    await page.locator('#text-content').fill(text);
    await expect(page.locator('#capacityText')).toContainText('Using 100%');
    expect(await readPreview(page)).toBe(text);
  });

  test('an empty canvas gives null', async ({ page }) => {
    await page.addInitScript(removeDetector);
    await openApp(page);
    expect(await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 800;
      c.height = 800;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 800, 800);
      return Scan.decodeCanvas(c);
    })).toBeNull();
  });
});
