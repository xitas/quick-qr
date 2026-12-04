// Batch mode: CSV in (paste or upload), columns matched, every row checked,
// a ZIP of codes out (every file read back), Cancel, the print sheet, and
// nothing saved.
'use strict';

const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { unzipSync, strFromU8 } = require('fflate');
const { openApp, saveDownload } = require('./helpers.js');
const { decodeBoth, pngToPixels, svgToPixels } = require('../helpers/pixels.js');

const WIFI_CSV = '﻿Network;Password;Security;File name;Label\n' +
  'Office;"correct;horse 9";WPA2;front desk;Front desk\n' +
  'Guests;welcome-2026;WPA;;Guest WiFi\n' +
  'Lab;;none;lab;\n' +
  ';missing-name;WPA;;\n' +
  'Office;another-pass;WPA;front desk;Second office\n';

async function openBatch(page, mode) {
  await openApp(page, mode);
  await page.getByRole('radio', { name: 'Batch' }).check();
  await expect(page.locator('#batchView')).toBeVisible();
}

async function paste(page, csv) {
  await page.locator('#batchText').fill(csv);
  await expect(page.locator('#batchSetup')).toBeVisible();
}

test.describe('Batch mode', () => {
  test('pasting a CSV: the type and columns are guessed, and every row is checked', async ({ page }) => {
    await openBatch(page);
    await expect(page.locator('#readView')).toBeHidden();
    await expect(page.locator('.form-col')).toBeHidden();
    await paste(page, WIFI_CSV);
    await expect(page.locator('#batchStatus')).toHaveText('Read 5 rows, separated by semicolons.');
    await expect(page.locator('#batchType')).toHaveValue('wifi');
    await expect(page.locator('#batchCol-ssid')).toHaveValue('0');
    await expect(page.locator('#batchCol-password')).toHaveValue('1');
    await expect(page.locator('#batchCol-security')).toHaveValue('2');
    await expect(page.locator('#batchCol-name')).toHaveValue('3');
    await expect(page.locator('#batchCol-caption')).toHaveValue('4');
    await expect(page.locator('#batchSummary')).toHaveText('4 codes ready, 1 row skipped (see the table).');
    const rows = page.locator('#batchTable tbody tr');
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(3)).toHaveAttribute('data-ok', 'false');
    await expect(rows.nth(3).locator('td').nth(1)).toHaveText(/^⚠ /);
    // File names: the name column, made unique; from the content where it's empty.
    await expect(rows.locator('td:nth-child(4)')).toHaveText(['front-desk', 'qr-wifi-Guests', 'lab', '—', 'front-desk-2']);

    // Changing a column rechecks: without the network name every row fails.
    await page.locator('#batchCol-ssid').selectOption('-1');
    await expect(page.locator('#batchSummary')).toHaveText('0 codes ready, 5 rows skipped (see the table).');
    await expect(page.locator('#batchZip')).toBeDisabled();
  });

  test('uploading a CSV file with quotes, line breaks and tabs', async ({ page }) => {
    await openBatch(page);
    const tsv = 'Text\tFile name\n"Line one\nline two"\tmulti\n"He said ""hi"""\tquote\n';
    await page.locator('#batchFile').setInputFiles({ name: 'codes.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(tsv) });
    await expect(page.locator('#batchStatus')).toHaveText('Read 2 rows, separated by tabs.');
    await expect(page.locator('#batchType')).toHaveValue('text');
    await expect(page.locator('#batchTable tbody tr td:nth-child(3)')).toHaveText(['Line one\nline two', 'He said "hi"']);
  });

  for (const mode of ['http', 'file']) {
    test(`the ZIP holds a file per valid row, each reading back as its own row (${mode === 'http' ? 'from a server' : 'from file://'})`, async ({ page, browserName }, testInfo) => {
      test.slow(); // eight files, each read with two readers
      await openBatch(page, mode);
      await paste(page, WIFI_CSV);
      await page.locator('#batchSvg').check();
      const zipPath = testInfo.outputPath('codes.zip');
      const dl = await saveDownload(page, '#batchZip', zipPath);
      expect(dl.suggestedFilename()).toBe('qr-codes-wifi.zip');
      await expect(page.locator('#batchStatus')).toHaveText('ZIP downloaded: 4 codes (PNG and SVG).');
      // The files are made in a worker; Chromium can't start one from a file://
      // page, so there they're made in the page, a few at a time.
      await expect(page.locator('#batchStatus')).toHaveAttribute('data-engine', mode === 'file' && browserName === 'chromium' ? 'page' : 'worker');
      const files = unzipSync(new Uint8Array(fs.readFileSync(zipPath)));
      expect(Object.keys(files).sort()).toEqual(['front-desk-2.png', 'front-desk-2.svg', 'front-desk.png', 'front-desk.svg', 'lab.png', 'lab.svg', 'qr-wifi-Guests.png', 'qr-wifi-Guests.svg']);
      const expected = {
        'front-desk': 'WIFI:T:WPA;S:Office;P:correct\\;horse 9;;',
        'qr-wifi-Guests': 'WIFI:T:WPA;S:Guests;P:welcome-2026;;',
        lab: 'WIFI:T:nopass;S:Lab;;',
        'front-desk-2': 'WIFI:T:WPA;S:Office;P:another-pass;;',
      };
      for (const [base, payload] of Object.entries(expected)) {
        expect(await decodeBoth(pngToPixels(Buffer.from(files[`${base}.png`]))), base).toEqual({ jsqr: payload, zxing: payload });
        expect(await decodeBoth(svgToPixels(strFromU8(files[`${base}.svg`]), 512)), base).toEqual({ jsqr: payload, zxing: payload });
      }
    });
  }

  test('Cancel stops a long build, and nothing is downloaded', async ({ page }) => {
    await openBatch(page);
    const csv = 'url\n' + Array.from({ length: 1000 }, (_, i) => `https://example.com/item/${i}`).join('\n');
    await paste(page, csv);
    await expect(page.locator('#batchSummary')).toHaveText('1000 codes ready.');
    let downloads = 0;
    page.on('download', () => { downloads++; });
    await page.locator('#batchSvg').check();
    await page.locator('#batchZip').click();
    await expect(page.locator('#batchProgress')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('#batchStatus')).toHaveText('Cancelled. No file was made.');
    await expect(page.locator('#batchProgress')).toBeHidden();
    await expect(page.locator('#batchZip')).toBeEnabled();
    await page.waitForTimeout(1000);
    expect(downloads).toBe(0);
  });

  test('more than 1,000 rows: only the first 1,000 are used', async ({ page }) => {
    await openBatch(page);
    await paste(page, 'text\n' + Array.from({ length: 1005 }, (_, i) => `row ${i}`).join('\n'));
    await expect(page.locator('#batchSummary')).toHaveText('1000 codes ready. Only the first 1,000 rows are used.');
  });

  test('the print sheet: codes with captions and cut lines, several per page, black on white', async ({ page }) => {
    await openBatch(page);
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    const csv = 'url,caption\n' + Array.from({ length: 20 }, (_, i) => `https://example.com/p/${i},Item ${i + 1}`).join('\n');
    await paste(page, csv);
    await page.getByRole('button', { name: 'Print sheet' }).click();
    expect(await page.evaluate(() => window.__printed)).toBe(1);
    await expect(page.locator('#printArea .batch-tile.cut')).toHaveCount(20);
    await expect(page.locator('#printArea .print-sheet')).toHaveCount(2); // 15 on an A4 sheet, or 16 on Letter
    await expect(page.locator('#printArea .batch-tile-caption').first()).toHaveText('Item 1');
    const svg = decodeURIComponent((await page.locator('#printArea img').first().getAttribute('src')).split(',')[1]);
    expect([...svg.matchAll(/fill="([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(['#000000', '#ffffff']);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#main')).toBeHidden();
    await expect(page.locator('#printArea .batch-tile').first()).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('#printArea')).toBeEmpty();
  });

  test('batch data, including WiFi passwords, is never saved; the mode is remembered', async ({ page }) => {
    await openBatch(page);
    await paste(page, WIFI_CSV);
    await expect(page.locator('#batchSummary')).toContainText('4 codes ready');
    const saved = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(saved).not.toMatch(/correct|horse|welcome|Office|Guests/);
    expect(JSON.parse(saved)['quickqr-mode']).toBe('batch');
    await page.reload();
    await expect(page.locator('#batchView')).toBeVisible();
    await expect(page.locator('#batchText')).toHaveValue('');
  });
});
