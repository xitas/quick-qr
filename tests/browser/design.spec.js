// Design checks: the interface uses only grays, and all text meets WCAG AA
// contrast, in both themes and in the main states (error, warnings, history).
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp, fillSample, readHistory } = require('./helpers.js');

// States to check. Each leaves visible text in a different part of the page.
const STATES = {
  empty: async () => {},
  'code and history': async (page) => {
    await fillSample(page, 'text');
    await expect.poll(() => readHistory(page), { timeout: 5000 }).toHaveLength(1);
    await page.reload();
    await page.locator('#historyList button').first().click();
    await expect(page.locator('#actionStatus')).toHaveText('Loaded from history');
  },
  error: async (page) => {
    await page.locator('#tab-phone').click();
    await page.locator('#phone-number').fill('call me');
    await expect(page.locator('#phone-number')).toHaveAttribute('aria-invalid', 'true');
  },
  warnings: async (page) => {
    await page.locator('#text-content').fill('x'.repeat(700));
    await page.locator('#sizeRange').evaluate((el) => { el.value = '160'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#fgColor').evaluate((el) => { el.value = '#777777'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect(page.locator('#densityWarning')).not.toBeEmpty();
    await expect(page.locator('#contrastWarning')).not.toBeEmpty();
  },
  wifi: async (page) => {
    await page.locator('#tab-wifi').click();
    await page.locator('#wifi-ssid').fill('Home');
  },
  'read: link with warnings': async (page) => {
    await readGenerated(page, 'https://www.bank.example@xn--pple-43d.com/signin');
    await expect(page.locator('#readWarnings .message')).toHaveCount(2);
  },
  'read: WiFi with password shown': async (page) => {
    await readGenerated(page, 'WIFI:T:WPA;S:Home;P:secret12;H:true;;');
    await page.getByRole('button', { name: 'Show password' }).click();
  },
  'print dialog': async (page) => {
    await page.locator('#tab-wifi').click();
    await page.locator('#wifi-ssid').fill('Guest WiFi');
    await page.locator('#wifi-password').fill('Ol1I0-garden-8B');
    await page.getByRole('button', { name: 'Print WiFi card' }).click();
    await expect(page.locator('#cardCheck')).not.toBeEmpty();
  },
  'style options with a logo and warnings': async (page) => {
    await fillSample(page, 'text');
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 60;
      c.height = 60;
      const x = c.getContext('2d');
      x.fillStyle = '#444444';
      x.fillRect(0, 0, 60, 60);
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.locator('#logoFile').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await expect(page.locator('#logoOptions')).toBeVisible();
    await page.locator('label[for="eyeFrame-circle"]').click();
    await page.locator('label[for="fill-linear"]').click();
    await page.locator('label[for="modules-dots"]').click();
    await page.locator('label[for="eyeFrame-rounded"]').click();
    await page.getByRole('checkbox', { name: 'Transparent background' }).check();
    await page.locator('#quietRange').evaluate((el) => { el.value = '2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect(page.locator('#logoWarning')).not.toBeEmpty();
    await expect(page.locator('#quietWarning')).not.toBeEmpty();
  },
  'saved: a list and the Undo note': async (page) => {
    for (const [text, name] of [['https://example.com/a', 'First'], ['https://example.com/b', 'Second']]) {
      await page.locator('#text-content').fill(text);
      await page.waitForTimeout(350);
      await page.locator('#saveCode').click();
      await page.locator('#codeName').fill(name);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('#savedNote')).toHaveText(`Saved “${name}”.`);
    }
    await page.getByRole('button', { name: 'Delete “First”' }).click();
    await expect(page.locator('#savedNote')).toContainText('Undo');
  },
  'share dialog with the password warning': async (page) => {
    await page.locator('#tab-wifi').click();
    await page.locator('#wifi-ssid').fill('Office');
    await page.locator('#wifi-password').fill('correct-horse-9');
    await page.waitForTimeout(350);
    await page.locator('#shareLink').click();
    await page.getByRole('checkbox', { name: 'Include password' }).check();
    await expect(page.locator('#sharePasswordNote')).toHaveText('Anyone with the link can see the password.');
  },
  'Install app and its note': async (page) => {
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = () => {};
      e.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(e);
      const note = document.getElementById('installNote');
      note.textContent = 'Tap Share, then Add to Home Screen.';
      note.dataset.kind = 'info';
    });
    await expect(page.getByRole('button', { name: 'Install app' })).toBeVisible();
  },
  'a new version is available': async (page) => {
    // The bar as pwa-view.js shows it (the update itself is in update.spec.js).
    await page.evaluate(() => {
      document.getElementById('updateBar').hidden = false;
      document.getElementById('updateText').textContent = 'A new version is available.';
    });
    await expect(page.locator('#updateBar')).toBeVisible();
  },
  'batch: preview with an invalid row': async (page) => {
    await page.getByRole('radio', { name: 'Batch' }).check();
    await page.locator('#batchText').fill('ssid,password\nOffice,secret123\n,missing-name\nLab,lab-pass-1\n');
    await expect(page.locator('#batchSummary')).toHaveText('2 codes ready, 1 row skipped (see the table).');
  },
  'read: camera on': async (page) => {
    await page.getByRole('radio', { name: 'Read' }).check();
    // A canvas stream stands in for the camera (the design projects have no fake camera).
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const c = document.createElement('canvas');
        c.width = 640;
        c.height = 480;
        c.getContext('2d').fillRect(0, 0, 640, 480);
        return c.captureStream(5);
      };
    });
    await page.getByRole('button', { name: 'Scan with camera' }).click();
    await expect(page.locator('#cameraPanel')).toBeVisible();
  },
  'read: nothing found': async (page) => {
    await page.getByRole('radio', { name: 'Read' }).check();
    const blank = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 300;
      c.height = 200;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 300, 200);
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.locator('#readFile').setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: Buffer.from(blank, 'base64') });
    await expect(page.locator('#readStatus')).toHaveAttribute('data-kind', 'warn', { timeout: 15000 });
  },
};

