// Fixes for the bugs recorded in the previous step, plus the features that
// came with them (theme switch, password option, density warning, capacity meter).
'use strict';

const { test, expect } = require('@playwright/test');
const { PNG } = require('pngjs');
const { Render } = require('../helpers/app.js');
const { fakeCanvas, pngToPixels, decodeBoth } = require('../helpers/pixels.js');
const { openApp, newContext, fillSample, readHistory, decodeCanvas, SAMPLES } = require('./helpers.js');

const PASSWORD = 'pa:ss\\word"1'; // SAMPLES.wifi's password

// A PNG data URL of a real QR code, like the thumbnails the app saves.
function thumbnail(payload) {
  const canvas = fakeCanvas();
  Render.drawToCanvas(canvas, Render.createQr(payload, 'M'), 128, '#000000', '#ffffff');
  const png = new PNG({ width: 128, height: 128 });
  png.data = Buffer.from(canvas.data);
  return 'data:image/png;base64,' + PNG.sync.write(png).toString('base64');
}

// A WiFi entry exactly as the original version saved it: password in the
// fields, in the duplicate key, and encoded in the thumbnail.
function oldWifiEntry() {
  const payload = 'WIFI:T:WPA;S:Office;P:correct-horse-9;;';
  return {
    id: 'old1',
    key: JSON.stringify(['wifi', payload, '#000000', '#ffffff', 512, 'M']),
    type: 'wifi',
    fields: { ssid: 'Office', security: 'WPA', password: 'correct-horse-9', hidden: false },
    fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M',
    summary: 'Office',
    thumb: thumbnail(payload),
  };
}

const seedHistory = (page, list) => page.addInitScript((v) => {
  if (!sessionStorage.getItem('seeded')) {
    localStorage.setItem('quickqr-history', v);
    sessionStorage.setItem('seeded', '1');
  }
}, JSON.stringify(list));

const decodeDataUrl = (url) => decodeBoth(pngToPixels(Buffer.from(url.split(',')[1], 'base64')));
const rawHistory = (page) => page.evaluate(() => localStorage.getItem('quickqr-history') || '');

test.describe('theme switch: System / Light / Dark (fixed bug 2)', () => {
  const html = (page) => page.locator('html');
  const meta = (page, name) => page.locator(`meta[name="${name}"]`);
  const cssBg = (page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());

  test('three labelled choices with System as the default', async ({ page }) => {
    await openApp(page);
    const group = page.getByRole('group', { name: 'Color theme' });
    await expect(group.getByRole('radio')).toHaveCount(3);
    await expect(page.getByRole('radio', { name: 'System theme (follows your device setting)' })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Light theme' })).not.toBeChecked();
    await expect(page.getByRole('radio', { name: 'Dark theme' })).not.toBeChecked();
    await expect(html(page)).toHaveAttribute('data-theme-choice', 'system');
    expect(await page.evaluate(() => localStorage.getItem('quickqr-theme'))).toBeNull();
  });

  test('System follows a live change of the device setting', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page);
    await expect(html(page)).toHaveAttribute('data-theme', 'light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    await expect(meta(page, 'color-scheme')).toHaveAttribute('content', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(html(page)).toHaveAttribute('data-theme', 'light');
    await expect(meta(page, 'color-scheme')).toHaveAttribute('content', 'light');
  });

  test('Light and Dark override the device setting, and System goes back to following it', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openApp(page);
    await page.getByRole('radio', { name: 'Light theme' }).check();
    await expect(html(page)).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('quickqr-theme'))).toBe('light');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html(page)).toHaveAttribute('data-theme', 'light'); // ignores the device

    await page.getByRole('radio', { name: /System theme/ }).check();
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('quickqr-theme'))).toBeNull();
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(html(page)).toHaveAttribute('data-theme', 'light');
  });

  test('a choice saved by the old version (quickqr-theme) still works', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.addInitScript(() => { if (!sessionStorage.getItem('s')) { localStorage.setItem('quickqr-theme', 'dark'); sessionStorage.setItem('s', '1'); } });
    await openApp(page);
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('radio', { name: 'Dark theme' })).toBeChecked();
  });

  test('works with the keyboard', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page);
    await page.getByRole('radio', { name: /System theme/ }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Light theme' })).toBeChecked();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Dark theme' })).toBeChecked();
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  });

  test('color-scheme and theme-color follow the active theme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page);
    for (const theme of ['light', 'dark', 'light']) {
      await page.getByRole('radio', { name: theme === 'light' ? 'Light theme' : 'Dark theme' }).check();
      await expect(meta(page, 'color-scheme')).toHaveAttribute('content', theme);
      // theme-color must match the page background of that theme.
      await expect(meta(page, 'theme-color')).toHaveAttribute('content', await cssBg(page));
    }
  });
});

