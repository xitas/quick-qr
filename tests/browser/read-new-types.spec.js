// Reading and editing the new types: SMS, Location, Calendar event and the
// new contact fields.
'use strict';

const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const ICAL = require('ical.js');
const { openApp, decodeCanvas, saveDownload } = require('./helpers.js');

// Event times are checked in a fixed time zone (UTC+5, no daylight saving).
test.use({ timezoneId: 'Asia/Karachi' });

async function readCode(page, payload) {
  await page.getByRole('radio', { name: 'Read' }).check();
  const b64 = await page.evaluate((p) => {
    const c = document.createElement('canvas');
    Render.drawToCanvas(c, Render.createQr(p, 'M'), 480, '#000000', '#ffffff');
    return c.toDataURL('image/png').split(',')[1];
  }, payload);
  await page.locator('#readFile').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  await expect(page.locator('#readRaw')).toHaveText(payload, { timeout: 15000 });
}

const row = (page, label) => page.locator('#readFields dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');

const EVENT = 'BEGIN:VEVENT\r\nSUMMARY:Team lunch\\; café ☕\r\nDTSTART:20261203T073000Z\r\nDTEND:20261203T084500Z\r\nLOCATION:Main St\\, 2nd floor\r\nDESCRIPTION:Bring ideas\\nand snacks\r\nEND:VEVENT';

test('an event shows its fields in local time and downloads as .ics', async ({ page }) => {
  await openApp(page);
  await readCode(page, EVENT);
  await expect(page.locator('#readTitle')).toHaveText('Calendar event');
  await expect(row(page, 'Title')).toHaveText('Team lunch; café ☕');
  await expect(row(page, 'Starts')).toContainText('12:30'); // 07:30 UTC in Karachi
  await expect(row(page, 'Ends')).toContainText('1:45');
  await expect(row(page, 'Location')).toHaveText('Main St, 2nd floor');
  await expect(page.locator('#readWarnings')).toContainText('Times are shown in your time zone.');

  const file = test.info().outputPath('event.ics');
  const dl = await saveDownload(page, 'role=button[name="Download .ics"]', file);
  expect(dl.suggestedFilename()).toBe('Team-lunch-café.ics');
  const ev = new ICAL.Component(ICAL.parse(fs.readFileSync(file, 'utf8'))).getFirstSubcomponent('vevent');
  expect(ev.getFirstPropertyValue('summary')).toBe('Team lunch; café ☕');
  expect(ev.getFirstPropertyValue('description')).toBe('Bring ideas\nand snacks');
  expect(ev.getFirstPropertyValue('dtstart').toJSDate().toISOString()).toBe('2026-12-03T07:30:00.000Z');
  expect(ev.getFirstPropertyValue('uid')).toMatch(/@quick-qr$/);
});

test('a location says it isn’t looked up online, and nothing is', async ({ page }) => {
  const { external } = await openApp(page);
  await readCode(page, 'geo:51.5007,-0.1246?q=51.5007,-0.1246(Big%20Ben)');
  await expect(page.locator('#readTitle')).toHaveText('Location');
  await expect(row(page, 'Name')).toHaveText('Big Ben');
  await expect(page.locator('#readWarnings')).toContainText('This location isn’t looked up online');
  expect(external).toEqual([]);
});

test('a contact shows the new fields', async ({ page }) => {
  await openApp(page);
  await readCode(page, 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nTITLE:Head of Design\r\nURL:https://example.com\r\nADR;TYPE=WORK:;;1 Main St;Springfield;IL;62701;USA\r\nNOTE:Met at the fair\r\nEND:VCARD');
  await expect(row(page, 'Job title')).toHaveText('Head of Design');
  await expect(row(page, 'Website')).toHaveText('https://example.com');
  await expect(row(page, 'Address')).toHaveText('1 Main St, Springfield, IL, 62701, USA');
  await expect(row(page, 'Note')).toHaveText('Met at the fair');
});

for (const [name, payload, tab, fields] of [
  ['event', EVENT, 'event', { '#event-title': 'Team lunch; café ☕', '#event-start-date': '2026-12-03', '#event-start-time': '12:30', '#event-end-time': '13:45' }],
  ['all-day event', 'BEGIN:VEVENT\r\nSUMMARY:Trip\r\nDTSTART;VALUE=DATE:20261220\r\nDTEND;VALUE=DATE:20261223\r\nEND:VEVENT', 'event', { '#event-end-date': '2026-12-22' }],
  ['full contact', 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nTITLE:Head of Design\\, R&D\r\nURL:https://example.com/jane\r\nADR;TYPE=WORK:;;1 Main St\\; Unit 2;Springfield;IL;62701;USA\r\nNOTE:Met at the conference.\r\nEND:VCARD', 'vcard', { '#vcard-title': 'Head of Design, R&D', '#vcard-street': '1 Main St; Unit 2' }],
]) {
  test(`read, then create, then build gives the same code: ${name}`, async ({ page }) => {
    await openApp(page);
    await readCode(page, payload);
    await page.getByRole('button', { name: 'Create a code from this' }).click();
    await expect(page.locator(`#tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
    for (const [sel, value] of Object.entries(fields)) await expect(page.locator(sel)).toHaveValue(value);
    if (name === 'all-day event') await expect(page.getByRole('checkbox', { name: 'All day' })).toBeChecked();
    await expect(page.locator('#qrCanvas')).toBeVisible();
    expect(await decodeCanvas(page)).toEqual({ jsqr: payload, zxing: payload });
  });
}

test('a contact saved in history before the new fields still loads', async ({ page }) => {
  const { QrTypes, Render } = require('../helpers/app.js');
  const fields = { first: 'Jane', last: 'Doe', phone: '+15551234567', email: 'jane@example.com', company: 'Acme' };
  const payload = QrTypes.TYPES.vcard.build({ ...fields, title: '', url: '', street: '', city: '', region: '', postal: '', country: '', note: '' }).payload;
  const entry = {
    id: 'old-contact', key: JSON.stringify(['vcard', payload, '#000000', '#ffffff', 512, 'M']), type: 'vcard', fields,
    fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M', summary: 'Jane Doe',
    thumb: 'data:image/png;base64,iVBORw0KGgo=',
  };
  await page.addInitScript((v) => { if (!sessionStorage.getItem('s')) { localStorage.setItem('quickqr-history', v); sessionStorage.setItem('s', '1'); } }, JSON.stringify([entry]));
  await openApp(page);
  await page.getByRole('button', { name: 'Load Contact code: Jane Doe' }).click();
  await expect(page.locator('#vcard-first')).toHaveValue('Jane');
  await expect(page.locator('#vcard-title')).toHaveValue('');
  expect(await decodeCanvas(page)).toEqual({ jsqr: payload, zxing: payload });
  void Render;
});
