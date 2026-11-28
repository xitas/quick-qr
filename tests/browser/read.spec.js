// Read mode: read QR codes from images (upload, paste, drop) and show them safely.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp } = require('./helpers.js');

const NOT_FOUND = 'No QR code found. Try a sharper, closer photo with the whole code in view.';

// An image of a QR code, drawn in the page by the app's own Render.
// Options: size of the code, canvas width/height (the code is centered),
// JPEG or PNG, and a busy background for "photos".
async function qrImage(page, payload, opts = {}) {
  const b64 = await page.evaluate(({ payload, opts }) => {
    const { size = 360, width = size + 40, height = size + 40, type = 'image/png', photo = false, at = null } = opts;
    const code = document.createElement('canvas');
    if (payload !== null) Render.drawToCanvas(code, Render.createQr(payload, 'M'), size, '#000000', '#ffffff');
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const ctx = c.getContext('2d');
    if (photo) {
      // A gray gradient with some texture, like a desk under the code.
      const g = ctx.createLinearGradient(0, 0, width, height);
      g.addColorStop(0, '#8a8580');
      g.addColorStop(1, '#5d5a57');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
      for (let i = 0; i < 4000; i++) {
        ctx.fillStyle = `rgba(${(i * 37) % 255},${(i * 53) % 255},${(i * 91) % 255},0.15)`;
        ctx.fillRect((i * 7919) % width, (i * 104729) % height, 6, 6);
      }
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
    }
    if (payload !== null) {
      const [x, y] = at || [(width - size) / 2, (height - size) / 2];
      ctx.drawImage(code, x, y);
    }
    return c.toDataURL(type, 0.92).split(',')[1];
  }, { payload, opts });
  return Buffer.from(b64, 'base64');
}

// Add an EXIF block with the given orientation to a JPEG (6 = rotate 90° clockwise).
function withExifOrientation(jpeg, orientation) {
  const tiff = Buffer.from([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // "MM", 42, IFD at offset 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, orientation >> 8, orientation & 0xff, 0x00, 0x00, // Orientation, SHORT, 1
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
  const len = payload.length + 2;
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, len >> 8, len & 0xff]), payload]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

async function openRead(page, mode = 'http') {
  const info = await openApp(page, mode);
  await page.getByRole('radio', { name: 'Read' }).check();
  await expect(page.locator('#readView')).toBeVisible();
  return info;
}

async function upload(page, buffer, name = 'qr.png', mimeType = 'image/png') {
  await page.locator('#readFile').setInputFiles({ name, mimeType, buffer });
}

const result = (page) => page.locator('#readResult');
const fieldValue = (page, label) => page.locator('#readFields dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]').locator('.field-value');

async function readCode(page, payload, opts) {
  await upload(page, await qrImage(page, payload, opts));
  await expect(page.locator('#readStatus')).toHaveText(/^QR code found: /, { timeout: 15000 });
  await expect(result(page)).toBeVisible();
  await expect(page.locator('#readRaw')).toHaveText(payload);
}

