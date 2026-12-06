// The Export panel: file name, print size and resolution, every format, and
// copying the SVG code. Every download is read back with both QR readers.
'use strict';

const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { PNG } = require('pngjs');
const { openApp, fillSample, saveDownload, decodePngFile, decodeSvgFile, SAMPLES } = require('./helpers.js');
const { decodeBoth, pngToPixels } = require('../helpers/pixels.js');
const { pdfToPixels, openPdf } = require('../helpers/pdf.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const setValue = (page, sel, v) => page.locator(sel).evaluate((el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);

// JPEG and WebP files, decoded to pixels by the canvas library.
async function decodeImageFile(file) {
  const img = await loadImage(fs.readFileSync(file));
  const c = createCanvas(img.width, img.height);
  c.getContext('2d').drawImage(img, 0, 0);
  const data = c.getContext('2d').getImageData(0, 0, img.width, img.height);
  return { result: await decodeBoth({ data: data.data, width: img.width, height: img.height }), width: img.width, pixel: [...data.data.slice(0, 3)] };
}

test.describe('the Export panel', () => {
  test('the file name comes from the content, can be changed, and is cleaned', async ({ page }, testInfo) => {
    await openApp(page);
    await fillSample(page, 'phone');
    await expect(page.locator('#fileName')).toHaveValue('qr-phone-+1-(555)-123-4567');
    // Typing a name keeps it, even as the content changes.
    await page.locator('#fileName').fill('My/Shop: front door?');
    await page.locator('#phone-number').fill('+1 555 000 1111');
    await page.waitForTimeout(400);
    await expect(page.locator('#fileName')).toHaveValue('My/Shop: front door?');
    const dl = await saveDownload(page, '#downloadPng', testInfo.outputPath('a.png'));
    expect(dl.suggestedFilename()).toBe('My-Shop-front-door.png');
    // Switching type fills it in again.
    await page.locator('#tab-text').click();
    await page.locator('#text-content').fill('hello');
    await page.waitForTimeout(400);
    await expect(page.locator('#fileName')).toHaveValue('qr-text-hello');
  });

  // One test per format, each with a connected-module code and a PDF caption.
  async function styledEmail(page) {
    await openApp(page);
    await fillSample(page, 'email');
    await page.locator('label[for="modules-connected"]').click();
    await page.locator('#pdfCaption').fill('Write to us');
    return SAMPLES.email.payload;
  }

  for (const [button, ext] of [['#downloadPng', 'png'], ['#downloadJpeg', 'jpg'], ['#downloadWebp', 'webp'], ['#downloadSvg', 'svg']]) {
    test(`${ext.toUpperCase()} downloads and reads back`, async ({ page, browserName }, testInfo) => {
      if (ext === 'jpg' || ext === 'webp') test.slow(); // image encoding is slow in Firefox under load
      const payload = await styledEmail(page);
      const file = testInfo.outputPath(`c.${ext}`);
      if (ext === 'webp' && browserName === 'firefox') {
        // Playwright's Firefox never reports a download for WebP, and can hang
        // when one starts. So the page's download link is recorded instead of
        // followed, and the file it would save is read from there.
        testInfo.annotations.push({ type: 'webp-download', description: 'Firefox: read from the download link; Playwright’s Firefox doesn’t report WebP downloads' });
        await page.evaluate(() => {
          // The blob the download link points to. Not simply the last blob made:
          // the scan check can start its worker (from a script blob) just after.
          const blobs = new Map();
          const make = URL.createObjectURL;
          URL.createObjectURL = (blob) => { const url = make.call(URL, blob); blobs.set(url, blob); return url; };
          const click = HTMLAnchorElement.prototype.click;
          HTMLAnchorElement.prototype.click = function () {
            if (!this.download) return click.call(this);
            window.__lastName = this.download; // recorded, not followed
            window.__lastBlob = blobs.get(this.href);
            return undefined;
          };
        });
        await page.evaluate(() => {
          window.__statuses = [];
          new MutationObserver(() => window.__statuses.push(document.getElementById('actionStatus').textContent))
            .observe(document.getElementById('actionStatus'), { childList: true, characterData: true, subtree: true });
        });
        await page.locator(button).click();
        await expect.poll(() => page.evaluate(() => window.__statuses.filter(Boolean)), { timeout: 15000 }).toEqual(['WebP downloaded']);
        const { name, type, b64 } = await page.evaluate(async () => {
          const bytes = new Uint8Array(await window.__lastBlob.arrayBuffer());
          let s = '';
          bytes.forEach((v) => { s += String.fromCharCode(v); });
          return { name: window.__lastName, type: window.__lastBlob.type, b64: btoa(s) };
        });
        expect(name).toBe('qr-email-name@example.com.webp');
        expect(type).toBe('image/webp');
        const bytes = Buffer.from(b64, 'base64');
        expect([bytes.toString('latin1', 0, 4), bytes.toString('latin1', 8, 12)]).toEqual(['RIFF', 'WEBP']);
        fs.writeFileSync(file, bytes);
      } else {
        expect((await saveDownload(page, button, file)).suggestedFilename()).toBe(`qr-email-name@example.com.${ext}`);
      }
      if (ext === 'png') expect(await decodePngFile(file)).toEqual({ jsqr: payload, zxing: payload });
      else if (ext === 'svg') expect(await decodeSvgFile(file)).toEqual({ jsqr: payload, zxing: payload });
      else {
        const { result, width } = await decodeImageFile(file);
        expect(result).toEqual({ jsqr: payload, zxing: payload });
        expect(width).toBe(512);
      }
    });
  }

  test('PDF downloads as vector shapes with its caption, and reads back', async ({ page }, testInfo) => {
    const payload = await styledEmail(page);
    const pdf = testInfo.outputPath('c.pdf');
    const [dl] = await Promise.all([
      saveDownload(page, '#downloadPdf', pdf),
      expect(page.locator('#actionStatus')).toHaveText('PDF downloaded'),
    ]);
    expect(dl.suggestedFilename()).toBe('qr-email-name@example.com.pdf');
    const bytes = fs.readFileSync(pdf);
    expect(bytes.toString('latin1')).not.toContain('/Image'); // flat colors: vector shapes
    const info = await openPdf(bytes);
    expect(info.text).toBe('Write to us');
    expect(Math.round(info.width)).toBe(384); // 512 px at 96 per inch
    expect(await decodeBoth(await pdfToPixels(bytes, 700))).toEqual({ jsqr: payload, zxing: payload });
  });

  test('a transparent code becomes a JPEG on its background color; a gradient and logo PDF embeds an image', async ({ page }, testInfo) => {
    test.slow();
    await openApp(page);
    await fillSample(page, 'text');
    const payload = SAMPLES.text.payload;
    await setValue(page, '#bgColor', '#f0f0f0');
    await page.getByRole('checkbox', { name: 'Transparent background' }).check();
    const jpg = testInfo.outputPath('t.jpg');
    await saveDownload(page, '#downloadJpeg', jpg);
    const { result, pixel } = await decodeImageFile(jpg);
    expect(result).toEqual({ jsqr: payload, zxing: payload });
    pixel.forEach((v) => expect(Math.abs(v - 0xf0)).toBeLessThan(6));

    await page.getByRole('checkbox', { name: 'Transparent background' }).uncheck();
    await page.locator('label[for="fill-radial"]').click();
    const logo = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 40;
      c.getContext('2d').fillRect(0, 0, 40, 40);
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.locator('#logoFile').setInputFiles({ name: 'l.png', mimeType: 'image/png', buffer: Buffer.from(logo, 'base64') });
    await expect(page.locator('#logoOptions')).toBeVisible();
    const pdf = testInfo.outputPath('g.pdf');
    await saveDownload(page, '#downloadPdf', pdf);
    const bytes = fs.readFileSync(pdf);
    expect(bytes.toString('latin1')).toMatch(/\/Subtype \/Image \/Width 1200 \/Height 1200/);
    expect(await decodeBoth(await pdfToPixels(bytes, 700))).toEqual({ jsqr: payload, zxing: payload });
  });
});

test.describe('print size', () => {
  test('a physical size and resolution set the pixels, the PNG’s resolution, the SVG’s size and the PDF’s page', async ({ page }, testInfo) => {
    test.slow();
    await openApp(page);
    await fillSample(page, 'wifi');
    const payload = SAMPLES.wifi.payload;
    await expect(page.locator('#printSizeFields')).toBeHidden();
    await expect(page.locator('#exportSizeNote')).toHaveText('512 × 512 px (the size above).');
    await page.locator('label[for="exportSize-print"]').click();
    await expect(page.locator('#printSizeFields')).toBeVisible();
    await expect(page.locator('#exportSizeNote')).toContainText('5 cm at 300 DPI: 591 × 591 px,');

    const png = testInfo.outputPath('p.png');
    await saveDownload(page, '#downloadPng', png);
    const buf = fs.readFileSync(png);
    const pixels = pngToPixels(buf);
    expect([pixels.width, pixels.height]).toEqual([591, 591]);
    const at = buf.indexOf('pHYs');
    expect(at).toBe(8 + 25 + 4); // right after IHDR
    expect([buf.readUInt32BE(at + 4), buf.readUInt32BE(at + 8), buf[at + 12]]).toEqual([11811, 11811, 1]);
    expect(await decodeBoth(pixels)).toEqual({ jsqr: payload, zxing: payload });

    const svg = testInfo.outputPath('p.svg');
    await saveDownload(page, '#downloadSvg', svg);
    expect(fs.readFileSync(svg, 'utf8')).toMatch(/<svg [^>]*width="5cm" height="5cm"/);

    await page.locator('#printUnit').selectOption('in');
    await page.locator('#printSize').fill('2');
    await page.locator('#printDpi').selectOption('600');
    await expect(page.locator('#exportSizeNote')).toContainText('2 in at 600 DPI: 1200 × 1200 px,');
    const pdf = testInfo.outputPath('p.pdf');
    await saveDownload(page, '#downloadPdf', pdf);
    const info = await openPdf(fs.readFileSync(pdf));
    expect([Math.round(info.width), Math.round(info.height)]).toEqual([144, 144]); // 2 inches
    expect(await decodeBoth(await pdfToPixels(fs.readFileSync(pdf), 700))).toEqual({ jsqr: payload, zxing: payload });
  });

  test('sizes too large, too small or too dense to print are flagged', async ({ page }) => {
    await openApp(page);
    await page.locator('#text-content').fill('x'.repeat(1500));
    await page.waitForTimeout(400);
    await page.locator('label[for="exportSize-print"]').click();
    await page.locator('#printSize').fill('100');
    await page.locator('#printUnit').selectOption('in');
    await expect(page.locator('#exportWarning')).toContainText('more than 4800 px');
    await expect(page.locator('#downloadPng')).toBeDisabled();
    await page.locator('#printSize').fill('0');
    await expect(page.locator('#exportWarning')).toHaveText('Enter a width greater than 0.');
    await page.locator('#printSize').fill('1');
    await page.locator('#printUnit').selectOption('cm');
    await expect(page.locator('#exportWarning')).toContainText('mm when printed this size, so some phones may not scan it');
    await expect(page.locator('#downloadPng')).toBeEnabled(); // advice only
  });
});

test('Copy SVG code puts the SVG on the clipboard', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium lets tests read the clipboard');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openApp(page, 'http');
  await fillSample(page, 'text');
  await page.locator('#copySvg').click();
  await expect(page.locator('#actionStatus')).toHaveText('SVG code copied');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\r?\n<svg /); // the Windows clipboard adds \r
});
