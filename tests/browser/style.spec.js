// Styles in the page: downloads, history and the style controls.
'use strict';

const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { openApp, fillSample, saveDownload, readHistory, decodeCanvas, decodeSvgFile, decodePngFile, SAMPLES } = require('./helpers.js');
const { pngToPixels } = require('../helpers/pixels.js');
const { differingShare } = require('../helpers/style-tools.js');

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
  test('the PNG download is byte-identical to before styles existed, and the SVG has the same squares', async ({ page }, testInfo) => {
    await openApp(page);
    await fillSample(page, 'wifi');
    await page.locator('#fgColor').evaluate((el) => { el.value = '#1a3d7c'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#sizeRange').evaluate((el) => { el.value = '448'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    const ref = await page.evaluate(oldDrawing, { payload: SAMPLES.wifi.payload, ecl: 'M', size: 448, fg: '#1a3d7c', bg: '#ffffff' });

    const pngPath = testInfo.outputPath('code.png');
    await saveDownload(page, '#downloadPng', pngPath);
    expect(fs.readFileSync(pngPath).toString('base64')).toBe(ref.png);

    // The SVG's viewBox now lines the modules up with whole pixels; the squares are the same.
    const svgPath = testInfo.outputPath('code.svg');
    await saveDownload(page, '#downloadSvg', svgPath);
    const pathOf = (svg) => svg.match(/<path d="[^"]+" fill="[^"]+"\/>/)[0];
    expect(pathOf(fs.readFileSync(svgPath, 'utf8'))).toBe(pathOf(ref.svg));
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
    // The same drawing. Firefox can antialias curves very slightly differently
    // from one draw to the next under load, so compare pixels, not bytes.
    const again = await page.evaluate(() => document.getElementById('qrCanvas').toDataURL());
    const px = (url) => pngToPixels(Buffer.from(url.split(',')[1], 'base64'));
    expect(differingShare(px(dots), px(again))).toBeLessThan(0.001);
  });
});

