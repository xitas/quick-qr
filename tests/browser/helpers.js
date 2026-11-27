'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { expect } = require('@playwright/test');
const { ROOT, QrTypes } = require('../helpers/app.js');
const { pngToPixels, svgToPixels, decodeBoth } = require('../helpers/pixels.js');

const FILE_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const LOCAL = /^(file:|data:|blob:|about:|http:\/\/127\.0\.0\.1:4173\/)/;

// Sample input for every tab, with the payload it must produce.
const SAMPLES = {
  text: { fill: { '#text-content': 'https://example.com/browser-test' } },
  wifi: { fill: { '#wifi-ssid': 'Cafe;Net', '#wifi-password': 'pa:ss\\word"1' } },
  phone: { fill: { '#phone-number': '+1 (555) 123-4567' } },
  email: { fill: { '#email-address': 'name@example.com', '#email-subject': 'Hi & bye 😀' } },
  vcard: { fill: { '#vcard-first': 'Zoë', '#vcard-last': 'O;Brien', '#vcard-company': 'Acme, Inc' } },
};
const FIELD_NAMES = {
  '#text-content': 'content', '#wifi-ssid': 'ssid', '#wifi-password': 'password', '#phone-number': 'phone',
  '#email-address': 'email', '#email-subject': 'subject', '#vcard-first': 'first', '#vcard-last': 'last', '#vcard-company': 'company',
};
const DEFAULTS = {
  text: { content: '' },
  wifi: { ssid: '', security: 'WPA', password: '', hidden: false },
  phone: { phone: '' },
  email: { email: '', subject: '', body: '' },
  vcard: { first: '', last: '', phone: '', email: '', company: '' },
};
for (const [type, s] of Object.entries(SAMPLES)) {
  const fields = { ...DEFAULTS[type] };
  for (const [sel, v] of Object.entries(s.fill)) fields[FIELD_NAMES[sel]] = v;
  const res = QrTypes.TYPES[type].build(fields);
  s.payload = res.payload;
  s.label = `QR code for ${QrTypes.TYPES[type].label}: ${res.summary}`;
}

// Opens the app and records console errors, page errors and any request that leaves the machine.
async function openApp(page, mode = 'http') {
  const external = [];
  const errors = [];
  page.on('request', (r) => { if (!LOCAL.test(r.url())) external.push(r.url()); });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(mode === 'file' ? FILE_URL : '/index.html');
  // app.js fills in the error-correction description when it starts, so this
  // means every script has run and all handlers are attached.
  await expect(page.locator('#eclDesc')).not.toBeEmpty();
  return { external, errors };
}

async function fillSample(page, type) {
  await page.locator(`#tab-${type}`).click();
  for (const [sel, value] of Object.entries(SAMPLES[type].fill)) await page.locator(sel).fill(value);
  // The label can already match before the last field's change is drawn (it only
  // shows the summary), so first let the preview's 300 ms debounce run out.
  await page.waitForTimeout(400);
  await expect(page.locator('#qrCanvas')).toHaveAttribute('aria-label', SAMPLES[type].label);
}

async function decodeCanvas(page) {
  const url = await page.locator('#qrCanvas').evaluate((c) => c.toDataURL('image/png'));
  return decodeBoth(pngToPixels(Buffer.from(url.split(',')[1], 'base64')));
}

const decodePngFile = (file) => decodeBoth(pngToPixels(fs.readFileSync(file)));
const decodeSvgFile = (file, size = 512) => decodeBoth(svgToPixels(fs.readFileSync(file, 'utf8'), size));

const readHistory = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('quickqr-history') || '[]'));

module.exports = { FILE_URL, SAMPLES, openApp, fillSample, decodeCanvas, decodePngFile, decodeSvgFile, readHistory, ROOT };