test.describe('Create / Read switch', () => {
  test('keyboard accessible, remembered, and applied before first paint', async ({ page }) => {
    await openApp(page);
    await expect(page.getByRole('radio', { name: 'Create' })).toBeChecked();
    await expect(page.locator('#readView')).toBeHidden();
    await page.getByRole('radio', { name: 'Create' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Read' })).toBeChecked();
    await expect(page.locator('#readView')).toBeVisible();
    await expect(page.locator('#qrForm')).toBeHidden();
    await expect(page.locator('#historyList')).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('quickqr-mode'))).toBe('read');

    await page.addInitScript(() => {
      new MutationObserver((_, obs) => {
        if (document.body) { window.__firstMode = document.documentElement.dataset.mode; obs.disconnect(); }
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    expect(await page.evaluate(() => window.__firstMode)).toBe('read');
    await expect(page.getByRole('radio', { name: 'Read' })).toBeChecked();
    await expect(page.locator('#readView')).toBeVisible();

    await page.getByRole('radio', { name: 'Create' }).check();
    await page.reload();
    await expect(page.locator('#qrForm')).toBeVisible();
  });
});

test.describe('every type', () => {
  test('link: the domain is emphasized and opening needs a click', async ({ page, context }) => {
    await openRead(page);
    await readCode(page, 'https://example.com/menu?table=7');
    await expect(page.locator('#readTitle')).toHaveText('Link');
    await expect(page.locator('#readLink')).toHaveText('https://example.com/menu?table=7');
    await expect(page.locator('#readLink strong')).toHaveText('example.com');
    const open = page.getByRole('link', { name: 'Open link' });
    await expect(open).toHaveAttribute('href', 'https://example.com/menu?table=7');
    await expect(open).toHaveAttribute('target', '_blank');
    await expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    expect(context.pages()).toHaveLength(1); // nothing opened by itself
  });

  test('WiFi: network, security, and a hidden password with Show and Copy', async ({ page, context, browserName }) => {
    if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openRead(page);
    await readCode(page, 'WIFI:T:WPA;S:Home Net;P:secret12;H:true;;');
    await expect(page.locator('#readTitle')).toHaveText('WiFi network');
    await expect(fieldValue(page, 'Network')).toHaveText('Home Net');
    await expect(fieldValue(page, 'Security')).toHaveText('WPA / WPA2 / WPA3');
    await expect(fieldValue(page, 'Hidden network')).toHaveText('Yes');
    const password = fieldValue(page, 'Password');
    await expect(password).toHaveText('••••••••');
    const show = page.getByRole('button', { name: 'Show password' });
    await expect(show).toHaveAttribute('aria-pressed', 'false');
    await show.click();
    await expect(password).toHaveText('secret12');
    await expect(show).toHaveAttribute('aria-pressed', 'true');
    await show.click();
    await expect(password).toHaveText('••••••••');
    if (browserName === 'chromium') {
      await page.getByRole('button', { name: 'Copy password' }).click();
      await expect(page.locator('#readActionStatus')).toHaveText('Password copied');
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('secret12');
    }
  });

  test('contact: fields and Download .vcf', async ({ page }) => {
    await openRead(page);
    const vcard = 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nORG:Acme\\, Inc\r\nTEL;TYPE=CELL:+15551234567\r\nEMAIL:jane@example.com\r\nEND:VCARD';
    await readCode(page, vcard);
    await expect(page.locator('#readTitle')).toHaveText('Contact');
    await expect(fieldValue(page, 'Name')).toHaveText('Jane Doe');
    await expect(fieldValue(page, 'Phone')).toHaveText('+15551234567');
    await expect(fieldValue(page, 'Email')).toHaveText('jane@example.com');
    await expect(fieldValue(page, 'Company')).toHaveText('Acme, Inc');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download .vcf' }).click()]);
    expect(dl.suggestedFilename()).toBe('Jane-Doe.vcf');
    const file = test.info().outputPath('jane.vcf');
    await dl.saveAs(file);
    expect(require('node:fs').readFileSync(file, 'utf8')).toBe(vcard);
  });

  const simple = [
    ['email', 'mailto:hi@example.com?subject=Hello%20%F0%9F%98%80&body=See%20you', 'Email', [['To', 'hi@example.com'], ['Subject', 'Hello 😀'], ['Message', 'See you']]],
    ['phone', 'tel:+15551234567', 'Phone number', [['Number', '+15551234567']]],
    ['SMS', 'SMSTO:+15551234567:Running late', 'Text message', [['Number', '+15551234567'], ['Message', 'Running late']]],
    ['location', 'geo:51.5007,-0.1246?q=Big+Ben', 'Location', [['Latitude', '51.5007'], ['Longitude', '-0.1246'], ['Label', 'Big Ben']]],
    ['plain text (Urdu and emoji)', 'اردو ایک خوبصورت زبان ہے 😀', 'Text', []],
  ];
  for (const [name, payload, title, fields] of simple) {
    test(name, async ({ page }) => {
      await openRead(page);
      await readCode(page, payload);
      await expect(page.locator('#readTitle')).toHaveText(title);
      for (const [label, value] of fields) await expect(fieldValue(page, label)).toHaveText(value);
      await expect(page.getByRole('link', { name: 'Open link' })).toHaveCount(0);
    });
  }

  test('Copy text copies the raw text exactly', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Playwright can only read the clipboard in Chromium');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openRead(page);
    await readCode(page, 'Line 1\nLine 2 😀');
    await page.getByRole('button', { name: 'Copy text' }).click();
    await expect(page.locator('#readActionStatus')).toHaveText('Text copied');
    // The Windows clipboard turns line breaks into CRLF by itself, so compare without it.
    expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe('Line 1\nLine 2 😀');
  });
});

test.describe('photos', () => {
  test('a rotated phone photo is read upright (EXIF orientation)', async ({ page }) => {
    await openRead(page);
    // Stored landscape (640 × 360) with orientation 6: it should show as portrait.
    const jpeg = await qrImage(page, 'https://example.com/rotated', { size: 300, width: 640, height: 360, type: 'image/jpeg', at: [40, 30] });
    await upload(page, withExifOrientation(jpeg, 6), 'IMG_0001.jpg', 'image/jpeg');
    await expect(page.locator('#readRaw')).toHaveText('https://example.com/rotated', { timeout: 15000 });
    const dims = await page.locator('#readPreview').evaluate((c) => [c.width, c.height]);
    expect(dims).toEqual([360, 640]);
  });

  test('a large photo is shrunk before decoding and still read', async ({ page }) => {
    await openRead(page);
    const jpeg = await qrImage(page, 'WIFI:T:WPA;S:Office;P:correct-horse-9;;', { size: 900, width: 4032, height: 3024, type: 'image/jpeg', photo: true });
    await upload(page, jpeg, 'IMG_4032.jpg', 'image/jpeg');
    await expect(page.locator('#readTitle')).toHaveText('WiFi network', { timeout: 20000 });
    const dims = await page.locator('#readPreview').evaluate((c) => [c.width, c.height]);
    expect(dims).toEqual([1600, 1200]);
  });
});

test.describe('hostile payloads', () => {
  test('HTML is shown as text and never run', async ({ page }) => {
    const { errors } = await openRead(page);
    const html = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script><b>bold</b>';
    await readCode(page, html);
    await expect(page.locator('#readRaw')).toHaveText(html);
    await expect(result(page).locator('img, script, b')).toHaveCount(0);
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();
    expect(errors).toEqual([]);
  });

  for (const payload of ['javascript:window.__xss=1', 'data:text/html,<script>alert(1)</script>']) {
    test(`${payload.split(':')[0]}: links are warned about and can’t be opened`, async ({ page }) => {
      await openRead(page);
      await readCode(page, payload);
      await expect(page.locator('#readWarnings .message')).toContainText('This isn’t a web address');
      await expect(page.getByRole('link', { name: 'Open link' })).toHaveCount(0);
      await expect(page.locator('#readView [href]')).toHaveCount(0);
      await expect(page.locator('#readLink')).toHaveText(payload);
      expect(await page.evaluate(() => window.__xss)).toBeUndefined();
    });
  }

  test('a punycode lookalike domain is decoded and flagged', async ({ page }) => {
    await openRead(page);
    await readCode(page, 'https://xn--pple-43d.com/signin');
    await expect(page.locator('#readLink strong')).toHaveText('аpple.com');
    await expect(page.locator('#readWarnings')).toContainText('It shows as аpple.com but is really xn--pple-43d.com, so it may imitate another site.');
    await expect(page.getByRole('link', { name: 'Open link' })).toHaveAttribute('href', 'https://xn--pple-43d.com/signin');
  });

  test('text before @ in a link is called out', async ({ page }) => {
    await openRead(page);
    await readCode(page, 'https://www.bank.example@evil.example/login');
    await expect(page.locator('#readLink strong')).toHaveText('evil.example');
    await expect(page.locator('#readWarnings')).toContainText('This link goes to evil.example.');
  });
});

test.describe('ways in', () => {
  async function dataTransferWith(page, buffer, name, type) {
    return page.evaluateHandle(({ b64, name, type }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name, { type }));
      return dt;
    }, { b64: buffer.toString('base64'), name, type });
  }

  // Firefox ignores clipboardData passed to the ClipboardEvent constructor, so
  // the data is attached to the event directly; the page's handler is the same.
  const paste = (page, dt) => page.evaluate((data) => {
    const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'clipboardData', { value: data });
    document.dispatchEvent(e);
  }, dt);

  test('paste an image', async ({ page }) => {
    await openRead(page);
    const png = await qrImage(page, 'pasted from the clipboard');
    await paste(page, await dataTransferWith(page, png, 'image.png', 'image/png'));
    await expect(page.locator('#readRaw')).toHaveText('pasted from the clipboard', { timeout: 15000 });
  });

  test('pasting without an image says so', async ({ page }) => {
    await openRead(page);
    const dt = await page.evaluateHandle(() => {
      const data = new DataTransfer();
      data.setData('text/plain', 'just text');
      return data;
    });
    await paste(page, dt);
    await expect(page.locator('#readStatus')).toHaveText('There’s no image on the clipboard. Copy an image of a QR code, then paste.');
  });

  test('paste does nothing in Create mode', async ({ page }) => {
    await openApp(page);
    const png = await qrImage(page, 'ignored');
    await paste(page, await dataTransferWith(page, png, 'image.png', 'image/png'));
    await expect(page.locator('#readStatus')).toBeEmpty();
  });

  test('drop an image', async ({ page }) => {
    await openRead(page);
    const png = await qrImage(page, 'dropped on the page');
    const dt = await dataTransferWith(page, png, 'dropped.png', 'image/png');
    await page.locator('#dropZone').dispatchEvent('dragenter', { dataTransfer: dt });
    await expect(page.locator('#dropZone')).toHaveClass(/dragging/);
    await page.locator('#dropZone').dispatchEvent('drop', { dataTransfer: dt });
    await expect(page.locator('#readRaw')).toHaveText('dropped on the page', { timeout: 15000 });
    await expect(page.locator('#dropZone')).not.toHaveClass(/dragging/);
  });

  test('works from file:// too', async ({ page }) => {
    await openRead(page, 'file');
    await readCode(page, 'https://example.com/from-disk');
  });
});

