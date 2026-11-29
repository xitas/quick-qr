// Read mode → "Create a code from this" → the same code again.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp, decodeCanvas, readHistory } = require('./helpers.js');

async function readInReadMode(page, payload) {
  await page.getByRole('radio', { name: 'Read' }).check();
  const b64 = await page.evaluate((p) => {
    const c = document.createElement('canvas');
    Render.drawToCanvas(c, Render.createQr(p, 'M'), 360, '#000000', '#ffffff');
    return c.toDataURL('image/png').split(',')[1];
  }, payload);
  await page.locator('#readFile').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  await expect(page.locator('#readRaw')).toHaveText(payload, { timeout: 15000 });
}

async function createFromIt(page) {
  await page.getByRole('button', { name: 'Create a code from this' }).click();
  await expect(page.getByRole('radio', { name: 'Create' })).toBeChecked();
  await expect(page.locator('#qrForm')).toBeVisible();
  await expect(page.locator('#qrCanvas')).toBeVisible();
}

// Each case: the code that was read, the tab it should open, and some fields to check.
const CASES = [
  ['link', 'https://example.com/menu?table=7', 'text', { '#text-content': 'https://example.com/menu?table=7' }],
  ['plain text', 'Hello سلام 你好 😀', 'text', { '#text-content': 'Hello سلام 你好 😀' }],
  ['WiFi with escapes and a hidden network', 'WIFI:T:WPA;S:Caf\\;e;P:p\\:ss\\\\word;H:true;;', 'wifi',
    { '#wifi-ssid': 'Caf;e', '#wifi-security': 'WPA', '#wifi-password': 'p:ss\\word' }],
  ['open WiFi', 'WIFI:T:nopass;S:Guest;;', 'wifi', { '#wifi-ssid': 'Guest', '#wifi-security': 'nopass' }],
  ['phone', 'tel:+15551234567', 'phone', { '#phone-number': '+15551234567' }],
  ['email', 'mailto:hi@example.com?subject=Q%26A%20%F0%9F%98%80&body=Line%201%0ALine%202', 'email',
    { '#email-address': 'hi@example.com', '#email-subject': 'Q&A 😀', '#email-body': 'Line 1\nLine 2' }],
  ['contact', 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nORG:Acme\\, Inc\r\nTEL;TYPE=CELL:+15551234567\r\nEMAIL:jane@example.com\r\nEND:VCARD', 'vcard',
    { '#vcard-first': 'Jane', '#vcard-last': 'Doe', '#vcard-company': 'Acme, Inc', '#vcard-phone': '+15551234567', '#vcard-email': 'jane@example.com' }],
  ['SMS', 'SMSTO:+15551234567:Running late: 10 min', 'sms', { '#sms-phone': '+15551234567', '#sms-message': 'Running late: 10 min' }],
  ['location', 'geo:51.5007,-0.1246?q=51.5007,-0.1246(Big%20Ben%20%28London%29)', 'geo',
    { '#geo-lat': '51.5007', '#geo-lng': '-0.1246', '#geo-name': 'Big Ben (London)' }],
];

for (const [name, payload, tab, fields] of CASES) {
  test(`read, then create, then build gives the same code: ${name}`, async ({ page }) => {
    await openApp(page);
    await readInReadMode(page, payload);
    await createFromIt(page);
    // The note is shown for 3 seconds, so check it first.
    await expect(page.locator('#actionStatus')).toHaveText('Filled in from the code you read');
    await expect(page.locator(`#tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
    for (const [sel, value] of Object.entries(fields)) await expect(page.locator(sel)).toHaveValue(value);
    expect(await decodeCanvas(page)).toEqual({ jsqr: payload, zxing: payload });
    await expect(page.locator('#scanCheck')).toHaveText('Scans correctly', { timeout: 15000 });
  });
}

test('the first field gets focus, for keyboard users', async ({ page }) => {
  await openApp(page);
  await readInReadMode(page, 'tel:+15551234567');
  await createFromIt(page);
  await expect(page.locator('#phone-number')).toBeFocused();
});

test.describe('WiFi passwords', () => {
  const WIFI = 'WIFI:T:WPA;S:Office;P:correct-horse-9;;';

  test('the password is filled in but not saved to history by default', async ({ page }) => {
    await openApp(page);
    await readInReadMode(page, WIFI);
    await createFromIt(page);
    await expect(page.locator('#wifi-password')).toHaveValue('correct-horse-9');
    await expect.poll(() => readHistory(page), { timeout: 5000 }).toHaveLength(1);
    const raw = await page.evaluate(() => localStorage.getItem('quickqr-history'));
    expect(raw).not.toContain('correct-horse-9');
  });

  test('it is saved only when Remember WiFi passwords in history is on', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('quickqr-remember-wifi-passwords', '1'));
    await openApp(page);
    await readInReadMode(page, WIFI);
    await createFromIt(page);
    await expect.poll(async () => (await readHistory(page)).map((e) => e.fields.password), { timeout: 5000 }).toEqual(['correct-horse-9']);
  });
});
