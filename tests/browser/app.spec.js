'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { SAMPLES, openApp, newContext, FILE_URL, fillSample, decodeCanvas, decodePngFile, decodeSvgFile, readHistory, saveDownload, ROOT } = require('./helpers.js');

const TYPES = Object.keys(SAMPLES);

for (const mode of ['file', 'http']) {
  test.describe(`opened from ${mode === 'file' ? 'file://' : 'a local server'}`, () => {
    test('loads with no console errors and no external requests', async ({ page }) => {
      const { external, errors } = await openApp(page, mode);
      await fillSample(page, 'text');
      await page.waitForTimeout(300);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
      await expect(page.locator('#previewEmptyText')).toBeHidden();
    });

    test('every tab works with the mouse, and the preview scans', async ({ page }) => {
      test.slow(); // five types, each decoded with two readers
      await openApp(page, mode);
      for (const type of TYPES) {
        await fillSample(page, type);
        await expect(page.locator(`#tab-${type}`)).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator(`#panel-${type}`)).toBeVisible();
        await expect(page.locator('[role=tabpanel]:visible')).toHaveCount(1);
        const decoded = await decodeCanvas(page);
        expect(decoded, type).toEqual({ jsqr: SAMPLES[type].payload, zxing: SAMPLES[type].payload });
        await expect(page.locator('#downloadPng')).toBeEnabled();
      }
    });

    test('tabs work with the keyboard (arrows, Home, End)', async ({ page }) => {
      await openApp(page, mode);
      await page.locator('#tab-text').focus();
      // The last tab is whichever comes last in the list, so read it from the page.
      const last = await page.locator('[role=tab]').last().getAttribute('data-type');
      const steps = [['ArrowRight', 'wifi'], ['ArrowRight', 'phone'], ['End', last], ['ArrowRight', 'text'],
        ['ArrowLeft', last], ['Home', 'text'], ['ArrowLeft', last]];
      for (const [key, type] of steps) {
        await page.keyboard.press(key);
        await expect(page.locator(`#tab-${type}`)).toBeFocused();
        await expect(page.locator(`#tab-${type}`)).toHaveAttribute('tabindex', '0');
        await expect(page.locator(`#panel-${type}`)).toBeVisible();
      }
      await expect(page.locator('[role=tab][tabindex="0"]')).toHaveCount(1);
    });

    test('invalid input shows the message and highlights the field', async ({ page }) => {
      await openApp(page, mode);
      await page.locator('#tab-phone').click();
      await page.locator('#phone-number').fill('call me');
      await expect(page.locator('#formMessage')).toHaveText('Phone numbers can only contain digits, spaces, +, -, ( ) and dots.');
      await expect(page.locator('#phone-number')).toHaveAttribute('aria-invalid', 'true');
      await expect(page.locator('#previewEmptyText')).toHaveText('Fix the highlighted input to see your code');
      await expect(page.locator('#downloadPng')).toBeDisabled();
    });

    test('PNG and SVG downloads scan', async ({ page }, testInfo) => {
      await openApp(page, mode);
      await fillSample(page, 'wifi');
      const payload = SAMPLES.wifi.payload;

      const pngPath = testInfo.outputPath('code.png');
      // The note shows for 3 seconds, so watch for it while the file is saved.
      const [png] = await Promise.all([
        saveDownload(page, '#downloadPng', pngPath),
        expect(page.locator('#actionStatus')).toHaveText('PNG downloaded'),
      ]);
      // Named after the content: the network's name, cleaned for file names.
      expect(png.suggestedFilename()).toBe('qr-wifi-Cafe;Net.png');
      expect(await decodePngFile(pngPath)).toEqual({ jsqr: payload, zxing: payload });

      const svgPath = testInfo.outputPath('code.svg');
      const [svg] = await Promise.all([
        saveDownload(page, '#downloadSvg', svgPath),
        expect(page.locator('#actionStatus')).toHaveText('SVG downloaded'),
      ]);
      expect(svg.suggestedFilename()).toMatch(/^qr-wifi-.*\.svg$/);
      expect(fs.readFileSync(svgPath, 'utf8')).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg /);
      expect(await decodeSvgFile(svgPath)).toEqual({ jsqr: payload, zxing: payload });
    });

    test('history saves, survives a reload, loads and clears', async ({ page }) => {
      test.slow(); // two saves, a reload, a load, a decode and a clear
      await openApp(page, mode);
      await fillSample(page, 'phone');
      await expect.poll(() => readHistory(page), { timeout: 5000 }).toHaveLength(1);
      await fillSample(page, 'text');
      await expect.poll(async () => (await readHistory(page)).map((e) => e.type), { timeout: 5000 }).toEqual(['text', 'phone']);

      await page.reload();
      const items = page.locator('#historyList button');
      await expect(items).toHaveCount(2);
      await expect(items.nth(1)).toHaveAttribute('aria-label', 'Load Phone code: +1 (555) 123-4567');
      await expect(page.locator('#historyEmpty')).toBeHidden();

      await items.nth(1).click();
      await expect(page.locator('#tab-phone')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#phone-number')).toHaveValue('+1 (555) 123-4567');
      await expect(page.locator('#actionStatus')).toHaveText('Loaded from history');
      expect((await decodeCanvas(page)).zxing).toBe(SAMPLES.phone.payload);

      await page.locator('#clearHistory').click();
      await expect(items).toHaveCount(0);
      await expect(page.locator('#historyEmpty')).toBeVisible();
      await expect(page.locator('#clearHistory')).toBeDisabled();
      expect(await page.evaluate(() => localStorage.getItem('quickqr-history'))).toBeNull();
    });

    test('theme choice is remembered across reloads', async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'light' });
      await openApp(page, mode);
      const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      const lightBg = await bg();

      await page.getByRole('radio', { name: 'Dark theme' }).check();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      // The body fades between themes, so wait for the transition to finish.
      await expect.poll(bg).not.toBe(lightBg);
      expect(await page.evaluate(() => localStorage.getItem('quickqr-theme'))).toBe('dark');

      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(page.getByRole('radio', { name: 'Dark theme' })).toBeChecked();

      await page.getByRole('radio', { name: /System theme/ }).check();
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(page.getByRole('radio', { name: /System theme/ })).toBeChecked();
      await expect.poll(bg).toBe(lightBg);
    });

    test('the saved theme is applied before first paint', async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'light' });
      await openApp(page, mode);
      await page.evaluate(() => localStorage.setItem('quickqr-theme', 'dark'));
      // Record the theme the moment the body exists, before deferred scripts run.
      await page.addInitScript(() => {
        new MutationObserver((_, obs) => {
          if (document.body) { window.__firstTheme = document.documentElement.dataset.theme; obs.disconnect(); }
        }).observe(document, { childList: true, subtree: true });
      });
      await page.reload();
      expect(await page.evaluate(() => window.__firstTheme)).toBe('dark');
    });
  });
}

