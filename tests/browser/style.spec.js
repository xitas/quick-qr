// Styles in the page: downloads, history and the style controls.
'use strict';

const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { openApp, fillSample, saveDownload, readHistory, decodeCanvas, decodeSvgFile, SAMPLES } = require('./helpers.js');

// The drawing code from before styles existed, word for word, so the default
// style's downloads can be compared byte for byte in the same browser.
function oldDrawing({ payload, ecl, size, fg, bg }) {
  const qr = Render.createQr(payload, ecl);
  const count = qr.getModuleCount();
  const QUIET_ZONE = 4;
  const module = Math.floor(size / (count + QUIET_ZONE * 2));
  const box = module >= 1
    ? { module, offset: Math.floor((size - count * module) / 2) }
    : { module: size / count, offset: 0 };
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = fg;
  const edge = (i) => box.offset + Math.round(i * box.module);
  for (let r = 0; r < count; r++) {
    const y0 = edge(r);
    const y1 = edge(r + 1);
    for (let c = 0; c < count; c++) {
      if (!qr.isDark(r, c)) continue;
      const x0 = edge(c);
      ctx.fillRect(x0, y0, edge(c + 1) - x0, y1 - y0);
    }
  }
  const total = count + QUIET_ZONE * 2;
  let d = '';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) d += `M${c + QUIET_ZONE} ${r + QUIET_ZONE}h1v1h-1z`;
    }
  }
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">` +
    `<rect width="${total}" height="${total}" fill="${bg}"/>` +
    `<path d="${d}" fill="${fg}"/></svg>\n`;
  return new Promise((resolve) => canvas.toBlob(async (blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    bytes.forEach((b) => { s += String.fromCharCode(b); });
    resolve({ png: btoa(s), svg });
  }, 'image/png'));
}

test.describe('the default style', () => {
  test('PNG and SVG downloads are byte-identical to before styles existed', async ({ page }, testInfo) => {
    await openApp(page);
    await fillSample(page, 'wifi');
    await page.locator('#fgColor').evaluate((el) => { el.value = '#1a3d7c'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#sizeRange').evaluate((el) => { el.value = '448'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    const ref = await page.evaluate(oldDrawing, { payload: SAMPLES.wifi.payload, ecl: 'M', size: 448, fg: '#1a3d7c', bg: '#ffffff' });

    const pngPath = testInfo.outputPath('code.png');
    await saveDownload(page, '#downloadPng', pngPath);
    expect(fs.readFileSync(pngPath).toString('base64')).toBe(ref.png);

    const svgPath = testInfo.outputPath('code.svg');
    await saveDownload(page, '#downloadSvg', svgPath);
    expect(fs.readFileSync(svgPath, 'utf8')).toBe(ref.svg);
  });

  test('history entries saved before styles existed load with today’s look', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'phone');
    await expect.poll(() => readHistory(page), { timeout: 5000 }).toHaveLength(1);
    const [entry] = await readHistory(page);
    expect(entry.style).toBeUndefined(); // the default style adds nothing to the entry
    const before = await page.evaluate(() => document.getElementById('qrCanvas').toDataURL());
    await page.locator('#tab-text').click();
    await page.locator('#historyList button').first().click();
    await expect(page.locator('#actionStatus')).toHaveText('Loaded from history');
    expect(await page.evaluate(() => document.getElementById('qrCanvas').toDataURL())).toBe(before);
  });
});

// Wait for the scan check of the current drawing to finish.
async function scanCheckSettled(page) {
  await expect(page.locator('#scanCheck')).not.toHaveAttribute('aria-busy', 'true', { timeout: 15000 });
  await expect(page.locator('#scanCheck')).not.toBeEmpty();
}