test.describe('WiFi passwords in history (fixed bug 1)', () => {
  test('by default the password is not saved anywhere, not even in the thumbnail', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'wifi');
    await expect.poll(() => readHistory(page), { timeout: 5000 }).toHaveLength(1);
    const raw = await rawHistory(page);
    expect(raw).not.toContain('pa:ss');
    expect(raw).not.toContain('pa\\\\:ss');
    const [entry] = await readHistory(page);
    expect(entry.fields).toEqual({ ssid: 'Cafe;Net', security: 'WPA', hidden: false });
    const thumb = await decodeDataUrl(entry.thumb);
    expect(thumb.zxing).toBe('WIFI:T:WPA;S:Cafe\\;Net;;');
    // The preview itself still contains the password, of course.
    expect((await decodeCanvas(page)).zxing).toBe(SAMPLES.wifi.payload);
  });

  test('the option is off by default and explained in one line', async ({ page }) => {
    await openApp(page);
    await page.locator('#tab-wifi').click();
    const option = page.getByRole('checkbox', { name: 'Remember WiFi passwords in history' });
    await expect(option).not.toBeChecked();
    await expect(option).toHaveAccessibleDescription('Off by default: history keeps the network name but not the password.');
  });

  test('turning the option on saves the password; turning it off removes it again', async ({ page }) => {
    await openApp(page);
    await page.locator('#tab-wifi').click();
    const option = page.getByRole('checkbox', { name: 'Remember WiFi passwords in history' });
    await option.check();
    expect(await page.evaluate(() => localStorage.getItem('quickqr-remember-wifi-passwords'))).toBe('1');
    await fillSample(page, 'wifi');
    await expect.poll(rawHistory.bind(null, page), { timeout: 5000 }).toContain('pa:ss');
    const [kept] = await readHistory(page);
    expect(kept.fields.password).toBe(PASSWORD);

    await option.uncheck();
    await expect(page.locator('#actionStatus')).toHaveText('Saved WiFi passwords were removed from history');
    expect(await rawHistory(page)).not.toContain('pa:ss');
    expect(await page.evaluate(() => localStorage.getItem('quickqr-remember-wifi-passwords'))).toBeNull();
  });

  test('loading an entry without its password fills the rest and asks for it', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'wifi');
    await expect.poll(() => readHistory(page), { timeout: 5000 }).toHaveLength(1);
    await page.reload();
    await page.locator('#historyList button').first().click();
    await expect(page.locator('#tab-wifi')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#wifi-ssid')).toHaveValue('Cafe;Net');
    await expect(page.locator('#wifi-security')).toHaveValue('WPA');
    await expect(page.locator('#wifi-password')).toHaveValue('');
    await expect(page.locator('#wifi-password')).toBeFocused();
    await expect(page.locator('#formMessage')).toHaveText('The password wasn’t saved. Type it again.');
    await page.keyboard.type(PASSWORD);
    await expect(page.locator('#qrCanvas')).toBeVisible();
    expect((await decodeCanvas(page)).zxing).toBe(SAMPLES.wifi.payload);
  });

  test('passwords saved by the old version are removed once, with a note', async ({ page }) => {
    await seedHistory(page, [oldWifiEntry()]);
    const { errors } = await openApp(page);
    await expect(page.locator('#historyNote')).toHaveText('For your privacy, saved WiFi passwords were removed from history.');
    const raw = await rawHistory(page);
    expect(raw).not.toContain('correct-horse-9');
    const [entry] = await readHistory(page);
    expect(entry.id).toBe('old1');
    expect(entry.fields).toEqual({ ssid: 'Office', security: 'WPA', hidden: false });
    expect((await decodeDataUrl(entry.thumb)).zxing).toBe('WIFI:T:WPA;S:Office;;');
    await expect(page.locator('#historyList button')).toHaveCount(1);

    await page.reload();
    await expect(page.locator('#historyNote')).toBeEmpty(); // one-time
    expect(errors).toEqual([]);
  });

  test('old saved passwords are kept when the user chose to remember them', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('quickqr-remember-wifi-passwords', '1'));
    await seedHistory(page, [oldWifiEntry()]);
    await openApp(page);
    await expect(page.locator('#historyNote')).toBeEmpty();
    expect(await rawHistory(page)).toContain('correct-horse-9');
    await page.locator('#tab-wifi').click();
    await expect(page.getByRole('checkbox', { name: 'Remember WiFi passwords in history' })).toBeChecked();
  });
});

