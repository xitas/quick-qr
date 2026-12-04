// Saved codes: save with a name, search, sort, rename, duplicate, delete and
// Undo, open (content, style and logo), surviving a reload, WiFi passwords,
// persistent storage, and browsers where storage is blocked.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp, decodeCanvas } = require('./helpers.js');

async function saveAs(page, name) {
  await page.locator('#saveCode').click();
  await expect(page.getByRole('dialog', { name: 'Save code' })).toBeVisible();
  await page.locator('#codeName').fill(name);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#savedNote')).toHaveText(`Saved “${name}”.`);
}

async function makeText(page, text) {
  await page.locator('#tab-text').click();
  await page.locator('#text-content').fill(text);
  await expect(page.locator('#saveCode')).toBeEnabled();
  await page.waitForTimeout(350);
}

const names = (page) => page.locator('#savedList .saved-name').allTextContents();

test.describe('Saved codes', () => {
  test('save asks for a name (prefilled), and Cancel saves nothing', async ({ page }) => {
    await openApp(page);
    await makeText(page, 'https://example.com/menu');
    await page.locator('#saveCode').click();
    await expect(page.locator('#codeName')).toHaveValue('example.com/menu');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('#savedList li')).toHaveCount(0);
    await expect(page.locator('#savedEmpty')).toHaveText('Codes you save show up here. They stay in this browser.');
  });

  test('search, sort, rename, duplicate, delete and Undo; the list survives a reload', async ({ page }) => {
    await openApp(page);
    await makeText(page, 'https://example.com/b');
    await saveAs(page, 'banana stand');
    await page.locator('#tab-phone').click();
    await page.locator('#phone-number').fill('+1 555 010 2030');
    await page.waitForTimeout(350);
    await saveAs(page, 'Apple office');
    await makeText(page, 'https://example.com/c');
    await saveAs(page, 'cherry');

    expect(await names(page)).toEqual(['cherry', 'Apple office', 'banana stand']); // newest first
    await page.locator('#savedSort').selectOption('name');
    expect(await names(page)).toEqual(['Apple office', 'banana stand', 'cherry']);
    await page.locator('#savedSort').selectOption('type');
    expect(await names(page)).toEqual(['Apple office', 'banana stand', 'cherry']); // Phone, then Text / URL
    await page.locator('#savedSearch').fill('an');
    expect(await names(page)).toEqual(['banana stand']);
    await page.locator('#savedSearch').fill('zzz');
    await expect(page.locator('#savedEmpty')).toHaveText('No saved codes match your search.');
    await page.locator('#savedSearch').fill('');

    await page.getByRole('button', { name: 'Rename “cherry”' }).click();
    await expect(page.getByRole('dialog', { name: 'Rename code' })).toBeVisible();
    await page.locator('#codeName').fill('Cherry <b>tree</b>');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.locator('#savedNote')).toHaveText('Renamed to “Cherry <b>tree</b>”.');
    await expect(page.locator('#savedList b')).toHaveCount(0); // names are text, never HTML

    await page.getByRole('button', { name: 'Duplicate “banana stand”' }).click();
    await expect(page.locator('#savedNote')).toHaveText('Made a copy: “banana stand (copy)”.');
    await expect(page.locator('#savedList li')).toHaveCount(4);

    await page.getByRole('button', { name: 'Delete “Apple office”' }).click();
    await expect(page.locator('#savedNote')).toHaveText('Deleted “Apple office”. Undo');
    await expect(page.locator('#savedList li')).toHaveCount(3);
    await page.locator('#savedNote').getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('#savedNote')).toHaveText('Restored “Apple office”.');
    await expect(page.locator('#savedList li')).toHaveCount(4);

    await page.reload();
    await expect(page.locator('#savedList li')).toHaveCount(4);
    await page.locator('#savedSort').selectOption('name');
    expect(await names(page)).toEqual(['Apple office', 'banana stand', 'banana stand (copy)', 'Cherry <b>tree</b>']);
  });

  test('Open loads the content, style and logo back into Create mode', async ({ page }) => {
    await openApp(page);
    await makeText(page, 'https://example.com/styled');
    await page.locator('label[for="modules-dots"]').click();
    await page.locator('label[for="eyeFrame-circle"]').click();
    await page.locator('#fgColor').evaluate((el) => { el.value = '#1a3d7c'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    const logo = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 600; // larger than kept: it's shrunk before saving
      c.getContext('2d').fillRect(0, 0, 600, 600);
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.locator('#logoFile').setInputFiles({ name: 'l.png', mimeType: 'image/png', buffer: Buffer.from(logo, 'base64') });
    await page.locator('label[for="logoPad-circle"]').click();
    await saveAs(page, 'Styled');

    // Something else entirely, then open the saved code.
    await page.getByRole('button', { name: 'Remove logo' }).click();
    await page.getByRole('button', { name: 'Classic' }).click();
    await page.locator('#tab-phone').click();
    await page.locator('#phone-number').fill('+1 555 000 1111');
    await page.reload();
    await page.getByRole('button', { name: 'Open “Styled”' }).click();
    await expect(page.locator('#tab-text')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#text-content')).toHaveValue('https://example.com/styled');
    await expect(page.locator('#modules-dots')).toBeChecked();
    await expect(page.locator('#eyeFrame-circle')).toBeChecked();
    await expect(page.locator('#fgColor')).toHaveValue('#1a3d7c');
    await expect(page.locator('#logoOptions')).toBeVisible();
    await expect(page.locator('#logoPad-circle')).toBeChecked();
    await expect(page.locator('#ecl-H')).toBeChecked();
    expect(await decodeCanvas(page)).toEqual({ jsqr: 'https://example.com/styled', zxing: 'https://example.com/styled' });
    // The logo was shrunk to 256 px before it was stored.
    const stored = await page.evaluate(() => new Promise((resolve) => {
      const req = indexedDB.open('quickqr');
      req.onsuccess = () => {
        const all = req.result.transaction('codes').objectStore('codes').getAll();
        all.onsuccess = () => resolve(all.result.map((r) => ({ name: r.name, logoWidth: r.logo && r.logo.width })));
      };
    }));
    expect(stored).toEqual([{ name: 'Styled', logoWidth: 256 }]);
  });

  test('a WiFi password is left out unless “Remember WiFi passwords” is on', async ({ page }) => {
    await openApp(page);
    await page.locator('#tab-wifi').click();
    await page.locator('#wifi-ssid').fill('Office');
    await page.locator('#wifi-password').fill('correct-horse-9');
    await page.waitForTimeout(350);
    await page.locator('#saveCode').click();
    await expect(page.locator('#nameDialogNote')).toHaveText('The WiFi password won’t be saved. Turn on “Remember WiFi passwords in history” to keep it.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('#savedList .saved-type')).toHaveText('WiFi · password not saved');
    const stored = () => page.evaluate(() => new Promise((resolve) => {
      const req = indexedDB.open('quickqr');
      req.onsuccess = () => {
        const all = req.result.transaction('codes').objectStore('codes').getAll();
        all.onsuccess = () => resolve(JSON.stringify(all.result));
      };
    }));
    expect(await stored()).not.toContain('correct-horse-9');

    await page.getByRole('button', { name: /^Open/ }).click();
    await expect(page.locator('#formMessage')).toHaveText('The password wasn’t saved. Type it again.');

    await page.getByRole('checkbox', { name: 'Remember WiFi passwords in history' }).check();
    await page.locator('#wifi-password').fill('correct-horse-9');
    await page.waitForTimeout(350);
    await page.locator('#saveCode').click();
    await expect(page.locator('#nameDialogNote')).toBeEmpty();
    await page.locator('#codeName').fill('With password');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('#savedNote')).toHaveText('Saved “With password”.');
    expect(await stored()).toContain('correct-horse-9');
  });

  test('the browser is asked to keep the storage when the first code is saved', async ({ page }) => {
    await page.addInitScript(() => {
      window.__persistCalls = 0;
      if (navigator.storage) navigator.storage.persist = async () => { window.__persistCalls++; return true; };
    });
    await openApp(page);
    await makeText(page, 'https://example.com/one');
    await saveAs(page, 'one');
    await makeText(page, 'https://example.com/two');
    await saveAs(page, 'two');
    expect(await page.evaluate(() => window.__persistCalls)).toBe(1);
  });

  test('where storage is blocked, it says so once and saving still works for this visit', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('blocked', 'SecurityError'); } });
    });
    const { errors } = await openApp(page);
    await expect(page.locator('#savedNote')).toHaveText('This browser won’t let the page store saved codes (site data is blocked), so they last only until you close the page.');
    await makeText(page, 'https://example.com/memory');
    await saveAs(page, 'In memory');
    await expect(page.locator('#savedList li')).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});
