// Installing the app (over the local server): Chrome reports it installable,
// the Install app button (and the iPhone tip), the manifest's shortcuts, and
// files opened with the installed app through launchQueue: an image goes to
// Read mode, a .csv file to Batch and a library .json file to Import, each
// through the same checks as an upload. From file:// there is no manifest,
// no Install app and no console errors.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp } = require('./helpers.js');
const { recordStreams, fakeCamera, allTracksStopped } = require('./camera-tools.js');

// These tests are about the service worker, so they let it run (it's blocked
// by default; see playwright.config.js).
test.use({ serviceWorkers: 'allow' });
test.beforeEach(() => { test.slow(); });

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** Stand in for the browser's launchQueue: the test hands launches to the page's consumer, as Chrome would. */
function fakeLaunchQueue() {
  Object.defineProperty(window, 'launchQueue', { configurable: true, value: { setConsumer(fn) { window.__launchConsumer = fn; } } });
}

/** Open a file with the "installed app". */
const launchFile = (page, name, type, buffer) => page.evaluate(([n, t, b64]) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const file = new File([bytes], n, { type: t });
  window.__launchConsumer({ files: [{ kind: 'file', name: n, getFile: async () => file }] });
}, [name, type, Buffer.from(buffer).toString('base64')]);

async function openWithLaunchQueue(page) {
  await page.addInitScript(fakeLaunchQueue);
  const info = await openApp(page);
  await page.waitForFunction(() => typeof window.__launchConsumer === 'function');
  return info;
}

test.describe('installing', () => {
  test('Chrome reports the app as installable, with its manifest read without errors', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Chrome’s installability check');
    const { errors } = await openApp(page);
    const cdp = await context.newCDPSession(page);
    const manifest = await cdp.send('Page.getAppManifest');
    expect(manifest.url).toMatch(/\/manifest\.webmanifest$/);
    expect(manifest.errors).toEqual([]);
    // Chrome checks the manifest, the icons and the service worker; it can take a moment.
    let result;
    for (let i = 0; i < 40; i++) {
      result = await cdp.send('Page.getInstallabilityErrors');
      if (!result.installabilityErrors.length) break;
      await page.waitForTimeout(250);
    }
    expect(result.installabilityErrors).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('Install app appears when the browser offers it, and goes once installed', async ({ page }) => {
    const { errors } = await openApp(page);
    const button = page.getByRole('button', { name: 'Install app' });
    await expect(button).toBeHidden(); // until the browser offers it
    const prevented = await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = () => { window.__prompted = true; };
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
    expect(prevented).toBe(true); // the page's own button instead of the banner
    await expect(button).toBeVisible();
    await button.focus();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => window.__prompted)).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(button).toBeHidden();
    await expect(page.locator('#installNote')).toHaveText('Quick QR is installed.');
    expect(errors).toEqual([]);
  });

  test('installed (standalone), there is no Install app', async ({ page }) => {
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q) => (/display-mode:\s*standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : real(q));
    });
    await openApp(page);
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = () => {};
      e.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(e);
    });
    await expect(page.getByRole('button', { name: 'Install app' })).toBeHidden();
  });

  test('on iPhone and iPad, Install app says how: Share, then Add to Home Screen', async ({ browser }) => {
    const context = await browser.newContext({ userAgent: IPHONE, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await openApp(page);
    await page.getByRole('button', { name: 'Install app' }).click();
    await expect(page.locator('#installNote')).toHaveText('Tap Share, then Add to Home Screen.');
    await context.close();
  });

  test('from file:// there is no manifest, no Install app, and no console errors', async ({ browser }) => {
    const context = await browser.newContext({ userAgent: IPHONE });
    const page = await context.newPage();
    const { errors, external } = await openApp(page, 'file');
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Install app' })).toBeHidden();
    await page.waitForTimeout(500);
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
    await context.close();
  });
});

