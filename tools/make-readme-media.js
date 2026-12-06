#!/usr/bin/env node
'use strict';
/*
 * Takes the README's pictures with Playwright (a development dependency),
 * from the page opened from disk:
 *
 *     node tools/make-readme-media.js        (or: npm run readme-media)
 *
 *   media/hero-light.png, media/hero-dark.png   the same code in each theme
 *   media/demo.gif   type a link → pick a preset → add a logo →
 *                    "✓ Scans correctly" → download
 *
 * The files are committed. They are for the README only: the service worker
 * doesn't keep them (tools/build-sw.js lists only what the app loads).
 */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { PNG } = require('pngjs');
const gif = require('./gif.js');
const og = require('./make-og-image.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'media');
const URL_ = pathToFileURL(path.join(ROOT, 'index.html')).href;
const LINK = 'https://example.com/coffee-menu';

/** The coffee cup logo from the link preview, as a PNG file. */
function logoPng() {
  const { Resvg } = require('@resvg/resvg-js');
  return Buffer.from(new Resvg(og.logoSvg(), { fitTo: { mode: 'width', value: 256 } }).render().asPng());
}

/** A pointer that follows the mouse, since screenshots don't show the real one. */
function addPointer() {
  const make = () => {
    const p = document.createElement('div');
    p.id = '__pointer';
    p.style.cssText = 'position:fixed;left:-40px;top:-40px;width:22px;height:30px;z-index:2147483647;pointer-events:none;';
    p.innerHTML = '<svg width="22" height="30" viewBox="0 0 22 30"><path d="M2 2v22l6-6 4 9 4-2-4-9h8z" fill="#1f1f1f" stroke="#fafafa" stroke-width="2" stroke-linejoin="round"/></svg>';
    document.body.appendChild(p);
    addEventListener('mousemove', (e) => { p.style.left = e.clientX - 2 + 'px'; p.style.top = e.clientY - 2 + 'px'; }, true);
  };
  if (document.body) make(); else addEventListener('DOMContentLoaded', make);
}

const settled = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#scanCheck');
  return s && s.getAttribute('aria-busy') !== 'true' && /Scans correctly/.test(s.textContent);
}, null, { timeout: 20000 });

async function styledCode(page) {
  await page.locator('#text-content').fill(LINK);
  await page.locator('#presets .preset', { hasText: 'Dots' }).click();
  await page.locator('#logoFile').setInputFiles({ name: 'cup.png', mimeType: 'image/png', buffer: logoPng() });
  await settled(page);
}

async function heroes(browser) {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto(URL_);
    await styledCode(page);
    await page.evaluate(() => { document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `hero-${theme}.png`) });
    console.log(`media/hero-${theme}.png`);
    await context.close();
  }
}

async function demo(browser) {
  const context = await browser.newContext({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 1, colorScheme: 'light', reducedMotion: 'reduce', acceptDownloads: true });
  const page = await context.newPage();
  await page.addInitScript(addPointer);
  await page.goto(URL_);
  await page.waitForSelector('#__pointer');
  const frames = [];
  const shot = async (delay) => frames.push({ pixels: PNG.sync.read(await page.screenshot()), delay });
  const moveTo = async (locator, delay = 60) => {
    const box = await locator.boundingBox();
    const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const steps = 6;
    const from = await page.evaluate(() => { const p = document.querySelector('#__pointer'); return { x: parseFloat(p.style.left) + 2 || 480, y: parseFloat(p.style.top) + 2 || 320 }; });
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
      await shot(delay);
    }
  };
  const scrollTo = async (locator) => {
    await locator.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(150);
  };

  await page.mouse.move(480, 320);
  await shot(900);
  // Type a link.
  const field = page.locator('#text-content');
  await moveTo(field);
  await field.click();
  for (let i = 0; i < LINK.length; i += 3) {
    await field.pressSequentially(LINK.slice(i, i + 3));
    await shot(90);
  }
  await settled(page);
  await shot(1200);
  // Pick a preset.
  const dots = page.locator('#presets .preset', { hasText: 'Dots' });
  await scrollTo(dots);
  await shot(300);
  await moveTo(dots);
  await dots.click();
  await settled(page);
  await shot(1400);
  // Add a logo.
  const choose = page.locator('#logoChoose');
  await scrollTo(choose);
  await shot(300);
  await moveTo(choose);
  await page.locator('#logoFile').setInputFiles({ name: 'cup.png', mimeType: 'image/png', buffer: logoPng() });
  await page.waitForTimeout(200);
  await shot(300);
  // ✓ Scans correctly.
  await settled(page);
  // Back to the preview: the code with its logo, and the scan check under it.
  await page.locator('#qrCanvas').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(150);
  await shot(2200);
  // Download.
  const png = page.locator('#downloadPng');
  await scrollTo(png);
  await shot(300);
  await moveTo(png);
  await Promise.all([page.waitForEvent('download'), png.click()]);
  await page.waitForTimeout(400);
  await shot(2500);
  await context.close();

  const file = gif.encode(frames);
  fs.writeFileSync(path.join(OUT, 'demo.gif'), file);
  console.log(`media/demo.gif: ${frames.length} frames, ${(file.length / 1024 / 1024).toFixed(2)} MB`);
}

async function main() {
  const { chromium } = require('@playwright/test');
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    await heroes(browser);
    await demo(browser);
  } finally {
    await browser.close();
  }
}

module.exports = { logoPng };

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
