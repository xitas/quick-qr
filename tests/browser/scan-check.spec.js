// The scan check under the preview: the drawn code is read back off the main
// thread and compared with the payload.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp, fillSample } = require('./helpers.js');

const check = (page) => page.locator('#scanCheck');
const runs = (page) => check(page).evaluate((el) => Number(el.dataset.runs || 0));
// Wait until the newest check has finished (nothing busy and a result shown).
async function settled(page) {
  await expect(check(page)).not.toHaveAttribute('aria-busy', 'true', { timeout: 15000 });
  await expect(check(page)).not.toBeEmpty();
}
const setColor = (page, id, value) => page.locator(`#${id}`).evaluate((el, v) => {
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, value);
const setSize = (page, size) => page.locator('#sizeRange').evaluate((el, v) => {
  el.value = String(v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, size);

for (const mode of ['file', 'http']) {
  test(`a normal code shows ✓ Scans correctly, checked in a Web Worker (${mode})`, async ({ page }) => {
    await openApp(page, mode);
    await fillSample(page, 'wifi');
    await settled(page);
    await expect(check(page)).toHaveText('Scans correctly');
    await expect(check(page)).toHaveAttribute('data-kind', 'ok');
    await expect(check(page)).toHaveAttribute('data-engine', 'worker');
  });
}

test('every type scans correctly', async ({ page }) => {
  test.slow();
  await openApp(page);
  for (const type of ['text', 'wifi', 'phone', 'email', 'vcard']) {
    await fillSample(page, type);
    await settled(page);
    await expect(check(page), type).toHaveText('Scans correctly');
  }
});

test('very low contrast: ⚠ Couldn’t read this code, likely low contrast', async ({ page }) => {
  await openApp(page);
  await fillSample(page, 'text');
  await settled(page);
  await setColor(page, 'fgColor', '#cccccc');
  await expect(check(page)).toHaveText('Couldn’t read this code. Likely reason: low contrast.', { timeout: 15000 });
  await expect(check(page)).toHaveAttribute('data-kind', 'warn');
});

test('light-on-dark: ⚠ Couldn’t read this code, likely light-on-dark colors', async ({ page }) => {
  await openApp(page);
  await fillSample(page, 'text');
  await setColor(page, 'fgColor', '#ffffff');
  await setColor(page, 'bgColor', '#000000');
  await expect(check(page)).toHaveText('Couldn’t read this code. Likely reason: light-on-dark colors.', { timeout: 15000 });
});

test('tiny modules: ⚠ Couldn’t read this code, likely modules too small', async ({ page }) => {
  await openApp(page);
  await page.locator('#text-content').fill('x'.repeat(2331));
  await expect(page.locator('#qrCanvas')).toBeVisible();
  await setSize(page, 128);
  await expect(check(page)).toHaveText('Couldn’t read this code. Likely reason: modules too small.', { timeout: 15000 });
  // The density warning says the same thing, with a fix.
  await expect(page.locator('#densityWarning')).not.toBeEmpty();
});

test('falls back to idle time on the main thread when a worker can’t start', async ({ page }) => {
  await page.addInitScript(() => { window.Worker = undefined; });
  await openApp(page);
  await fillSample(page, 'vcard');
  await settled(page);
  await expect(check(page)).toHaveText('Scans correctly');
  await expect(check(page)).toHaveAttribute('data-engine', 'idle');
});

test('typing quickly doesn’t queue up checks', async ({ page }) => {
  await openApp(page);
  await page.locator('#text-content').pressSequentially('https://example.com/typing-quickly-here', { delay: 25 });
  await settled(page);
  await expect(check(page)).toHaveText('Scans correctly');
  expect(await runs(page)).toBeLessThanOrEqual(2);
});

test('dragging the size slider doesn’t queue up checks either', async ({ page }) => {
  await openApp(page);
  await fillSample(page, 'text');
  await settled(page);
  const before = await runs(page);
  // A real drag: one step every 16 ms (60 per second), all inside the page, so
  // test round trips can't add pauses long enough to count as "settled".
  await page.locator('#sizeRange').evaluate(async (el) => {
    for (let size = 128; size <= 1024; size += 32) {
      el.value = String(size);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
  });
  await settled(page);
  expect((await runs(page)) - before).toBeLessThanOrEqual(2);
});

test('a stale check never overwrites a newer result', async ({ page }) => {
  await openApp(page);
  await fillSample(page, 'text');
  await settled(page);
  // Start an unreadable drawing, then fix it straight away. Whichever check is
  // still running for the low-contrast drawing must not win.
  for (let i = 0; i < 5; i++) {
    await setColor(page, 'fgColor', '#dddddd');
    await page.waitForTimeout(260 + i * 40); // let some of the stale checks start
    await setColor(page, 'fgColor', '#000000');
  }
  await settled(page);
  await page.waitForTimeout(800); // give any stale result time to (wrongly) arrive
  await expect(check(page)).toHaveText('Scans correctly');
});

test('the result is announced only when it changes', async ({ page }) => {
  await openApp(page);
  await fillSample(page, 'text');
  await settled(page);
  await check(page).evaluate((el) => {
    window.__textChanges = 0;
    new MutationObserver(() => { window.__textChanges++; }).observe(el, { childList: true, characterData: true, subtree: true });
  });
  const before = await runs(page);
  await setSize(page, 640);
  await expect.poll(() => runs(page)).toBeGreaterThan(before);
  await settled(page);
  await setSize(page, 768);
  await expect.poll(() => runs(page)).toBeGreaterThan(before + 1);
  await settled(page);
  expect(await page.evaluate(() => window.__textChanges)).toBe(0);
  await expect(check(page)).toHaveAttribute('role', 'status');

  await setColor(page, 'fgColor', '#cccccc');
  await expect(check(page)).toHaveAttribute('data-status', 'unreadable', { timeout: 15000 });
  expect(await page.evaluate(() => window.__textChanges)).toBeGreaterThan(0);
});

test('it never blocks a download, even while a check is running', async ({ page }) => {
  await openApp(page);
  await fillSample(page, 'text');
  await setColor(page, 'fgColor', '#cccccc'); // an unreadable code is still downloadable
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#downloadPng').click()]);
  expect(dl.suggestedFilename()).toMatch(/\.png$/);
  await expect(check(page)).toHaveAttribute('data-status', 'unreadable', { timeout: 15000 });
  await expect(page.locator('#downloadPng')).toBeEnabled();
});

test('the result appearing doesn’t move the rest of the page', async ({ page }) => {
  await openApp(page);
  await page.locator('#text-content').fill('https://example.com/no-layout-shift');
  await expect(page.locator('#qrCanvas')).toBeVisible();
  await expect(check(page)).toBeEmpty();
  const before = (await page.locator('#historyHeading').boundingBox()).y;
  await settled(page);
  await expect(check(page)).toHaveText('Scans correctly');
  const after = (await page.locator('#historyHeading').boundingBox()).y;
  expect(after).toBe(before);
});

test('invalid input clears the result', async ({ page }) => {
  await openApp(page);
  await fillSample(page, 'text');
  await settled(page);
  await page.locator('#text-content').fill('https://exa mple.com');
  await expect(check(page)).toBeEmpty();
});