test.describe('corner eyes', () => {
  const setColor = (page, sel, v) => page.locator(sel).evaluate((el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);

  test('only the centers that scan with the frame are offered; the choice is saved and restored', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'phone');
    const payload = SAMPLES.phone.payload;
    const offered = () => page.locator('input[name="eyeBall"]:not(:disabled)').evaluateAll((els) => els.map((e) => e.value));
    expect(await offered()).toEqual(['square', 'rounded']);
    await expect(page.locator('label[for="eyeBall-dot"]')).toBeHidden();
    // The radios that aren't offered are hidden too, so none is left without its label.
    expect(await page.locator('input[name="eyeBall"][hidden]').evaluateAll((els) => els.map((e) => e.value))).toEqual(['circle', 'dot']);

    await page.locator('label[for="eyeFrame-circle"]').click();
    expect(await offered()).toEqual(['circle', 'dot']);
    await expect(page.locator('#eyeBall-circle')).toBeChecked(); // square isn't offered: the nearest is
    await page.locator('label[for="eyeBall-dot"]').click();
    await scanCheckSettled(page);
    await expect(page.locator('#scanCheck')).toHaveText('Scans correctly');
    expect(await decodeCanvas(page)).toEqual({ jsqr: payload, zxing: payload });

    await page.locator('label[for="eyeFrame-rounded"]').click();
    expect(await offered()).toEqual(['rounded', 'circle']);
    await expect(page.locator('#eyeBall-circle')).toBeChecked(); // dot → circle
    // Arrow keys move only through the offered centers.
    await page.locator('#eyeBall-circle').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#eyeBall-rounded')).toBeChecked();
    await expect.poll(async () => ((await readHistory(page))[0] || {}).style, { timeout: 5000 }).toEqual({ eyeFrame: 'rounded', eyeBall: 'rounded' });

    await page.reload();
    await page.locator('#historyList button').first().click();
    await expect(page.locator('#eyeFrame-rounded')).toBeChecked();
    await expect(page.locator('#eyeBall-rounded')).toBeChecked();
  });

  test('an older history entry with a pair that doesn’t scan loads with the nearest one that does', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => {
      const thumb = document.createElement('canvas');
      thumb.width = thumb.height = 8;
      localStorage.setItem('quickqr-history', JSON.stringify([{
        id: 'old', key: 'k', type: 'text', summary: 'old pair', fields: { content: 'old pair' },
        fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M', thumb: thumb.toDataURL('image/png'),
        style: { eyeFrame: 'circle', eyeBall: 'square' },
      }]));
    });
    await page.reload();
    await page.locator('#historyList button').first().click();
    await expect(page.locator('#eyeFrame-circle')).toBeChecked();
    await expect(page.locator('#eyeBall-circle')).toBeChecked();
    await scanCheckSettled(page);
    await expect(page.locator('#scanCheck')).toHaveText('Scans correctly');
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

test.describe('colors and margin', () => {
  const setValue = (page, sel, v) => page.locator(sel).evaluate((el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);

  test('a gradient: its controls, a real vector gradient in the SVG, and both downloads scan', async ({ page }, testInfo) => {
    await openApp(page);
    await fillSample(page, 'email');
    const payload = SAMPLES.email.payload;
    await expect(page.locator('#gradientFields')).toBeHidden();
    await page.locator('label[for="fill-linear"]').click();
    await expect(page.locator('#gradientFields')).toBeVisible();
    await expect(page.locator('#angleField')).toBeVisible();
    await setValue(page, '#gradientAngle', '90');
    await expect(page.locator('#angleOutput')).toHaveText('90°');
    await scanCheckSettled(page);
    await expect(page.locator('#scanCheck')).toHaveText('Scans correctly');

    const svgPath = testInfo.outputPath('gradient.svg');
    await saveDownload(page, '#downloadSvg', svgPath);
    const svg = fs.readFileSync(svgPath, 'utf8');
    expect(svg).toMatch(/<linearGradient id="qr-fill-0" gradientUnits="userSpaceOnUse"[^>]*><stop offset="0" stop-color="#000000"\/><stop offset="1" stop-color="#666666"\/>/);
    expect(await decodeSvgFile(svgPath)).toEqual({ jsqr: payload, zxing: payload });
    const pngPath = testInfo.outputPath('gradient.png');
    await saveDownload(page, '#downloadPng', pngPath);
    expect(await decodePngFile(pngPath)).toEqual({ jsqr: payload, zxing: payload });

    await page.locator('label[for="fill-radial"]').click();
    await expect(page.locator('#angleField')).toBeHidden();
    await setValue(page, '#gradientTo', '#d8d8d8');
    await expect(page.locator('#contrastWarning')).toContainText('Contrast is very low in part of the gradient');
    await expect.poll(async () => ((await readHistory(page))[0] || {}).style, { timeout: 5000 }).toEqual({ gradient: { type: 'radial', to: '#d8d8d8' } });
  });

  test('a transparent background: checkerboard, warning, a PNG with transparency, an SVG with no background', async ({ page }, testInfo) => {
    await openApp(page);
    await fillSample(page, 'text');
    const payload = SAMPLES.text.payload;
    await page.getByRole('checkbox', { name: 'Transparent background' }).check();
    await expect(page.locator('#transparentNote')).toHaveText('Transparent codes need a light surface behind them to scan.');
    await expect(page.locator('.preview-frame')).toHaveClass(/transparent/);
    expect(await page.locator('#qrCanvas').evaluate((c) => getComputedStyle(c).backgroundImage)).toMatch(/conic-gradient/);
    await expect(page.locator('#bgColor')).toBeDisabled();
    await scanCheckSettled(page);
    await expect(page.locator('#scanCheck')).toHaveText('Scans correctly'); // read as if on a light surface

    const pngPath = testInfo.outputPath('clear.png');
    await saveDownload(page, '#downloadPng', pngPath);
    const { PNG } = require('pngjs');
    const png = PNG.sync.read(fs.readFileSync(pngPath));
    expect(png.data[3]).toBe(0);
    const svgPath = testInfo.outputPath('clear.svg');
    await saveDownload(page, '#downloadSvg', svgPath);
    expect(fs.readFileSync(svgPath, 'utf8')).not.toContain('<rect');

    // Read mode reads its own transparent PNG.
    await page.getByRole('radio', { name: 'Read' }).check();
    await page.locator('#readFile').setInputFiles(pngPath);
    await expect(page.locator('#readRaw')).toHaveText(payload, { timeout: 15000 });

    await page.getByRole('radio', { name: 'Create' }).check();
    await page.getByRole('checkbox', { name: 'Transparent background' }).uncheck();
    await expect(page.locator('#transparentNote')).toBeEmpty();
    await expect(page.locator('.preview-frame')).not.toHaveClass(/transparent/);
  });

  test('the margin: 0 to 8 modules, with a warning below 4', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'phone');
    await expect(page.locator('#quietOutput')).toHaveText('4 modules');
    await expect(page.locator('#quietWarning')).toBeEmpty();
    const n = Number((await page.locator('#capacityText').textContent()).match(/(\d+) × /)[1]);
    for (const quiet of [0, 1, 3, 8]) {
      await setValue(page, '#quietRange', String(quiet));
      await expect(page.locator('#quietOutput')).toHaveText(`${quiet} module${quiet === 1 ? '' : 's'}`);
      await expect(page.locator('#quietWarning')).toHaveText(quiet < 4 ? 'Some scanners need a margin of 4 modules to find the code. With less, they may not read it.' : '');
      await expect(page.locator('#sizeNote')).toContainText(`${Math.floor(512 / (n + 2 * quiet))} px per module`);
    }
    await expect.poll(async () => ((await readHistory(page))[0] || {}).style, { timeout: 5000 }).toEqual({ quiet: 8 });
    await page.reload();
    await page.locator('#historyList button').first().click();
    await expect(page.locator('#quietRange')).toHaveValue('8');
  });
});

