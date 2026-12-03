// Print WiFi card: the dialog, the options, the scan check at printed size,
// and the print layout (always black on white, never saved).
'use strict';

const { test, expect } = require('@playwright/test');
const { PNG } = require('pngjs');
const { openApp } = require('./helpers.js');
const { decodeBoth, svgToPixels } = require('../helpers/pixels.js');

const SSID = 'Café <b>Guest</b>';
const PASSWORD = 'Ol1I0-garden-8B';
const PAYLOAD = 'WIFI:T:WPA;S:Café <b>Guest</b>;P:Ol1I0-garden-8B;;';

async function openCard(page, { fg } = {}) {
  await openApp(page);
  if (fg) await page.locator('#fgColor').evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, fg);
  await page.locator('#tab-wifi').click();
  const button = page.getByRole('button', { name: 'Print WiFi card' });
  await expect(button).toBeDisabled(); // no network name yet
  await page.locator('#wifi-ssid').fill(SSID);
  await page.locator('#wifi-password').fill(PASSWORD);
  await expect(button).toBeEnabled();
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await button.click();
  await expect(page.getByRole('dialog', { name: 'Print a WiFi card' })).toBeVisible();
}

// The QR code on a card, decoded from its SVG with both readers.
async function decodeCardCode(cardImg) {
  const src = await cardImg.getAttribute('src');
  const svg = decodeURIComponent(src.slice(src.indexOf(',') + 1));
  return decodeBoth(svgToPixels(svg, 512));
}

