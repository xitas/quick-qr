// Offline, the camera still reads codes: after one visit the service worker
// has kept the app's files, so with the connection off and the page reloaded,
// Read mode's camera starts, reads a code and is released.
// Runs in the chromium-camera and firefox-camera projects (its name ends in
// camera.spec.js; see playwright.config.js).
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp } = require('./helpers.js');
const { FAKE_CAMERA_PAYLOAD } = require('./fake-camera.js');
const { recordStreams, fakeCamera, allTracksStopped } = require('./camera-tools.js');

// These tests are about the service worker, so they let it run (it's blocked
// by default; see playwright.config.js).
test.use({ serviceWorkers: 'allow' });
test.beforeEach(() => { test.slow(); });

async function openOfflineRead(page, context, camera) {
  await page.addInitScript(recordStreams);
  if (camera) await page.addInitScript(fakeCamera, camera);
  const { errors } = await openApp(page);
  await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#eclDesc')).not.toBeEmpty();
  await page.getByRole('radio', { name: 'Read' }).check();
  return errors;
}

test('offline: a code in front of the camera is read, and the camera is released', async ({ page, context }) => {
  const errors = await openOfflineRead(page, context, { payload: 'WIFI:T:WPA;S:Offline Cafe;P:secret12;;' });
  await page.getByRole('button', { name: 'Scan with camera' }).click();
  await expect(page.locator('#readTitle')).toHaveText('WiFi network', { timeout: 20000 });
  await expect(page.locator('#readStatus')).toHaveText('QR code found: WiFi network');
  expect(await allTracksStopped(page)).toBe(true);
  expect(errors.filter((e) => !/Failed to load resource|NS_ERROR_OFFLINE/.test(e))).toEqual([]);
});

test('offline: Chromium’s fake camera video is read too', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Firefox’s fake camera shows a test pattern, not a video file');
  await openOfflineRead(page, context, null);
  await page.getByRole('button', { name: 'Scan with camera' }).click();
  await expect(page.locator('#readRaw')).toHaveText(FAKE_CAMERA_PAYLOAD, { timeout: 20000 });
  expect(await allTracksStopped(page)).toBe(true);
});
