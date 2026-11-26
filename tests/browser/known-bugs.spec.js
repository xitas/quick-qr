// Known bugs, recorded as expected failures (test.fail) so they show in the
// report without failing the run. When a bug is fixed its test starts passing,
// Playwright reports that as unexpected, and the test.fail line should be removed.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp, fillSample, readHistory } = require('./helpers.js');

test.describe('known bugs', () => {
  test('WiFi passwords are not saved in history', async ({ page }) => {
    test.fail(true, 'Bug: the WiFi password is saved in localStorage history in plain text');
    await openApp(page);
    await fillSample(page, 'wifi');
    await expect.poll(() => readHistory(page), { timeout: 5000 }).toHaveLength(1);
    const raw = await page.evaluate(() => localStorage.getItem('quickqr-history'));
    expect(raw).not.toContain('pa:ss');
  });

  test('the theme can go back to following the system setting', async ({ page }) => {
    test.fail(true, 'Bug: once light or dark is picked there is no way back to "follow the system"');
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page);
    const toggle = page.locator('#themeToggle');
    await toggle.click(); // dark
    await toggle.click(); // back to light, which matches the system
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(toggle).toHaveAttribute('aria-label', 'Switch to light mode', { timeout: 1000 });
  });

  test('a damaged history entry with type "constructor" does not crash the page', async ({ page }) => {
    test.fail(true, 'Bug: loadHistory accepts Object.prototype names as types; clicking the entry throws');
    await page.addInitScript(() => {
      localStorage.setItem('quickqr-history', JSON.stringify([{
        id: 'x', key: 'k', type: 'constructor', fields: {}, fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M',
        summary: 'damaged', thumb: 'data:image/png;base64,iVBORw0KGgo=',
      }]));
    });
    const { errors } = await openApp(page);
    const items = page.locator('#historyList button');
    if (await items.count()) await items.first().click();
    await page.waitForTimeout(200);
    expect(errors).toEqual([]);
    await expect(items).toHaveCount(0);
  });

  test('"too much data" does not suggest a lower level when already at L', async ({ page }) => {
    test.fail(true, 'Bug: the message always says to choose a lower error-correction level');
    await openApp(page);
    await page.locator('label[for=ecl-L]').click();
    await page.locator('#text-content').fill('x'.repeat(3000));
    await expect(page.locator('#formMessage')).toContainText('too much data');
    await expect(page.locator('#formMessage')).not.toContainText('lower error-correction level');
  });

  test('download file names use local time', async ({ browser }) => {
    test.fail(true, 'Bug: the time stamp in file names is UTC (toISOString), not the user’s local time');
    const context = await browser.newContext({ timezoneId: 'Asia/Karachi' }); // UTC+5
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-01-15T22:30:00Z'));
    await openApp(page);
    await fillSample(page, 'text');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#downloadPng').click()]);
    expect(dl.suggestedFilename()).toBe('qr-text-2026-01-16-03-30-00.png');
    await context.close();
  });
});
