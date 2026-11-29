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

test('Contact: job title, website, address and note are added to the card', async ({ page }) => {
  const { QrTypes } = require('../helpers/app.js');
  const fields = {
    first: 'Jane', last: 'Doe', phone: '', email: '', company: 'Acme', title: 'Head of Design, R&D',
    url: 'https://example.com/jane', street: '1 Main St; Unit 2', city: 'Springfield', region: 'IL',
    postal: '62701', country: 'USA', note: 'Met at the conference.\nLikes coffee ☕',
  };
  await openApp(page);
  await page.locator('#tab-vcard').click();
  for (const [name, value] of Object.entries(fields)) if (value) await page.locator(`#vcard-${name}`).fill(value);
  const payload = QrTypes.TYPES.vcard.build(fields).payload;
  expect(await settledCode(page)).toEqual({ jsqr: payload, zxing: payload });
});

test.describe('Event', () => {
  // A fixed time zone, so the UTC conversion can be checked: Karachi is UTC+5.
  test.use({ timezoneId: 'Asia/Karachi' });

  async function fillEvent(page, over = {}) {
    const v = {
      '#event-title': 'Team lunch; café ☕', '#event-start-date': '2026-12-03', '#event-start-time': '12:30',
      '#event-end-date': '2026-12-03', '#event-end-time': '13:45', '#event-location': 'Main St, 2nd floor', ...over,
    };
    await page.locator('#tab-event').click();
    for (const [sel, value] of Object.entries(v)) await page.locator(sel).fill(value);
  }

  test('local times are written in UTC, and the code scans', async ({ page }) => {
    await openApp(page);
    await fillEvent(page);
    const payload = 'BEGIN:VEVENT\r\nSUMMARY:Team lunch\\; café ☕\r\nDTSTART:20261203T073000Z\r\nDTEND:20261203T084500Z\r\nLOCATION:Main St\\, 2nd floor\r\nEND:VEVENT';
    expect(await settledCode(page)).toEqual({ jsqr: payload, zxing: payload });
    await expect(page.locator('#eventZone')).toHaveText(
      'Times are in your time zone, Asia/Karachi (UTC+05:00). The code stores them in UTC, so calendars show them at the right time anywhere.');
  });

  test('All day hides the times and uses dates, with the end date exclusive', async ({ page }) => {
    await openApp(page);
    await fillEvent(page, { '#event-end-date': '2026-12-04' });
    await page.getByRole('checkbox', { name: 'All day' }).check();
    await expect(page.locator('#event-start-time')).toBeHidden();
    await expect(page.locator('#event-end-time')).toBeHidden();
    await expect(page.locator('#eventZone')).toHaveText('All-day events have no times, so they show on the same dates in every time zone.');
    const { zxing } = await settledCode(page);
    expect(zxing).toContain('\r\nDTSTART;VALUE=DATE:20261203\r\nDTEND;VALUE=DATE:20261205\r\n');
  });

  test('an end before the start is reported on the end time', async ({ page }) => {
    await openApp(page);
    await fillEvent(page, { '#event-end-time': '11:00' });
    await expect(page.locator('#formMessage')).toHaveText('The event must end after it starts.');
    await expect(page.locator('#event-end-time')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#downloadPng')).toBeDisabled();
  });
});
