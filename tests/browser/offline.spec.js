// Offline use over the local server: after one visit, the service worker has
// kept the app's files, so with the connection off and the page reloaded,
// every feature still works: Create (every type, styles, logos, the scan
// check, every export), Read mode with images, Batch with its worker, the
// WiFi card, Saved, Recent and share links. (The camera offline is in
// offline-camera.spec.js, which runs with a fake camera.)
// The cache only ever holds the app's own files, whatever the user does.
// From file:// there is no service worker, and no console errors.
'use strict';

const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { unzipSync } = require('fflate');
const { openApp, fillSample, decodeCanvas, decodePngFile, decodeSvgFile, saveDownload, SAMPLES } = require('./helpers.js');
const { pngToPixels, decodeBoth } = require('../helpers/pixels.js');
const build = require('../../tools/build-sw.js');

// Each test installs the service worker and reloads offline, which can take
// Firefox a while under a full parallel run.
// These tests are about the service worker, so they let it run (it's blocked
// by default; see playwright.config.js).
test.use({ serviceWorkers: 'allow' });
test.beforeEach(() => { test.slow(); });

// While offline, the browser itself may log a file it couldn't fetch; that's expected.
const OFFLINE_FETCH = /Failed to load resource|NS_ERROR_OFFLINE|ERR_INTERNET_DISCONNECTED/;

/** Open the app, wait for the service worker to take over, go offline and reload. */
async function openOffline(page, context) {
  const { errors, external } = await openApp(page);
  await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#eclDesc')).not.toBeEmpty();
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  return { errors, external };
}

/** The addresses kept in the app's caches, as paths relative to the site. */
const cached = (page) => page.evaluate(async () => {
  const out = [];
  for (const name of await caches.keys()) {
    for (const req of await (await caches.open(name)).keys()) out.push(new URL(req.url).pathname.slice(1));
  }
  return { names: await caches.keys(), files: out.sort() };
});

async function expectOnlyAppFiles(page) {
  const { names, files } = await cached(page);
  expect(names).toEqual([expect.stringMatching(/^quick-qr-[0-9a-f]{12}$/)]);
  expect(files).toEqual(build.files().slice().sort());
}

const settled = (page) => expect(page.locator('#scanCheck')).not.toHaveAttribute('aria-busy', 'true', { timeout: 15000 });

function logoPng(page) {
  return page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    x.fillStyle = '#333';
    x.fillRect(0, 0, 64, 64);
    return c.toDataURL('image/png').split(',')[1];
  });
}

test('offline: every type, styles, a logo, the scan check and every export format', async ({ page, context, browserName }, testInfo) => {
  const { errors, external } = await openOffline(page, context);

  for (const type of Object.keys(SAMPLES)) {
    await fillSample(page, type);
    expect(await decodeCanvas(page), type).toEqual({ jsqr: SAMPLES[type].payload, zxing: SAMPLES[type].payload });
  }

  await page.locator('#tab-text').click();
  await page.locator('#text-content').fill('https://example.com/offline');
  await page.locator('label[for="modules-dots"]').click();
  await page.locator('label[for="eyeFrame-circle"]').click();
  await page.locator('#logoFile').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(await logoPng(page), 'base64') });
  await page.waitForTimeout(400);
  await settled(page);
  await expect(page.locator('#scanCheck')).toHaveText('Scans correctly');
  expect(await decodeCanvas(page)).toEqual({ jsqr: 'https://example.com/offline', zxing: 'https://example.com/offline' });

  for (const [button, ext] of [['#downloadPng', 'png'], ['#downloadJpeg', 'jpg'], ['#downloadSvg', 'svg'], ['#downloadPdf', 'pdf'], ['#downloadWebp', 'webp']]) {
    const file = testInfo.outputPath(`offline.${ext}`);
    if (ext === 'webp' && browserName === 'firefox') {
      // Playwright's Firefox never reports a WebP download (see export.spec.js):
      // record the page's download link instead of following it.
      await page.evaluate(() => {
        const make = URL.createObjectURL;
        URL.createObjectURL = (blob) => { window.__lastBlob = blob; return make.call(URL, blob); };
        HTMLAnchorElement.prototype.click = function () { window.__lastName = this.download; };
      });
      await page.locator(button).click();
      await expect.poll(() => page.evaluate(() => window.__lastName || '')).toMatch(/\.webp$/);
      expect(await page.evaluate(() => [window.__lastBlob.type, window.__lastBlob.size > 200])).toEqual(['image/webp', true]);
      continue;
    }
    await saveDownload(page, button, file);
    expect(fs.statSync(file).size, ext).toBeGreaterThan(200);
  }
  expect(await decodePngFile(testInfo.outputPath('offline.png'))).toEqual({ jsqr: 'https://example.com/offline', zxing: 'https://example.com/offline' });
  expect(await decodeSvgFile(testInfo.outputPath('offline.svg'))).toEqual({ jsqr: 'https://example.com/offline', zxing: 'https://example.com/offline' });
  expect(fs.readFileSync(testInfo.outputPath('offline.pdf')).subarray(0, 5).toString()).toBe('%PDF-');

  await expectOnlyAppFiles(page);
  expect(errors.filter((e) => !OFFLINE_FETCH.test(e))).toEqual([]);
  expect(external).toEqual([]);
});