test.describe('local server only', () => {
  test('Copy image puts a scannable PNG on the clipboard', async ({ page, context, browserName }) => {
    if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openApp(page, 'http');
    await fillSample(page, 'email');
    await page.locator('#copyImage').click();
    await expect(page.locator('#actionStatus')).toHaveText('Copied to clipboard');
    // Playwright can only grant clipboard-read in Chromium, so read the image back there.
    if (browserName === 'chromium') {
      const b64 = await page.evaluate(async () => {
        const [item] = await navigator.clipboard.read();
        const bytes = new Uint8Array(await (await item.getType('image/png')).arrayBuffer());
        let s = '';
        bytes.forEach((b) => { s += String.fromCharCode(b); });
        return btoa(s);
      });
      const file = test.info().outputPath('clip.png');
      fs.writeFileSync(file, Buffer.from(b64, 'base64'));
      expect(await decodePngFile(file)).toEqual({ jsqr: SAMPLES.email.payload, zxing: SAMPLES.email.payload });
    }
  });

  test('shows a message when the QR library fails to load', async ({ page }) => {
    await page.route('**/assets/vendor/qrcode-generator/qrcode.js', (r) => r.abort());
    await page.goto('/index.html');
    await expect(page.locator('#previewEmptyText')).toHaveText('Couldn’t load the QR code library, so codes can’t be created. Reload the page to try again.');
    await expect(page.locator('#downloadPng')).toBeDisabled();
    await page.locator('#text-content').fill('hello');
    await page.waitForTimeout(400);
    await expect(page.locator('#qrCanvas')).toBeHidden();
  });

  test('history saved by the old version (before the split) still loads', async ({ page }) => {
    const saved = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'old-version-history.json'), 'utf8');
    await page.addInitScript((v) => {
      if (!sessionStorage.getItem('seeded')) { localStorage.setItem('quickqr-history', v); sessionStorage.setItem('seeded', '1'); }
    }, saved);
    const { errors } = await openApp(page, 'http');
    const items = page.locator('#historyList button');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toHaveAttribute('aria-label', 'Load Phone code: +1 555 000 2222');
    await expect(items.nth(1)).toHaveAttribute('aria-label', 'Load Text / URL code: example.com/download');

    await items.nth(0).click();
    await expect(page.locator('#phone-number')).toHaveValue('+1 555 000 2222');
    expect(await decodeCanvas(page)).toEqual({ jsqr: 'tel:+15550002222', zxing: 'tel:+15550002222' });

    await items.nth(1).click();
    await expect(page.locator('#text-content')).toHaveValue('https://example.com/download');
    expect(await decodeCanvas(page)).toEqual({ jsqr: 'https://example.com/download', zxing: 'https://example.com/download' });
    expect(errors).toEqual([]);
  });
});

test('the first message shows before the scripts run, and stays the same once they have', async ({ browser, page }) => {
  // It's the page's largest text on a phone at first, so it's written in index.html.
  const context = await newContext(browser, { javaScriptEnabled: false });
  const bare = await context.newPage();
  await bare.goto(FILE_URL);
  await expect(bare.locator('#formMessage')).toHaveText('Type some text or paste a link to get started.');
  await context.close();
  await openApp(page);
  await expect(page.locator('#formMessage')).toHaveText('Type some text or paste a link to get started.');
  await expect(page.locator('#formMessage')).toHaveAttribute('data-kind', 'info');
});
