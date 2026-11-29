// The SMS and Location tabs.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp, decodeCanvas } = require('./helpers.js');

async function settledCode(page) {
  await page.waitForTimeout(400); // the preview redraws after a 300 ms debounce
  await expect(page.locator('#qrCanvas')).toBeVisible();
  return decodeCanvas(page);
}

test.describe('SMS', () => {
  test('builds SMSTO:number:message and scans', async ({ page }) => {
    await openApp(page);
    await page.locator('#tab-sms').click();
    await page.locator('#sms-phone').fill('+1 (555) 123-4567');
    await page.locator('#sms-message').fill('At 7:30?\nSee you 😀');
    const payload = 'SMSTO:+15551234567:At 7:30?\nSee you 😀';
    expect(await settledCode(page)).toEqual({ jsqr: payload, zxing: payload });
    await expect(page.locator('#qrCanvas')).toHaveAttribute('aria-label', 'QR code for SMS: +1 (555) 123-4567');
  });

  test('the number is checked like the Phone type', async ({ page }) => {
    await openApp(page);
    await page.locator('#tab-sms').click();
    await page.locator('#sms-phone').fill('call me');
    await expect(page.locator('#formMessage')).toHaveText('Phone numbers can only contain digits, spaces, +, -, ( ) and dots.');
    await expect(page.locator('#sms-phone')).toHaveAttribute('aria-invalid', 'true');
  });
});

test.describe('Location', () => {
  test('a pasted "lat, lng" pair fills both boxes', async ({ page }) => {
    await openApp(page);
    await page.locator('#tab-geo').click();
    await page.locator('#geo-lat').fill('51.5007, -0.1246');
    await expect(page.locator('#geo-lat')).toHaveValue('51.5007');
    await expect(page.locator('#geo-lng')).toHaveValue('-0.1246');
    expect(await settledCode(page)).toEqual({ jsqr: 'geo:51.5007,-0.1246', zxing: 'geo:51.5007,-0.1246' });
  });

  test('decimal commas and a name in ?q=lat,lng(Name)', async ({ page }) => {
    await openApp(page);
    await page.locator('#tab-geo').click();
    await page.locator('#geo-lat').fill('-33,8568');
    await page.locator('#geo-lng').fill('151,2153');
    await page.locator('#geo-name').fill('Opera House (Sydney)');
    const payload = 'geo:-33.8568,151.2153?q=-33.8568,151.2153(Opera%20House%20%28Sydney%29)';
    expect(await settledCode(page)).toEqual({ jsqr: payload, zxing: payload });
  });

  test('out-of-range values are reported on the right box', async ({ page }) => {
    await openApp(page);
    await page.locator('#tab-geo').click();
    await page.locator('#geo-lat').fill('95');
    await page.locator('#geo-lng').fill('10');
    await expect(page.locator('#formMessage')).toHaveText('Latitude must be between −90 and 90.');
    await expect(page.locator('#geo-lat')).toHaveAttribute('aria-invalid', 'true');
    await page.locator('#geo-lat').fill('45');
    await page.locator('#geo-lng').fill('-200');
    await expect(page.locator('#formMessage')).toHaveText('Longitude must be between −180 and 180.');
    await expect(page.locator('#geo-lng')).toHaveAttribute('aria-invalid', 'true');
  });

  test('says that nothing is looked up online, and nothing is', async ({ page }) => {
    const { external } = await openApp(page);
    await page.locator('#tab-geo').click();
    await expect(page.locator('#geoHelp')).toContainText('Nothing is looked up online.');
    await page.locator('#geo-lat').fill('48.8584, 2.2945');
    await page.locator('#geo-name').fill('Eiffel Tower');
    await settledCode(page);
    expect(external).toEqual([]);
  });
});