test.describe('shortcuts', () => {
  test('Scan a QR code opens Read mode with the camera, and reading a code releases it', async ({ page }) => {
    await page.addInitScript(recordStreams);
    await page.addInitScript(fakeCamera, { payload: 'https://example.com/scanned' });
    await page.goto('/index.html?action=scan');
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'read');
    await expect(page.getByRole('radio', { name: 'Read' })).toBeChecked();
    await expect(page.locator('#readRaw')).toHaveText('https://example.com/scanned', { timeout: 20000 });
    expect(await allTracksStopped(page)).toBe(true);
    // The shortcut is dropped from the address, so a reload doesn't start the camera again.
    expect(new URL(page.url()).search).toBe('');
  });

  test('New WiFi code opens Create mode on the WiFi tab, ready to type', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('quickqr-mode', 'read'));
    await page.goto('/index.html?action=wifi');
    await expect(page.getByRole('radio', { name: 'Create' })).toBeChecked();
    await expect(page.locator('#tab-wifi')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#wifi-ssid')).toBeFocused();
    expect(new URL(page.url()).search).toBe('');
  });

  test('a shortcut used while the app is open (launchQueue) switches mode; an unknown one does nothing', async ({ page }) => {
    await openWithLaunchQueue(page);
    await page.evaluate(() => window.__launchConsumer({ files: [], targetURL: `${location.origin}/index.html?action=wifi` }));
    await expect(page.locator('#tab-wifi')).toHaveAttribute('aria-selected', 'true');
    await page.evaluate(() => window.__launchConsumer({ files: [], targetURL: `${location.origin}/index.html?action=format-disk` }));
    await expect(page.getByRole('radio', { name: 'Create' })).toBeChecked();
  });
});

test.describe('opening files with the installed app', () => {
  test('an image opens in Read mode and is read like an upload', async ({ page }) => {
    const { errors } = await openWithLaunchQueue(page);
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      Render.drawToCanvas(c, Render.createQr('https://example.com/opened', 'M'), 360, '#000000', '#ffffff');
      return c.toDataURL('image/png').split(',')[1];
    });
    await launchFile(page, 'code.png', 'image/png', Buffer.from(png, 'base64'));
    await expect(page.getByRole('radio', { name: 'Read' })).toBeChecked();
    await expect(page.locator('#readRaw')).toHaveText('https://example.com/opened');
    // Not really an image: the same message as an upload.
    await launchFile(page, 'broken.png', 'image/png', Buffer.from('not an image'));
    await expect(page.locator('#readStatus')).toHaveText('Couldn’t open that image. Try a PNG or JPEG.');
    expect(errors).toEqual([]);
  });

  test('a .csv file opens in Batch, with the same checks as an upload', async ({ page }) => {
    await openWithLaunchQueue(page);
    await launchFile(page, 'codes.csv', 'text/csv', 'url\nhttps://example.com/1\nhttps://example.com/2\n');
    await expect(page.getByRole('radio', { name: 'Batch' })).toBeChecked();
    await expect(page.locator('#batchStatus')).toHaveText('Read 2 rows, separated by commas.');
    await expect(page.locator('#batchTable tbody tr')).toHaveCount(2);
    // Too big: refused, as an upload is.
    await launchFile(page, 'huge.csv', 'text/csv', 'url\n' + 'x'.repeat(5 * 1024 * 1024 + 10));
    await expect(page.locator('#batchStatus')).toHaveText('That file is over 5 MB. Use a smaller CSV file.');
  });

  test('a library .json file goes to Import: valid codes are added, invalid ones skipped and counted', async ({ page }) => {
    const dialogs = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await openWithLaunchQueue(page);
    const json = await page.evaluate(() => {
      const good = Library.make({ type: 'text', fields: { content: 'https://example.com/from-file' }, fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M', style: {} }, { name: '<img src=x onerror=alert(1)>' });
      const doc = JSON.parse(Library.exportJson([good]));
      doc.codes.push({ ...doc.codes[0], id: 'bad1', type: 'nope' });
      return JSON.stringify(doc);
    });
    await launchFile(page, 'quick-qr-library.json', 'application/json', json);
    await expect(page.getByRole('radio', { name: 'Create' })).toBeChecked();
    await expect(page.locator('#savedNote')).toHaveText('Imported 1 code. Skipped 1 that wasn’t valid.');
    await expect(page.locator('#savedList')).toContainText('<img src=x onerror=alert(1)>');
    await expect(page.locator('#savedList img[src="x"]')).toHaveCount(0);
    // Not a library: explained, nothing added.
    await launchFile(page, 'other.json', 'application/json', '{"hello": 1}');
    await expect(page.locator('#savedNote')).toHaveText('That file isn’t a Quick QR library.');
    await page.waitForTimeout(300);
    expect(dialogs).toEqual([]);
  });

  test('any other file is refused with a clear message, and nothing changes', async ({ page }) => {
    await openWithLaunchQueue(page);
    await page.locator('#text-content').fill('my code');
    await launchFile(page, 'logo.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    await expect(page.locator('#installNote')).toHaveText('Quick QR can’t open that file. Open an image of a QR code, a .csv file or a Quick QR library (.json).');
    await expect(page.locator('#text-content')).toHaveValue('my code');
  });
});