test.describe('presets', () => {
  test('one click applies each preset, marks it, and the code scans', async ({ page }) => {
    test.slow(); // five presets, each checked by the page and decoded with two readers
    await openApp(page);
    await fillSample(page, 'wifi');
    const payload = SAMPLES.wifi.payload;
    const presets = page.locator('#presets .preset');
    await expect(presets).toHaveCount(5);
    await expect(page.getByRole('button', { name: 'Classic' })).toHaveAttribute('aria-pressed', 'true');
    for (const [name, checks] of [
      ['Soft', ['#modules-rounded', '#eyeFrame-rounded', '#eyeBall-rounded']],
      ['Dots', ['#modules-dots', '#eyeFrame-circle', '#eyeBall-dot']],
      ['Bold eyes', ['#modules-dots', '#eyeFrame-square', '#eyeColorOn']],
      ['Gradient', ['#modules-connected', '#fill-linear', '#eyeBall-circle']],
      ['Classic', ['#modules-square', '#fill-solid', '#eyeFrame-square']],
    ]) {
      await page.getByRole('button', { name }).click();
      await expect(page.locator('#actionStatus')).toHaveText(`Style “${name}” applied`);
      for (const sel of checks) await expect(page.locator(sel)).toBeChecked();
      await expect(page.locator('#presets [aria-pressed="true"]')).toHaveCount(1);
      await expect(page.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#contrastWarning')).toBeEmpty();
      await scanCheckSettled(page);
      await expect(page.locator('#scanCheck')).toHaveText('Scans correctly');
      expect(await decodeCanvas(page), name).toEqual({ jsqr: payload, zxing: payload });
    }
  });

  test('changing a setting unmarks the preset; presets work from the keyboard; a logo stays', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'text');
    await page.getByRole('button', { name: 'Soft' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Soft' })).toHaveAttribute('aria-pressed', 'true');
    await page.locator('label[for="modules-square"]').click();
    await expect(page.locator('#presets [aria-pressed="true"]')).toHaveCount(0);

    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 40;
      c.getContext('2d').fillRect(0, 0, 40, 40);
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.locator('#logoFile').setInputFiles({ name: 'l.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.getByRole('button', { name: 'Dots' }).click();
    await expect(page.locator('#logoOptions')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dots' })).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('the canvas', () => {
  // drawToCanvas asks for an in-memory canvas (willReadFrequently), which is
  // faster for the scan check to read and spares starting the GPU. It must
  // draw exactly the same pixels as a default canvas, for every style.
  test('an in-memory canvas draws exactly the same pixels as a default one', async ({ page }) => {
    await openApp(page, 'file');
    const result = await page.evaluate(async () => {
      const lc = document.createElement('canvas');
      lc.width = lc.height = 64;
      const lx = lc.getContext('2d');
      lx.fillStyle = '#333333';
      lx.beginPath(); lx.arc(32, 32, 28, 0, 7); lx.fill();
      const href = lc.toDataURL('image/png');
      const image = new Image();
      image.src = href;
      await image.decode();
      const logo = { href, image, width: 64, height: 64, size: 0.2, pad: 'circle' };
      const styles = Render.PRESETS.map((p) => p.style).concat([
        { modules: 'connected', eyeFrame: 'circle', eyeBall: 'dot', gradient: { type: 'radial', to: '#777777' } },
        { modules: 'rounded', transparent: true, quiet: 1 },
        { modules: 'dots', eyeFrame: 'square', eyeBall: 'square', logo },
      ]);
      const differing = [];
      for (const [i, style] of styles.entries()) {
        for (const size of [200, 333, 512]) {
          const qr = Render.createQr('https://example.com/canvas', style.logo ? 'H' : 'M');
          const fresh = document.createElement('canvas');
          Render.drawToCanvas(fresh, qr, size, style);
          const gpu = document.createElement('canvas');
          gpu.getContext('2d'); // a default context first: drawToCanvas then gets this one
          Render.drawToCanvas(gpu, qr, size, style);
          const a = fresh.getContext('2d').getImageData(0, 0, size, size).data;
          const b = gpu.getContext('2d').getImageData(0, 0, size, size).data;
          if (a.some((v, k) => v !== b[k])) differing.push(`${i}@${size}`);
        }
      }
      return { checked: styles.length * 3, differing };
    });
    expect(result.checked).toBe(24);
    expect(result.differing).toEqual([]);
  });
});
