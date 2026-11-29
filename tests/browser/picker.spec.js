// The type picker: all eight types visible at every width, with no clipped
// labels and no horizontal scrolling; still one keyboard-operable tab list.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp } = require('./helpers.js');

async function layout(page) {
  return page.evaluate(() => {
    const list = document.querySelector('[role="tablist"]').getBoundingClientRect();
    const tabs = [...document.querySelectorAll('[role="tab"]')];
    return {
      count: tabs.length,
      columns: new Set(tabs.map((t) => Math.round(t.getBoundingClientRect().left))).size,
      outside: tabs.filter((t) => {
        const r = t.getBoundingClientRect();
        return r.left < list.left - 0.5 || r.right > list.right + 0.5 || r.width < 20;
      }).map((t) => t.textContent),
      clipped: tabs.filter((t) => t.scrollWidth > t.clientWidth + 1).map((t) => t.textContent),
      pageScrolls: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
}

for (const [name, width, rootPx, columns] of [
  ['desktop', 1280, 16, 4], ['phone (390 px)', 390, 16, 4], ['small phone (320 px)', 320, 16, 3], ['phone with 200% text', 390, 32, 2],
]) {
  test(`every type is visible: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page);
    if (rootPx !== 16) await page.evaluate((px) => { document.documentElement.style.fontSize = `${px}px`; }, rootPx);
    const l = await layout(page);
    expect(l.count).toBe(8);
    expect(l.columns).toBe(columns);
    expect(l.outside).toEqual([]);
    expect(l.clipped).toEqual([]);
    expect(l.pageScrolls).toBe(false);
    for (const tab of await page.getByRole('tab').all()) await expect(tab).toBeVisible();
  });
}

test('on a phone, the keyboard moves through all eight in order and wraps', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  const order = await page.getByRole('tab').evaluateAll((tabs) => tabs.map((t) => t.dataset.type));
  await page.locator('#tab-text').focus();
  for (const type of [...order.slice(1), order[0]]) {
    await page.keyboard.press('ArrowRight');
    await expect(page.locator(`#tab-${type}`)).toBeFocused();
    await expect(page.locator(`#panel-${type}`)).toBeVisible();
  }
});
