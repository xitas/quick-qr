// The test setup itself: ordinary tests run without a service worker (the
// config blocks it, and newContext() from helpers.js does the same for
// contexts a test makes), so they don't each install one and cache every app
// file. Only the offline, update and install tests allow it.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp, newContext } = require('./helpers.js');

/** Whether the page got a service worker, after giving it time to register. */
async function hasWorker(page) {
  await page.waitForTimeout(1000);
  return page.evaluate(async () => {
    if (!navigator.serviceWorker) return false;
    const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
    return regs.length > 0 || !!navigator.serviceWorker.controller;
  });
}

test('the page fixture has no service worker, and nothing goes wrong without one', async ({ page }) => {
  const { errors } = await openApp(page);
  expect(await hasWorker(page)).toBe(false);
  expect(errors).toEqual([]);
});

test('neither does a context made with newContext()', async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  await openApp(page);
  expect(await hasWorker(page)).toBe(false);
  await context.close();
});

test.describe('where a test allows it', () => {
  test.use({ serviceWorkers: 'allow' });
  test('the service worker registers as usual', async ({ page }) => {
    await openApp(page);
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });
  });
});