test.describe('the dialog', () => {
  test('opens from the WiFi tab, closes with Escape, and returns focus', async ({ page }) => {
    await openCard(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Print WiFi card' })).toBeFocused();
  });

  test('the preview shows the network, the password in a monospace font, and the hint', async ({ page }) => {
    await openCard(page);
    const card = page.locator('#cardPreview .wifi-card');
    await expect(card.locator('.wifi-card-ssid')).toHaveText(SSID); // plain text, not HTML
    await expect(card.locator('b')).toHaveCount(0);
    await expect(card.locator('.wifi-card-password')).toHaveText(PASSWORD);
    await expect(card).toContainText('WPA / WPA2 / WPA3');
    await expect(card).toContainText('Point your phone’s camera at the code to join.');
    await expect(card.locator('.wifi-card-key')).toHaveText('O = capital o · l = small L · 1 = one · I = capital i · 0 = zero · 8 = eight · B = capital b');
    const font = await card.locator('.wifi-card-password').evaluate((e) => [getComputedStyle(e).fontFamily, getComputedStyle(e).fontVariantNumeric]);
    expect(font[0]).toMatch(/monospace/);
    expect(font[1]).toBe('slashed-zero');
    expect(await decodeCardCode(card.locator('img'))).toEqual({ jsqr: PAYLOAD, zxing: PAYLOAD });
  });

  test('Show password on card is on by default; turning it off hides only the printed text', async ({ page }) => {
    await openCard(page);
    const option = page.getByRole('checkbox', { name: 'Show password on card' });
    await expect(option).toBeChecked();
    await option.uncheck();
    const card = page.locator('#cardPreview .wifi-card');
    await expect(card.locator('.wifi-card-password')).toHaveCount(0);
    await expect(card).not.toContainText(PASSWORD);
    // The code itself still has the password: that's how guests join.
    expect(await decodeCardCode(card.locator('img'))).toEqual({ jsqr: PAYLOAD, zxing: PAYLOAD });
  });

  test('the scan check at printed size, and a warning when the code is too small', async ({ page }) => {
    await openCard(page);
    await expect(page.locator('#cardCheck')).toHaveText('Scans at this printed size (0.88 mm per module).');
    await page.keyboard.press('Escape');
    // A very long name and password with high error correction: too dense for a business card.
    await page.locator('label[for=ecl-H]').click();
    await page.locator('#wifi-ssid').fill('x'.repeat(32));
    await page.locator('#wifi-password').fill('p;'.repeat(31) + 'q');
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Print WiFi card' }).click();
    await expect(page.locator('#cardCheck')).toContainText('The code is small on this card');
    await expect(page.locator('#cardCheck')).toHaveAttribute('data-kind', 'warn');
    await page.locator('#cardSize').selectOption('a6');
    await expect(page.locator('#cardCheck')).toContainText('Scans at this printed size');
  });

  test('sizes, paper and several per page', async ({ page }) => {
    await openCard(page);
    const several = page.getByRole('checkbox', { name: 'Several per page, with cut lines' });
    await page.locator('#cardSize').selectOption('business');
    await expect(page.locator('#cardPaperField')).toBeHidden();
    await several.check();
    await expect(page.locator('#cardPaperField')).toBeVisible();
    await page.locator('#cardPaper').selectOption('a4');
    await expect(page.locator('#cardSeveralNote')).toHaveText('10 cards fit on one A4 sheet, with cut lines between them.');
    await page.locator('#cardSize').selectOption('a6');
    await expect(page.locator('#cardSeveralNote')).toContainText('2 cards fit on one A4 sheet');
    await page.locator('#cardSize').selectOption('page');
    await expect(several).toBeDisabled();
    await expect(page.locator('#cardSeveralNote')).toHaveText('A full page is one card per sheet.');
  });
});

test.describe('printing', () => {
  test('prints only the cards, black on white, with the right @page, then cleans up', async ({ page, browserName }) => {
    await openCard(page, { fg: '#1a3d7c' });
    await page.getByRole('checkbox', { name: 'Several per page, with cut lines' }).check();
    await page.locator('#cardPaper').selectOption('a4');
    await page.getByRole('button', { name: 'Print', exact: true }).click();
    expect(await page.evaluate(() => window.__printed)).toBe(1);
    await expect(page.locator('#printArea .wifi-card.cut')).toHaveCount(10);
    expect(await page.locator('#printPage').textContent()).toBe('@page { size: A4; margin: 6mm; }');
    await expect(page.locator('html')).toHaveClass(/printing-card/);

    // In print media only the cards show, black on white, whatever the chosen color and theme.
    await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
    await expect(page.locator('#main')).toBeHidden();
    const first = page.locator('#printArea .wifi-card').first();
    await expect(first).toBeVisible();
    expect(await first.evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor])).toEqual(['rgb(0, 0, 0)', 'rgb(255, 255, 255)']);
    const svg = decodeURIComponent((await first.locator('img').getAttribute('src')).split(',')[1]);
    expect(svg).toContain('fill="#000000"');
    expect(svg).toContain('fill="#ffffff"');
    // Decode the printed card as the browser renders it for print.
    const shot = PNG.sync.read(await first.locator('.wifi-card-qr').screenshot());
    expect(await decodeBoth({ data: new Uint8ClampedArray(shot.data), width: shot.width, height: shot.height }), browserName)
      .toEqual({ jsqr: PAYLOAD, zxing: PAYLOAD });

    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('#printArea')).toBeEmpty();
    expect(await page.locator('#printPage').textContent()).toBe('');
    await expect(page.locator('html')).not.toHaveClass(/printing-card/);
  });

  test('in the dark theme the card prints with a light color scheme', async ({ page }) => {
    await openCard(page);
    await page.keyboard.press('Escape');
    await page.getByRole('radio', { name: 'Dark theme' }).check();
    await page.getByRole('button', { name: 'Print WiFi card' }).click();
    await page.getByRole('checkbox', { name: 'Several per page, with cut lines' }).check();
    await page.getByRole('button', { name: 'Print', exact: true }).click();
    await page.emulateMedia({ media: 'print' });
    // The dark theme's color-scheme: dark made Chromium paint the 6 mm @page margin dark.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.emulateMedia({ media: 'screen' });
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark');
  });

  test('printing the page normally (not a card) still prints the page', async ({ page }) => {
    await openApp(page);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#main')).toBeVisible();
  });

  test('the card is never saved anywhere', async ({ page }) => {
    await openCard(page);
    // Let the code's own history entry save first (1.5 s after the last edit),
    // or under load it can land during the test and look like the card saved.
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('quickqr-history') || '[]').length), { timeout: 5000 }).toBe(1);
    const before = await page.evaluate(() => ({ ...localStorage }));
    await page.getByRole('button', { name: 'Print', exact: true }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before);
    await expect(page.locator('#cardPreview')).toBeEmpty();
  });
});