test.describe('module shapes', () => {
  test('each shape draws, scans in the preview and the SVG, and passes the scan check', async ({ page }, testInfo) => {
    test.slow(); // four shapes, each decoded from the canvas and the SVG with two readers
    await openApp(page);
    await fillSample(page, 'email');
    const payload = SAMPLES.email.payload;
    const drawn = new Set();
    for (const shape of ['Square', 'Rounded', 'Dots', 'Connected']) {
      await page.locator(`label[for="modules-${shape.toLowerCase()}"]`).click();
      await scanCheckSettled(page);
      await expect(page.locator('#scanCheck')).toHaveText('Scans correctly');
      drawn.add(await page.evaluate(() => document.getElementById('qrCanvas').toDataURL()));
      expect(await decodeCanvas(page), shape).toEqual({ jsqr: payload, zxing: payload });
      const svgPath = testInfo.outputPath(`${shape}.svg`);
      await saveDownload(page, '#downloadSvg', svgPath);
      expect(await decodeSvgFile(svgPath), shape).toEqual({ jsqr: payload, zxing: payload });
    }
    expect(drawn.size).toBe(4); // each shape looks different
  });

  test('the shape is a keyboard radio group, saved in history and restored when loaded', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'phone');
    await page.locator('#modules-square').focus();
    await page.keyboard.press('ArrowRight'); // Rounded
    await page.keyboard.press('ArrowRight'); // Dots
    await expect(page.locator('#modules-dots')).toBeChecked();
    await expect.poll(async () => (await readHistory(page)).map((e) => e.style), { timeout: 5000 }).toEqual([{ modules: 'dots' }]);
    const dots = await page.evaluate(() => document.getElementById('qrCanvas').toDataURL());

    await page.locator('label[for="modules-square"]').click();
    await page.reload();
    await page.locator('#historyList button').first().click();
    await expect(page.locator('#modules-dots')).toBeChecked();
    expect(await page.evaluate(() => document.getElementById('qrCanvas').toDataURL())).toBe(dots);
  });
});

test.describe('corner eyes', () => {
  const setColor = (page, sel, v) => page.locator(sel).evaluate((el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);

  test('matching corners scan; mixed ones show the warning; the choice is saved and restored', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'phone');
    const payload = SAMPLES.phone.payload;
    await page.locator('label[for="eyeFrame-circle"]').click();
    await page.locator('label[for="eyeBall-dot"]').click();
    await expect(page.locator('#eyeWarning')).toBeEmpty();
    await scanCheckSettled(page);
    await expect(page.locator('#scanCheck')).toHaveText('Scans correctly');
    expect(await decodeCanvas(page)).toEqual({ jsqr: payload, zxing: payload });

    await page.locator('label[for="eyeBall-square"]').click();
    await expect(page.locator('#eyeWarning')).toHaveText('This corner frame and center don’t match, so some scanners can’t find the code. With a Circle frame, use a Circle or Dot center.');
    await page.locator('label[for="eyeBall-circle"]').click();
    await expect(page.locator('#eyeWarning')).toBeEmpty();
    await expect.poll(async () => ((await readHistory(page))[0] || {}).style, { timeout: 5000 }).toEqual({ eyeFrame: 'circle', eyeBall: 'circle' });

    await page.reload();
    await expect(page.locator('#eyeFrame-square')).toBeChecked();
    await page.locator('#historyList button').first().click();
    await expect(page.locator('#eyeFrame-circle')).toBeChecked();
    await expect(page.locator('#eyeBall-circle')).toBeChecked();
  });

  test('a separate corner color: off by default, used when on, contrast-checked and saved', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'text');
    const pick = page.locator('#eyeColor');
    await expect(pick).toBeDisabled();
    await expect(page.locator('#eyeColorValue')).toHaveText('Foreground');
    const before = await page.evaluate(() => document.getElementById('qrCanvas').toDataURL());

    await page.getByRole('checkbox', { name: 'Separate color for the corners' }).check();
    await expect(pick).toBeEnabled();
    await setColor(page, '#eyeColor', '#dddddd');
    await expect(page.locator('#contrastWarning')).toContainText('Contrast is very low in the corner squares');
    await setColor(page, '#eyeColor', '#5a5a5a');
    await expect(page.locator('#contrastWarning')).toBeEmpty();
    expect(await page.evaluate(() => document.getElementById('qrCanvas').toDataURL())).not.toBe(before);
    const corner = await page.evaluate(() => {
      const c = document.getElementById('qrCanvas');
      const box = Render.layout(Number(document.getElementById('capacityText').textContent.match(/(\d+) × /)[1]), c.width);
      const p = Math.floor(box.offset + 3.5 * box.module);
      return [...c.getContext('2d').getImageData(p, p, 1, 1).data.slice(0, 3)];
    });
    expect(corner).toEqual([0x5a, 0x5a, 0x5a]);
    await scanCheckSettled(page);
    await expect(page.locator('#scanCheck')).toHaveText('Scans correctly');
    await expect.poll(async () => ((await readHistory(page))[0] || {}).style, { timeout: 5000 }).toEqual({ eyeColor: '#5a5a5a' });

    await page.getByRole('checkbox', { name: 'Separate color for the corners' }).uncheck();
    await expect(pick).toBeDisabled();
    expect(await page.evaluate(() => document.getElementById('qrCanvas').toDataURL())).toBe(before);
  });
});