test.describe('even modules and the density warning (fixed bugs 3 and 4)', () => {
  const setSize = (page, size) => page.locator('#sizeRange').evaluate((el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, size);

  test('dense codes at small sizes warn and offer a size that fixes it', async ({ page }) => {
    await openApp(page);
    await page.locator('#text-content').fill('x'.repeat(700));
    await expect(page.locator('#qrCanvas')).toBeVisible();
    await setSize(page, 160);
    const warning = page.locator('#densityWarning');
    await expect(warning).toHaveText('This code is too dense for this size and may not scan. Use a larger size or less data.');
    const fix = page.getByRole('button', { name: 'Use 352 px' });
    await expect(fix).toBeVisible();

    await fix.click();
    await expect(page.locator('#sizeRange')).toHaveValue('352');
    await expect(page.locator('#sizeOutput')).toHaveText('352 px');
    await expect(warning).toBeEmpty();
    await expect(fix).toBeHidden();
    await expect(page.locator('#sizeRange')).toBeFocused();
    await expect(page.locator('#sizeNote')).toHaveText('352 × 352 px · 3 px per module');
    const decoded = await decodeCanvas(page);
    expect(decoded).toEqual({ jsqr: 'x'.repeat(700), zxing: 'x'.repeat(700) });
  });

  test('no warning when modules are 3 px or more', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'text');
    await setSize(page, 128);
    await expect(page.locator('#sizeNote')).toHaveText('128 × 128 px · 3 px per module'); // 29 + 8 = 37 modules
    await expect(page.locator('#densityWarning')).toBeEmpty();
    await expect(page.locator('#densityFix')).toBeHidden();
  });

  test('the canvas keeps the exact size with equal modules', async ({ page }) => {
    await openApp(page);
    await fillSample(page, 'text'); // 29 modules + 8 quiet = 37; 480 / 37 → 12 px modules
    await setSize(page, 480);
    const widths = await page.locator('#qrCanvas').evaluate((c) => {
      const { data, width } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      // Every run of dark pixels along the middle row is a whole number of modules.
      const y = Math.floor(width / 2);
      const runs = [];
      let run = 0;
      for (let x = 0; x < width; x++) {
        const dark = data[(y * width + x) * 4] < 128;
        if (dark) run++;
        else if (run) { runs.push(run); run = 0; }
      }
      return { size: c.width, runs };
    });
    expect(widths.size).toBe(480);
    expect(widths.runs.length).toBeGreaterThan(5);
    for (const r of widths.runs) expect(r % 12).toBe(0);
  });
});