test.describe('nothing found', () => {
  test('an image with no QR code', async ({ page }) => {
    await openRead(page);
    await upload(page, await qrImage(page, null, { width: 800, height: 600, photo: true, type: 'image/jpeg' }), 'desk.jpg', 'image/jpeg');
    await expect(page.locator('#readStatus')).toHaveText(NOT_FOUND, { timeout: 15000 });
    await expect(result(page)).toBeHidden();
  });

  test('a file that isn’t an image', async ({ page }) => {
    await openRead(page);
    await upload(page, Buffer.from('not an image'), 'notes.txt', 'text/plain');
    await expect(page.locator('#readStatus')).toHaveText('That file isn’t an image. Choose a photo or screenshot of a QR code.');
  });

  test('a broken image file', async ({ page }) => {
    await openRead(page);
    await upload(page, Buffer.from('\x89PNG broken'), 'broken.png', 'image/png');
    await expect(page.locator('#readStatus')).toHaveText('Couldn’t open that image. Try a PNG or JPEG.', { timeout: 15000 });
  });
});

test('images are never saved and nothing is sent anywhere', async ({ page }) => {
  const { external } = await openRead(page);
  const before = await page.evaluate(() => ({ ...localStorage }));
  await readCode(page, 'WIFI:T:WPA;S:Home;P:secret12;;');
  const after = await page.evaluate(() => ({ ...localStorage }));
  expect(after).toEqual(before);
  expect(JSON.stringify(after)).not.toContain('secret12');
  expect(external).toEqual([]);
});