test('offline: Read mode with an image, Batch with its worker, and the WiFi card', async ({ page, context }, testInfo) => {
  const { errors } = await openOffline(page, context);

  // Read an image.
  await page.getByRole('radio', { name: 'Read' }).check();
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    Render.drawToCanvas(c, Render.createQr('WIFI:T:WPA;S:Offline;P:secret-99;;', 'M'), 360, '#000000', '#ffffff');
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#readFile').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.locator('#readStatus')).toHaveText(/QR code found/);
  await expect(page.locator('#readRaw')).toContainText('S:Offline');

  // Batch: the ZIP is made in the worker, whose scripts come from the cache.
  await page.getByRole('radio', { name: 'Batch' }).check();
  await page.locator('#batchText').fill('url,name\nhttps://example.com/a,first\nhttps://example.com/b,second\n');
  await expect(page.locator('#batchSetup')).toBeVisible();
  const zipPath = testInfo.outputPath('batch.zip');
  await saveDownload(page, '#batchZip', zipPath);
  await expect(page.locator('#batchStatus')).toHaveText(/^ZIP downloaded: 2 codes/);
  await expect(page.locator('#batchStatus')).toHaveAttribute('data-engine', 'worker');
  const files = unzipSync(new Uint8Array(fs.readFileSync(zipPath)));
  expect(Object.keys(files).sort()).toEqual(['qr-text-example.com-a.png', 'qr-text-example.com-b.png']);
  expect(await decodeBoth(pngToPixels(Buffer.from(files['qr-text-example.com-a.png'])))).toEqual({ jsqr: 'https://example.com/a', zxing: 'https://example.com/a' });

  // The WiFi card.
  await page.getByRole('radio', { name: 'Create' }).check();
  await page.locator('#tab-wifi').click();
  await page.locator('#wifi-ssid').fill('Offline café');
  await page.locator('#wifi-password').fill('secret-99');
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await page.getByRole('button', { name: 'Print WiFi card' }).click();
  await expect(page.getByRole('dialog', { name: 'Print a WiFi card' })).toBeVisible();
  await expect(page.locator('#cardPreview .wifi-card-ssid')).toHaveText('Offline café');
  await page.getByRole('dialog', { name: 'Print a WiFi card' }).getByRole('button', { name: 'Print', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__printed)).toBe(1);

  await expectOnlyAppFiles(page);
  expect(errors.filter((e) => !OFFLINE_FETCH.test(e))).toEqual([]);
});

test('offline: Saved, Recent and share links still work, and none of it is cached', async ({ page, context }) => {
  const { errors } = await openOffline(page, context);

  await page.locator('#text-content').fill('https://example.com/kept-offline');
  await page.waitForTimeout(2000); // Recent saves after a pause
  await page.locator('#saveCode').click();
  await page.locator('#codeName').fill('Offline code');
  await page.locator('#nameDialogOk').click();
  await expect(page.locator('#savedList')).toContainText('Offline code');
  await page.locator('#shareLink').click();
  await expect(page.locator('#shareUrl')).toHaveValue(/#v1[zu]\./);
  const url = await page.locator('#shareUrl').inputValue();
  await page.getByRole('button', { name: 'Close' }).click();

  // Reload, still offline: Saved and Recent come back.
  await page.reload();
  await expect(page.locator('#eclDesc')).not.toBeEmpty();
  await expect(page.locator('#savedList')).toContainText('Offline code');
  await expect(page.locator('#historyList button').first()).toContainText('example.com/kept-offline');
  await page.locator('#savedList').getByRole('button', { name: /^Open/ }).first().click();
  await expect(page.locator('#text-content')).toHaveValue('https://example.com/kept-offline');

  // The share link opens offline, in a new tab.
  const tab = await context.newPage();
  await tab.goto(`/index.html${url.slice(url.indexOf('#'))}`);
  await expect(tab.getByRole('dialog', { name: 'Open this shared code?' })).toBeVisible();
  await tab.getByRole('button', { name: 'Open this code' }).click();
  await expect(tab.locator('#text-content')).toHaveValue('https://example.com/kept-offline');

  // The cache holds only the app's files: no codes, links or pictures.
  await expectOnlyAppFiles(page);
  expect(errors.filter((e) => !OFFLINE_FETCH.test(e))).toEqual([]);
});

test('from file:// there is no service worker, and no console errors', async ({ page }) => {
  const { errors, external } = await openApp(page, 'file');
  await page.locator('#text-content').fill('https://example.com/disk');
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => {
    try {
      return !!(navigator.serviceWorker && navigator.serviceWorker.controller);
    } catch {
      return false;
    }
  })).toBe(false);
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});
