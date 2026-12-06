// Share links: the dialog, the WiFi password left out unless included (with
// its warning), opening a link in a fresh browser (preview, then asking),
// damaged links, the address on file://, and the share sheet.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp, newContext, decodeCanvas, FILE_URL } = require('./helpers.js');

// Every test here opens dialogs and pages in fresh browsers, which under a
// full parallel run can take Firefox over 30 seconds (a new page alone took 10).
test.beforeEach(() => { test.slow(); });

async function wifiCode(page) {
  await page.locator('#tab-wifi').click();
  await page.locator('#wifi-ssid').fill('Office 😀');
  await page.locator('#wifi-password').fill('correct-horse-9');
  await page.waitForTimeout(350);
}

async function linkFor(page, { includePassword = false } = {}) {
  await page.locator('#shareLink').click();
  await expect(page.getByRole('dialog', { name: 'Share a link to this code' })).toBeVisible();
  await expect(page.locator('#shareUrl')).toHaveValue(/#v1[zu]\./);
  if (includePassword) {
    // The new link takes a moment (it's compressed), so wait until it has replaced the old one.
    const before = await page.locator('#shareUrl').inputValue();
    await page.getByRole('checkbox', { name: 'Include password' }).check();
    await expect(page.locator('#shareUrl')).not.toHaveValue(before);
    await expect(page.locator('#shareUrl')).toHaveValue(/#v1[zu]\./);
  }
  const url = await page.locator('#shareUrl').inputValue();
  await page.getByRole('button', { name: 'Close' }).click();
  return url;
}

test.describe('the Share link dialog', () => {
  test('the privacy note shows the first time only; the password is left out unless included, with a warning', async ({ page }) => {
    await openApp(page);
    await wifiCode(page);
    await page.locator('#shareLink').click();
    await expect(page.locator('#sharePrivacy')).toBeVisible();
    await expect(page.locator('#sharePrivacy')).toHaveText('The code is stored in the link itself and never reaches a server. But anyone with the link can open it, and links can stay in chat history.');
    const box = page.getByRole('checkbox', { name: 'Include password' });
    await expect(box).not.toBeChecked();
    await expect(page.locator('#sharePasswordNote')).toHaveText('The password is left out of the link. People who open it type it themselves.');
    const without = await page.locator('#shareUrl').inputValue();
    await box.check();
    await expect(page.locator('#sharePasswordNote')).toHaveText('Anyone with the link can see the password.');
    await expect(page.locator('#shareUrl')).not.toHaveValue(without);
    await expect(page.locator('#shareLogoNote')).toBeHidden();
    await page.getByRole('button', { name: 'Close' }).click();

    await page.locator('#shareLink').click();
    await expect(page.locator('#sharePrivacy')).toBeHidden(); // only the first time
    await expect(box).not.toBeChecked(); // back to leaving it out
    await page.getByRole('button', { name: 'Close' }).click();
  });

  test('a code with a logo: the dialog says the logo isn’t included', async ({ page }) => {
    await openApp(page);
    await page.locator('#text-content').fill('https://example.com/logo');
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 40;
      c.getContext('2d').fillRect(0, 0, 40, 40);
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.locator('#logoFile').setInputFiles({ name: 'l.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.locator('#shareLink').click();
    await expect(page.locator('#shareLogoNote')).toHaveText('The logo isn’t included in the link.');
    await expect(page.locator('#sharePasswordField')).toBeHidden();
  });

  test('from a page opened from disk, links point to the online version', async ({ page }) => {
    await openApp(page, 'file');
    await page.locator('#text-content').fill('https://example.com/disk');
    await page.waitForTimeout(350);
    expect(await linkFor(page)).toMatch(/^https:\/\/xitas\.github\.io\/quick-qr\/#v1[zu]\./);
  });

  test('Copy link puts the link on the clipboard', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Only Chromium lets tests read the clipboard');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openApp(page);
    await page.locator('#text-content').fill('https://example.com/copy');
    await page.waitForTimeout(350);
    await page.locator('#shareLink').click();
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.locator('#shareStatus')).toHaveText('Link copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.locator('#shareUrl').inputValue());
  });
});

test.describe('opening a shared link', () => {
  test('in a fresh browser: a preview first, and the code and style only replace the current one when asked', async ({ page, browser }) => {
    await openApp(page);
    await page.locator('#text-content').fill('https://example.com/shared-😀');
    await page.locator('label[for="modules-dots"]').click();
    await page.locator('label[for="eyeFrame-circle"]').click();
    await page.locator('#fgColor').evaluate((el) => { el.value = '#1a3d7c'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(350);
    const url = await linkFor(page);

    const context = await newContext(browser);
    const fresh = await context.newPage();
    await openApp(fresh);
    await fresh.locator('#text-content').fill('my own code');
    await fresh.waitForTimeout(350);
    const hash = url.slice(url.indexOf('#'));
    await fresh.evaluate((h) => { location.hash = h; }, hash);
    const dialog = fresh.getByRole('dialog', { name: 'Open this shared code?' });
    await expect(dialog).toBeVisible();
    await expect(fresh.locator('#linkDetails')).toHaveText('TypeText / URLContentexample.com/shared-😀');
    // Keep my current code: nothing changes.
    await fresh.getByRole('button', { name: 'Keep my current code' }).click();
    await expect(fresh.locator('#text-content')).toHaveValue('my own code');

    // Open it from the link directly, in a new tab, as a person would.
    const tab = await context.newPage();
    await tab.goto(`/index.html${hash}`);
    await expect(tab.getByRole('dialog', { name: 'Open this shared code?' })).toBeVisible();
    await tab.getByRole('button', { name: 'Open this code' }).click();
    await expect(tab.locator('#text-content')).toHaveValue('https://example.com/shared-😀');
    await expect(tab.locator('#modules-dots')).toBeChecked();
    await expect(tab.locator('#eyeFrame-circle')).toBeChecked();
    await expect(tab.locator('#fgColor')).toHaveValue('#1a3d7c');
    await expect(tab.locator('#actionStatus')).toHaveText('Opened the shared code');
    expect(await decodeCanvas(tab)).toEqual({ jsqr: 'https://example.com/shared-😀', zxing: 'https://example.com/shared-😀' });
    // The link stays in the address until the code is edited.
    expect(tab.url()).toContain('#v1');
    await tab.locator('#text-content').fill('changed');
    await expect.poll(() => tab.url()).not.toContain('#');
    await context.close();
  });

  test('a WiFi link without the password asks for it; with the password it’s filled in', async ({ page, browser }) => {
    await openApp(page);
    await wifiCode(page);
    const without = await linkFor(page);
    const withPw = await linkFor(page, { includePassword: true });

    const context = await newContext(browser);
    const fresh = await context.newPage();
    await fresh.goto(`/index.html${without.slice(without.indexOf('#'))}`);
    await expect(fresh.locator('#linkDetails')).toContainText('PasswordNot included: you’ll type it');
    await fresh.getByRole('button', { name: 'Open this code' }).click();
    await expect(fresh.locator('#wifi-ssid')).toHaveValue('Office 😀');
    await expect(fresh.locator('#wifi-password')).toHaveValue('');
    await expect(fresh.locator('#formMessage')).toHaveText('The password wasn’t saved. Type it again.');

    await fresh.goto(`/index.html${withPw.slice(withPw.indexOf('#'))}`);
    await expect(fresh.locator('#linkDetails')).toContainText('PasswordIncluded in the link');
    await fresh.getByRole('button', { name: 'Open this code' }).click();
    await expect(fresh.locator('#wifi-password')).toHaveValue('correct-horse-9');
    await context.close();
  });

  test('a damaged or cut-off link says so and changes nothing', async ({ page }) => {
    await openApp(page);
    await page.locator('#text-content').fill('https://example.com/real');
    await page.waitForTimeout(350);
    const url = await linkFor(page);
    const hash = url.slice(url.indexOf('#'));
    for (const bad of [hash.slice(0, -6), hash.replace(/\.(.)/, '.Z'), '#v1z.00000000.AAAA', '#v1u.zz.!!']) {
      await page.goto(`/index.html${bad}`);
      await expect(page.locator('#linkStatus')).toHaveText('This link seems to be incomplete. Nothing was changed.');
      await expect(page.getByRole('dialog', { name: 'Open this shared code?' })).toBeHidden();
    }
    // A page without a link shows nothing.
    await page.goto('/index.html');
    await expect(page.locator('#linkStatus')).toBeHidden();
  });

  test('a link with hostile values: defaults are used, and text never becomes HTML', async ({ page }) => {
    const dialogs = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await openApp(page);
    const hash = await page.evaluate(async () => {
      const data = { t: 'text', f: { content: '<img src=x onerror=alert(1)>' }, c: ['javascript:alert(2)', 7], s: -1, e: 'X', y: { modules: '<b>' } };
      const json = new TextEncoder().encode(JSON.stringify(data));
      return `#v1u.${Exporter.crc32(json).toString(16).padStart(8, '0')}.${ShareLink.toBase64url(json)}`;
    });
    await page.goto(`/index.html${hash}`);
    await expect(page.locator('#linkDetails img')).toHaveCount(0);
    await expect(page.locator('#linkDetails')).toContainText('<img src=x onerror=alert(1)>');
    await page.getByRole('button', { name: 'Open this code' }).click();
    await expect(page.locator('#fgColor')).toHaveValue('#000000');
    await expect(page.locator('#modules-square')).toBeChecked();
    await page.waitForTimeout(300);
    expect(dialogs).toEqual([]);
  });
});

test.describe('the share sheet', () => {
  test('where the browser has one: Share… sends the link, Share image sends the PNG', async ({ page }) => {
    await page.addInitScript(() => {
      window.__shared = [];
      navigator.share = async (data) => { window.__shared.push({ url: data.url, files: (data.files || []).map((f) => [f.name, f.type, f.size]) }); };
      navigator.canShare = (data) => !!(data && data.files);
    });
    await openApp(page);
    await page.locator('#text-content').fill('https://example.com/sheet');
    await page.waitForTimeout(350);
    await page.locator('#shareLink').click();
    await page.getByRole('button', { name: 'Share…' }).click();
    await expect(page.locator('#shareStatus')).toHaveText('Shared');
    await page.getByRole('button', { name: 'Share image' }).click();
    // The PNG is made first, which takes a moment under load.
    await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(2);
    const shared = await page.evaluate(() => window.__shared);
    expect(shared[0].url).toMatch(/#v1[zu]\./);
    expect(shared[1].files[0].slice(0, 2)).toEqual(['qr-code.png', 'image/png']);
    expect(shared[1].files[0][2]).toBeGreaterThan(100);
  });

  test('without one, those buttons aren’t shown', async ({ page }) => {
    await page.addInitScript(() => { delete Navigator.prototype.share; delete Navigator.prototype.canShare; });
    await openApp(page);
    await page.locator('#text-content').fill('https://example.com/no-sheet');
    await page.waitForTimeout(350);
    await page.locator('#shareLink').click();
    await expect(page.getByRole('button', { name: 'Share…' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Share image' })).toBeHidden();
  });
});

void FILE_URL;
