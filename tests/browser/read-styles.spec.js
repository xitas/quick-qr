// Read mode reads every style: shapes, corner eyes, gradients, transparency
// and logos, drawn by the page itself and uploaded as images.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp } = require('./helpers.js');

const STYLES = {
  soft: { modules: 'rounded', eyeFrame: 'rounded', eyeBall: 'rounded', fg: '#2b2b2b' },
  dots: { modules: 'dots', eyeFrame: 'circle', eyeBall: 'dot' },
  'connected with a radial gradient': { modules: 'connected', eyeFrame: 'rounded', eyeBall: 'circle', gradient: { type: 'radial', to: '#5c5c5c' } },
  'linear gradient and an eye color': { modules: 'rounded', gradient: { type: 'linear', to: '#4d4d4d', angle: 135 }, eyeColor: '#333333' },
  'transparent, small margin': { modules: 'dots', transparent: true, quiet: 1 },
  'logo on a circle pad': { modules: 'dots', eyeFrame: 'circle', eyeBall: 'circle', logo: { size: 0.25, pad: 'circle' } },
  'logo with no pad': { logo: { size: 0.2, pad: 'none' } },
};

// Draw the styled code in the page (with a logo picture made there too) and return a PNG.
async function styledPng(page, payload, style) {
  const b64 = await page.evaluate(async ({ p, s }) => {
    const look = { ...s };
    if (s.logo) {
      const c = document.createElement('canvas');
      c.width = c.height = 80;
      const x = c.getContext('2d');
      x.fillStyle = '#3d3d3d';
      x.fillRect(0, 0, 80, 80);
      x.fillStyle = '#dddddd';
      x.fillRect(10, 30, 60, 20);
      const href = c.toDataURL('image/png');
      const image = new Image();
      image.src = href;
      await image.decode();
      look.logo = { ...s.logo, href, image, width: 80, height: 80 };
    }
    const canvas = document.createElement('canvas');
    Render.drawToCanvas(canvas, Render.createQr(p, s.logo ? 'H' : 'M'), 480, look);
    return canvas.toDataURL('image/png').split(',')[1];
  }, { p: payload, s: style });
  return Buffer.from(b64, 'base64');
}

for (const [name, style] of Object.entries(STYLES)) {
  test(`reads a styled code: ${name}`, async ({ page }) => {
    await openApp(page);
    await page.getByRole('radio', { name: 'Read' }).check();
    const payload = `https://example.com/read-styles?style=${encodeURIComponent(name)}`;
    await page.locator('#readFile').setInputFiles({ name: 'code.png', mimeType: 'image/png', buffer: await styledPng(page, payload, style) });
    await expect(page.locator('#readRaw')).toHaveText(payload, { timeout: 15000 });
  });
}