test.describe('capacity meter', () => {
  test('shows how full the code is, its version and size', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('#capacity')).toBeHidden();
    await page.locator('#text-content').fill('x'.repeat(500));
    await expect(page.locator('#capacityText')).toHaveText('Using 21% · version 17 · 85 × 85 modules');
    await expect(page.locator('#capacityBar')).toHaveAttribute('style', 'width: 21%;');
    await page.locator('label[for=ecl-H]').click();
    await expect(page.locator('#capacityText')).toHaveText('Using 39% · version 24 · 113 × 113 modules');
    await page.locator('#text-content').fill('');
    await expect(page.locator('#capacity')).toBeHidden();
  });
});

test.describe('other fixes', () => {
  test('damaged history entries are skipped and never crash the page (fixed bugs 6 and 7)', async ({ page }) => {
    const base = require('../fixtures/old-version-history.json')[1];
    await seedHistory(page, [
      { ...base, id: 'a', type: 'constructor' },
      { ...base, id: 'b', type: 'toString' },
      { ...base, id: 'c', summary: undefined },
      { ...base, id: 'd', fields: 'oops' },
      { ...base, id: 'e', fg: 'red' },
      null, 'junk', 42,
      base,
    ]);
    const { errors } = await openApp(page);
    const items = page.locator('#historyList button');
    await expect(items).toHaveCount(1);
    await expect(items.first()).toHaveAttribute('aria-label', 'Load Text / URL code: example.com/download');
    await items.first().click();
    await expect(page.locator('#text-content')).toHaveValue('https://example.com/download');
    expect(errors).toEqual([]);
  });

  test('too much data at level L suggests shortening by about N characters (fixed bug 11)', async ({ page }) => {
    await openApp(page);
    await page.locator('label[for=ecl-L]').click();
    await page.locator('#text-content').fill('x'.repeat(3000));
    await expect(page.locator('#formMessage')).toHaveText('That’s too much data for one QR code. Shorten it by about 47 characters.');
    await page.locator('label[for=ecl-M]').click();
    await expect(page.locator('#formMessage')).toHaveText('That’s too much data for one QR code. Shorten it, or choose a lower error-correction level.');
  });

  test('with the file name box empty, download names use a local time stamp (fixed bug 12)', async ({ browser }) => {
    const context = await newContext(browser, { timezoneId: 'Asia/Karachi' }); // UTC+5
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-01-15T22:30:00Z'));
    await openApp(page);
    await fillSample(page, 'text');
    await page.locator('#fileName').fill('');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#downloadPng').click()]);
    expect(dl.suggestedFilename()).toBe('qr-text-2026-01-16-03-30-00.png');
    await context.close();
  });

  test('the preview, downloads and thumbnails keep the chosen colors', async ({ page }) => {
    await openApp(page);
    await page.locator('#fgColor').evaluate((el) => { el.value = '#1a3d7c'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#bgColor').evaluate((el) => { el.value = '#fff5e0'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await fillSample(page, 'text');
    const corner = await page.locator('#qrCanvas').evaluate((c) => Array.from(c.getContext('2d').getImageData(0, 0, 1, 1).data.slice(0, 3)));
    expect(corner).toEqual([0xff, 0xf5, 0xe0]);
    await expect.poll(() => readHistory(page), { timeout: 5000 }).toHaveLength(1);
    const [entry] = await readHistory(page);
    const px = pngToPixels(Buffer.from(entry.thumb.split(',')[1], 'base64'));
    expect(Array.from(px.data.slice(0, 3))).toEqual([0xff, 0xf5, 0xe0]);
    expect((await decodeDataUrl(entry.thumb)).zxing).toBe(SAMPLES.text.payload);
  });
});