// Switch to Read mode and read a QR code the page draws itself.
async function readGenerated(page, payload) {
  await page.getByRole('radio', { name: 'Read' }).check();
  const b64 = await page.evaluate((p) => {
    const c = document.createElement('canvas');
    Render.drawToCanvas(c, Render.createQr(p, 'M'), 360, '#000000', '#ffffff');
    return c.toDataURL('image/png').split(',')[1];
  }, payload);
  await page.locator('#readFile').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  await expect(page.locator('#readResult')).toBeVisible({ timeout: 15000 });
}

// Every color the interface paints, except the QR code and the color swatches,
// which show the user's own colors.
function collectColors() {
  const skip = (el) => el.closest('#qrCanvas, #readPreview, .history-item img, .logo-thumb, .preset img, input[type="color"]');
  const props = ['color', 'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color',
    'border-left-color', 'outline-color', 'text-decoration-color', 'fill', 'stroke', 'accent-color', 'caret-color',
    'box-shadow', 'column-rule-color'];
  const found = [];
  const add = (el, pseudo, prop, value) => {
    for (const m of value.matchAll(/rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-f]{3,8}\b/gi)) found.push({ where: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${pseudo || ''} ${prop}`, value: m[0] });
  };
  for (const el of [document.documentElement, ...document.querySelectorAll('body, body *')]) {
    if (skip(el)) continue;
    for (const pseudo of [null, '::before', '::after', '::placeholder', '::marker']) {
      const cs = getComputedStyle(el, pseudo);
      if (pseudo && (cs.content === 'none' || cs.content === 'normal') && pseudo !== '::placeholder') continue;
      for (const p of props) add(el, pseudo, p, cs.getPropertyValue(p));
    }
  }
  return found;
}

// WCAG contrast of every piece of visible text against what is actually behind it.
function measureContrast() {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return [r, g, b, a];
  };
  const over = ([r, g, b, a], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a)];
  const lum = (rgb) => {
    const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [h, l] = [lum(a), lum(b)].sort((x, y) => y - x); return (h + 0.05) / (l + 0.05); };
  // Background behind an element: blend the background colors of its ancestors.
  const backdrop = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const bg = parse(getComputedStyle(n).backgroundColor);
      if (bg && bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break; }
    }
    let color = [255, 255, 255];
    for (const layer of layers.reverse()) color = over(layer, color);
    return color;
  };
  const opacityOf = (el) => { let o = 1; for (let n = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false; // visually hidden text
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden]');
  };
  const results = [];
  const check = (el, text, color, pseudo = '') => {
    // Text in disabled controls, and the labels of disabled controls, is exempt
    // from WCAG 1.4.3 (inactive user interface components).
    const label = el.closest('label');
    if (el.closest(':disabled, [aria-disabled="true"]') || (label && label.control && label.control.disabled) || !visible(el)) return;
    const cs = getComputedStyle(el);
    const bg = backdrop(el);
    const fgRaw = parse(color);
    const fg = over([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * opacityOf(el)], bg);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    results.push({ text: text.trim().slice(0, 40), where: (el.id || el.className || el.tagName) + pseudo, ratio: ratio(fg, bg), min: large ? 3 : 4.5 });
  };
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg, canvas, script, style')) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent).join(' ');
    if (own) check(el, own, getComputedStyle(el).color);
    if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.value && !['color', 'range', 'checkbox', 'radio'].includes(el.type)) {
      check(el, el.value, getComputedStyle(el).color, ' value');
    }
    if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.placeholder && !el.value) {
      check(el, el.placeholder, getComputedStyle(el, '::placeholder').color, '::placeholder');
    }
    if (el.tagName === 'SELECT') check(el, el.value, getComputedStyle(el).color, ' select');
  }
  return results;
}

for (const theme of ['light', 'dark']) {
  test.describe(`${theme} theme`, () => {
    for (const [state, setup] of Object.entries(STATES)) {
      test(`only grays in the interface (${state})`, async ({ page }) => {
        test.slow(); // every element of a large page is checked; Firefox can take over 30 s under load
        await page.emulateMedia({ colorScheme: theme });
        await openApp(page);
        await setup(page);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.waitForTimeout(300); // let color transitions finish
        const colors = await page.evaluate(collectColors);
        expect(colors.length).toBeGreaterThan(50);
        const notGray = colors.filter(({ value }) => {
          const m = value.match(/rgba?\(([^)]+)\)/);
          if (!m) return true; // any other color syntax would need checking by hand
          const [r, g, b] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
          return !(r === g && g === b);
        });
        expect(notGray).toEqual([]);
      });

      test(`all text meets WCAG AA contrast (${state})`, async ({ page }) => {
        test.slow(); // every element of a large page is checked; Firefox can take over 30 s under load
        await page.emulateMedia({ colorScheme: theme });
        await openApp(page);
        await setup(page);
        await page.waitForTimeout(300);
        const results = await page.evaluate(measureContrast);
        expect(results.length).toBeGreaterThan(8); // Read mode shows less text than Create
        const failing = results.filter((r) => r.ratio < r.min).map((r) => `${r.where} "${r.text}" ${r.ratio.toFixed(2)}:1`);
        expect(failing).toEqual([]);
      });
    }
  });
}

test('every interface color is a variable from the two theme blocks', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'css', 'style.css'), 'utf8');
  const lightStart = css.indexOf(':root {');
  const darkStart = css.indexOf(':root[data-theme="dark"] {');
  const darkEnd = css.indexOf('}', darkStart);
  expect(lightStart).toBeGreaterThan(-1);
  expect(darkStart).toBeGreaterThan(lightStart);
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
  const literal = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|color-mix\(|\b(white|black|red|blue|green|yellow|orange)\b(?!-)/gi;
  // Nothing before the light block or after the dark block uses a literal color.
  expect(strip(css.slice(0, lightStart)).match(literal)).toBeNull();
  expect(strip(css.slice(darkEnd + 1)).match(literal)).toBeNull();
  // The two blocks define the same variables.
  const names = (block) => [...block.matchAll(/--([\w-]+):/g)].map((m) => m[1]).sort();
  const light = css.slice(lightStart, css.indexOf('}', lightStart));
  const dark = css.slice(darkStart, darkEnd);
  const themed = names(light).filter((n) => !['radius', 'radius-sm', 'ease'].includes(n));
  expect(names(dark)).toEqual(themed);
});