test.describe('styled codes on the card', () => {
  const setValue = (page, sel, v) => page.locator(sel).evaluate((el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  const logoPng = async (page) => Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 60;
    const x = c.getContext('2d');
    x.fillStyle = '#333333';
    x.fillRect(0, 0, 60, 60);
    return c.toDataURL('image/png').split(',')[1];
  }), 'base64');

  test('the card keeps the module and corner shapes, always black on white, with no gradient', async ({ page }) => {
    await openApp(page);
    await page.locator('#tab-wifi').click();
    await page.locator('#wifi-ssid').fill(SSID);
    await page.locator('#wifi-password').fill(PASSWORD);
    await page.locator('label[for="modules-dots"]').click();
    await page.locator('label[for="eyeFrame-circle"]').click();
    await page.locator('label[for="eyeBall-dot"]').click();
    await page.locator('label[for="fill-radial"]').click();
    await page.getByRole('checkbox', { name: 'Separate color for the corners' }).check();
    await setValue(page, '#eyeColor', '#555555');
    await setValue(page, '#fgColor', '#1a3d7c');
    await page.waitForTimeout(400);
    await page.evaluate(() => { window.print = () => {}; });
    await page.getByRole('button', { name: 'Print WiFi card' }).click();
    const img = page.locator('#cardPreview .wifi-card img');
    const svg = decodeURIComponent((await img.getAttribute('src')).split(',')[1]);
    expect(svg).not.toMatch(/Gradient|#1a3d7c|#555555/);
    expect([...svg.matchAll(/fill="([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(['#000000', '#ffffff']);
    expect(svg).toMatch(/a\.42\.42 0 1 1/); // the dots are still dots
    expect(await decodeCardCode(img)).toEqual({ jsqr: PAYLOAD, zxing: PAYLOAD });
    await expect(page.locator('#cardCheck')).toHaveAttribute('data-kind', 'ok');
  });

  test('the logo is printed where the code still scans with it, and left off (with a note) where it doesn’t', async ({ page }) => {
    await openApp(page);
    await page.locator('#tab-wifi').click();
    await page.locator('#wifi-ssid').fill(SSID);
    await page.locator('#wifi-password').fill(PASSWORD);
    await page.locator('#logoFile').setInputFiles({ name: 'l.png', mimeType: 'image/png', buffer: await logoPng(page) });
    await expect(page.locator('#logoOptions')).toBeVisible();
    await page.evaluate(() => { window.print = () => {}; });
    await page.getByRole('button', { name: 'Print WiFi card' }).click();
    await page.locator('#cardSize').selectOption('page');
    const img = page.locator('#cardPreview .wifi-card img');
    await expect(page.locator('#cardCheck')).not.toContainText('logo');
    expect(decodeURIComponent((await img.getAttribute('src')).split(',')[1])).toContain('<image ');
    expect(await decodeCardCode(img)).toEqual({ jsqr: PAYLOAD, zxing: PAYLOAD });
    await page.keyboard.press('Escape');

    // Where the code doesn't scan with the logo, the card leaves it off. The
    // check is made to fail for drawings with a logo (real scanning is checked
    // above), so this tests the decision itself.
    await page.evaluate(() => {
      const draw = Render.drawToCanvas;
      const check = Scan.check;
      let lastHadLogo = false;
      Render.drawToCanvas = (canvas, qr, size, style, bg) => { lastHadLogo = !!(style && style.logo); return draw(canvas, qr, size, style, bg); };
      Scan.check = (img, ctx) => (lastHadLogo ? { status: 'unreadable', reason: null, message: '' } : check(img, ctx));
    });
    await page.getByRole('button', { name: 'Print WiFi card' }).click();
    await page.locator('#cardSize').selectOption('business');
    await expect(page.locator('#cardCheck')).toContainText('The logo is left off this card: at this size the code doesn’t scan with it.');
    await expect(page.locator('#cardCheck')).toHaveAttribute('data-kind', 'warn');
    expect(decodeURIComponent((await img.getAttribute('src')).split(',')[1])).not.toContain('<image ');
  });
});
