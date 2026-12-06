'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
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
  sms: { fill: { '#sms-phone': '+1 555 000 3333', '#sms-message': 'Table for 2: 7pm? 😀' } },
  geo: { fill: { '#geo-lat': '51,5007', '#geo-lng': '-0,1246', '#geo-name': 'Big Ben (London)' } },
  event: { fill: { '#event-title': 'Team lunch; café ☕', '#event-start-date': '2026-12-03', '#event-start-time': '12:30', '#event-end-date': '2026-12-03', '#event-end-time': '13:45', '#event-location': 'Main St, 2nd floor' } },
};
const FIELD_NAMES = {
  '#text-content': 'content', '#wifi-ssid': 'ssid', '#wifi-password': 'password', '#phone-number': 'phone',
  '#email-address': 'email', '#email-subject': 'subject', '#vcard-first': 'first', '#vcard-last': 'last', '#vcard-company': 'company',
  '#sms-phone': 'phone', '#sms-message': 'message', '#geo-lat': 'lat', '#geo-lng': 'lng', '#geo-name': 'name',
  '#event-title': 'title', '#event-start-date': 'startDate', '#event-start-time': 'startTime', '#event-end-date': 'endDate',
  '#event-end-time': 'endTime', '#event-location': 'location',
};
const DEFAULTS = {
  text: { content: '' },
  wifi: { ssid: '', security: 'WPA', password: '', hidden: false },
  phone: { phone: '' },
  email: { email: '', subject: '', body: '' },
  vcard: { first: '', last: '', phone: '', email: '', company: '' },
  sms: { phone: '', message: '' },
  geo: { lat: '', lng: '', name: '' },
  event: { title: '', startDate: '', startTime: '', endDate: '', endTime: '', allDay: false, location: '', description: '' },
};
for (const [type, s] of Object.entries(SAMPLES)) {
  const fields = { ...DEFAULTS[type] };
  for (const [sel, v] of Object.entries(s.fill)) fields[FIELD_NAMES[sel]] = v;
  const res = QrTypes.TYPES[type].build(fields);
  s.payload = res.payload;
  s.label = `QR code for ${QrTypes.TYPES[type].label}: ${res.summary}`;
}

// A browser context for a test to make itself, with service workers blocked
// like the page fixture's (playwright.config.js); browser.newContext() doesn't
// pick up the config's options.
const newContext = (browser, options = {}) => browser.newContext({ serviceWorkers: 'block', ...options });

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

// Click a download button and save the file.
// Under heavy load, Playwright's Firefox sometimes reports a download as failed
// with NS_ERROR_FILE_NOT_FOUND. A stress test (300 downloads per variant)
// showed it happens just as often for data: URLs as for blob: URLs, with or
// without a delay, so it is in the test browser's download handling, not in the
// page. On exactly that error the click is retried once, and the retry is
// recorded as an annotation; any other failure, or a second one, fails the test
// with the details attached.
async function saveDownload(page, button, file, { retry = true } = {}) {
  const t0 = Date.now();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator(button).click()]);
  const failure = await download.failure();
  const info = {
    button,
    browser: page.context().browser().browserType().name(),
    pageUrl: page.url().replace(/^file:.*\//, 'file:///…/'),
    downloadUrl: download.url().slice(0, 60),
    suggestedFilename: download.suggestedFilename(),
    failure,
    msUntilFinished: Date.now() - t0,
  };
  if (failure) {
    await test.info().attach('download-failure.json', { body: JSON.stringify(info, null, 2), contentType: 'application/json' });
    if (retry && failure === 'NS_ERROR_FILE_NOT_FOUND' && info.browser === 'firefox') {
      test.info().annotations.push({ type: 'download-retry', description: `Firefox ${failure} on ${button}; retried once` });
      return saveDownload(page, button, file, { retry: false });
    }
    throw new Error(`The browser reported the download as failed (${failure}). Details: ${JSON.stringify(info)}`);
  }
  await download.saveAs(file);
  return download;
}

module.exports = { FILE_URL, newContext, SAMPLES, openApp, fillSample, decodeCanvas, decodePngFile, decodeSvgFile, readHistory, saveDownload, ROOT };
