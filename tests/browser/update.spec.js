// Updates: a copy of the site is served, the app is opened, then a new
// version is "published" into the copy. The page says so with Reload and Not
// now, and never reloads by itself. Reload brings back Create mode's code and
// style, but never the WiFi password: no storage write ever holds it, and
// the page asks for it again. The old version's cache is deleted.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { startServer } = require('./server.js');
const build = require('../../tools/build-sw.js');

// These tests are about the service worker, so they let it run (it's blocked
// by default; see playwright.config.js).
test.use({ serviceWorkers: 'allow' });
test.beforeEach(() => { test.slow(); });

const PASSWORD = 'correct-horse-9';

let dir;
let site;
test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-qr-update-'));
  for (const f of build.files().concat(['sw.js'])) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(build.ROOT, f), path.join(dir, f));
  }
  site = await startServer({ root: dir });
});
test.afterEach(async () => {
  await site.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Record every localStorage and sessionStorage write, across reloads. */
async function recordStorage(page) {
  const writes = [];
  await page.exposeFunction('__storageWrite', (area, key, value) => { writes.push({ area, key, value }); });
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      window.__storageWrite(this === window.sessionStorage ? 'session' : 'local', key, String(value));
      return set.call(this, key, value);
    };
  });
  return writes;
}

async function open(page) {
  await page.goto(site.url + 'index.html');
  await expect(page.locator('#eclDesc')).not.toBeEmpty();
}

async function wifiCode(page) {
  await page.locator('#tab-wifi').click();
  await page.locator('#wifi-ssid').fill('Office 😀');
  await page.locator('#wifi-password').fill(PASSWORD);
  await page.locator('label[for="modules-dots"]').click();
  await page.locator('#fgColor').evaluate((el) => { el.value = '#1a3d7c'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(400);
}

/** Publish a new version into the copy, and have the page look for it. */
async function publish(page) {
  fs.appendFileSync(path.join(dir, 'assets/js/theme.js'), '\n// a new version\n');
  expect(build.writeBlock(dir)).toBe(true);
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
}

const cacheNames = (page) => page.evaluate(() => caches.keys());

test('a new version is offered and never loads by itself; Reload keeps the code but never the WiFi password', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const writes = await recordStorage(page);
  await open(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
  await expect(page.locator('#updateBar')).toBeHidden(); // nothing on the first visit
  const oldCaches = await cacheNames(page);

  await wifiCode(page);
  await page.evaluate(() => { window.__samePage = true; });
  await publish(page);
  const bar = page.getByRole('status').filter({ hasText: 'A new version is available.' });
  await expect(bar).toBeVisible({ timeout: 30000 });
  await expect(bar.getByRole('button', { name: 'Reload' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Not now' })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__samePage)).toBe(true); // nothing reloaded by itself
  expect(await page.locator('#wifi-password').inputValue()).toBe(PASSWORD);

  // Not now: the bar goes, focus goes back, and the code stays as it was.
  await page.locator('#wifi-ssid').focus();
  await bar.getByRole('button', { name: 'Not now' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#updateBar')).toBeHidden();
  await expect(page.locator('#wifi-ssid')).toBeFocused();
  expect(await page.evaluate(() => window.__samePage)).toBe(true);

  // Reload: the new version takes over and the page reloads once.
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => {
    document.getElementById('updateBar').hidden = false; // offered again, as on the next visit
    document.getElementById('updateReload').click();
  })]);
  await expect(page.locator('#eclDesc')).not.toBeEmpty();
  expect(await page.evaluate(() => window.__samePage)).toBeUndefined();
  await expect(page.locator('#wifi-ssid')).toHaveValue('Office 😀');
  await expect(page.locator('#wifi-password')).toHaveValue('');
  await expect(page.locator('#formMessage')).toHaveText('Type the WiFi password again.');
  await expect(page.locator('#wifi-password')).toBeFocused();
  await expect(page.locator('#modules-dots')).toBeChecked();
  await expect(page.locator('#fgColor')).toHaveValue('#1a3d7c');
  await expect(page.locator('#updateBar')).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.getItem('quickqr-reload-code'))).toBeNull();

  // Only the new version's cache is left.
  const newCaches = await cacheNames(page);
  expect(newCaches).toHaveLength(1);
  expect(oldCaches).not.toContain(newCaches[0]);

  // The code was kept for the reload, and no write ever held the password.
  expect(writes.some((w) => w.area === 'session' && w.key === 'quickqr-reload-code')).toBe(true);
  expect(writes.filter((w) => w.value.includes(PASSWORD))).toEqual([]);
  expect(errors).toEqual([]);
});

test('a code without a password comes back as it was, with no message; Read mode stays in Read mode', async ({ page }) => {
  await open(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
  await page.locator('#text-content').fill('https://example.com/kept');
  await page.locator('label[for="eyeFrame-circle"]').click();
  await page.waitForTimeout(400);
  await page.getByRole('radio', { name: 'Read' }).check();
  await publish(page);
  await expect(page.locator('#updateBar')).toBeVisible({ timeout: 30000 });
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Reload' }).click()]);
  await expect(page.locator('#eclDesc')).not.toBeEmpty();
  await expect(page.getByRole('radio', { name: 'Read' })).toBeChecked();
  await page.getByRole('radio', { name: 'Create' }).check();
  await expect(page.locator('#text-content')).toHaveValue('https://example.com/kept');
  await expect(page.locator('#eyeFrame-circle')).toBeChecked();
  await expect(page.locator('#formMessage')).toHaveText('');
});
