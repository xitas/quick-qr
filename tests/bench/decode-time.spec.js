// How long Scan.decodeCanvas takes on the app's own 1024 px preview.
// Not part of the regular test run, because heavy timing loops slow down the
// other tests running in parallel. Run with: npm run bench
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp } = require('../browser/helpers.js');

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 ./:-';
const text = (n) => Array.from({ length: n }, (_, i) => A[(i * 7 + (i >> 3)) % A.length]).join('');
const CASES = { 'short URL': 'https://example.com/menu', '500 chars': text(500), '1200 chars': text(1200), 'maximum (2331 chars)': text(2331) };
const RUNS = 9;

test('decoding time at 1024 px, jsQR (BarcodeDetector off)', async ({ page, browserName }) => {
  test.setTimeout(120000);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'BarcodeDetector', { value: undefined, configurable: true, writable: true });
  });
  await openApp(page);
  await page.locator('#sizeRange').evaluate((el) => { el.value = '1024'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  const lines = [];
  for (const [label, payload] of Object.entries(CASES)) {
    await page.locator('#text-content').fill(payload);
    await page.waitForTimeout(400); // the preview redraws after a 300 ms debounce
    await expect(page.locator('#sizeNote')).toContainText('1024 × 1024 px');
    const r = await page.evaluate(async ({ expected, runs }) => {
      const canvas = document.getElementById('qrCanvas');
      const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
      const times = [];
      for (let i = 0; i < runs; i++) {
        const t0 = performance.now();
        const out = await Scan.decodeCanvas(canvas);
        times.push(performance.now() - t0);
        if (out !== expected) throw new Error('decode failed');
      }
      // For comparison: jsQR on the full 1024 px image, without the shrink step.
      const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      const full = [];
      for (let i = 0; i < 3; i++) { const t0 = performance.now(); Scan.decode(img); full.push(performance.now() - t0); }
      return { median: median(times), min: Math.min(...times), full: median(full) };
    }, { expected: payload, runs: RUNS });
    lines.push(`  ${label.padEnd(22)} median ${String(Math.round(r.median)).padStart(4)} ms (min ${Math.round(r.min)}), full size without shrinking ${Math.round(r.full)} ms`);
  }
  const report = `${browserName}, decodeCanvas at 1024 px, median of ${RUNS}:\n${lines.join('\n')}`;
  test.info().annotations.push({ type: 'timing', description: report });
  console.log(report);
});
