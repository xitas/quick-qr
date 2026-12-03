// The printable WiFi card: layout, printed module size, scanning at the real
// printed size, and the key for easily confused characters.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { QrTypes, Render } = require('../helpers/app.js');
const { fakeCanvas, decodeBoth } = require('../helpers/pixels.js');
const WifiCard = require(path.join(__dirname, '..', '..', 'assets', 'js', 'card.js'));

describe('layout', () => {
  test('one card per page uses a page the size of the card', () => {
    assert.deepEqual(
      { ...WifiCard.layout({ size: 'business' }) },
      { size: 'business', paper: 'a4', several: false, cardW: 85, cardH: 55, qrMm: 36, cols: 1, rows: 1, perPage: 1,
        page: 'size: 85mm 55mm; margin: 0', canTile: true, tileCount: 10 },
    );
    assert.equal(WifiCard.layout({ size: 'a6' }).page, 'size: 105mm 148mm; margin: 0');
  });

  test('several per page tiles as many as fit inside 6 mm margins, turning the sheet if more fit', () => {
    const cases = [
      ['business', 'a4', 10, '2x5', 'size: A4; margin: 6mm'],
      ['business', 'letter', 9, '3x3', 'size: letter landscape; margin: 6mm'],
      ['a6', 'a4', 2, '2x1', 'size: A4 landscape; margin: 6mm'],
      ['a6', 'letter', 2, '2x1', 'size: letter landscape; margin: 6mm'],
    ];
    for (const [size, paper, perPage, grid, page] of cases) {
      const l = WifiCard.layout({ size, paper, several: true });
      assert.equal(l.several, true, `${size} on ${paper}`);
      assert.equal(l.perPage, perPage, `${size} on ${paper}`);
      assert.equal(`${l.cols}x${l.rows}`, grid, `${size} on ${paper}`);
      assert.equal(l.page, page, `${size} on ${paper}`);
      // Every card fits on the sheet inside its margins.
      const [pw, ph] = page.includes('landscape')
        ? [WifiCard.PAPERS[paper].h, WifiCard.PAPERS[paper].w] : [WifiCard.PAPERS[paper].w, WifiCard.PAPERS[paper].h];
      assert.ok(l.cols * l.cardW <= pw - 12 && l.rows * l.cardH <= ph - 12, `${size} on ${paper}`);
    }
  });

  test('a full page is one card on A4 or Letter, never tiled', () => {
    assert.equal(WifiCard.layout({ size: 'page', paper: 'a4', several: true }).page, 'size: A4; margin: 0');
    assert.equal(WifiCard.layout({ size: 'page', paper: 'letter' }).page, 'size: letter; margin: 0');
    assert.equal(WifiCard.layout({ size: 'page', several: true }).perPage, 1);
  });

  test('Letter for the US and Canada, A4 elsewhere', () => {
    assert.equal(WifiCard.defaultPaper('en-US'), 'letter');
    assert.equal(WifiCard.defaultPaper('fr-CA'), 'letter');
    for (const l of ['en-GB', 'ur-PK', 'de-DE', 'en', '', undefined]) assert.equal(WifiCard.defaultPaper(l), 'a4', String(l));
  });
});

describe('printed size', () => {
  test('module size in millimetres, including the quiet zone', () => {
    assert.equal(WifiCard.moduleMm(36, 37), 36 / 45);
  });

  test('advice: fine, too small, or didn’t scan', () => {
    assert.deepEqual({ ...WifiCard.sizeAdvice(36, 29) }, { ok: true, mm: 36 / 37, message: 'Scans at this printed size (0.97 mm per module).' });
    assert.equal(WifiCard.sizeAdvice(36, 77).message, 'The code is small on this card (0.42 mm per module), so some phones may not scan it. Choose a bigger card size.');
    assert.equal(WifiCard.sizeAdvice(36, 29, false).ok, false);
    assert.match(WifiCard.sizeAdvice(36, 29, false).message, /^The code didn’t scan at this printed size/);
  });

  // Draw the card's code at its printed size at 150 dpi, like the app's check.
  async function scanAtPrintedSize(payload, qrMm) {
    const qr = Render.createQr(payload, 'M');
    const px = Math.round((qrMm / 25.4) * 150);
    const canvas = fakeCanvas();
    Render.drawToCanvas(canvas, qr, px, '#000000', '#ffffff');
    return { decoded: await decodeBoth({ data: canvas.data, width: px, height: px }), count: qr.getModuleCount() };
  }

  test('a typical WiFi code scans at every card size, with both readers', async () => {
    const { payload } = QrTypes.TYPES.wifi.build({ ssid: 'Café Guest WiFi', security: 'WPA', password: 'Ol1I0-garden-8B', hidden: false });
    for (const size of ['business', 'a6', 'page']) {
      const qrMm = WifiCard.SIZES[size].qr;
      const { decoded, count } = await scanAtPrintedSize(payload, qrMm);
      assert.deepEqual(decoded, { jsqr: payload, zxing: payload }, size);
      assert.equal(WifiCard.sizeAdvice(qrMm, count).ok, true, size);
    }
  });

  test('a very long network name and password are flagged as too small on a business card', () => {
    const { payload } = QrTypes.TYPES.wifi.build({ ssid: 'x'.repeat(32), security: 'WPA', password: 'p;'.repeat(31) + 'q', hidden: false });
    const count = Render.createQr(payload, 'H').getModuleCount();
    assert.equal(WifiCard.sizeAdvice(WifiCard.SIZES.business.qr, count).ok, false);
    assert.equal(WifiCard.sizeAdvice(WifiCard.SIZES.a6.qr, count).ok, true); // a bigger card fixes it
  });
});

describe('the password key', () => {
  test('explains characters that are easy to confuse, in order of appearance', () => {
    assert.deepEqual(WifiCard.confusables('Ol1I0-garden-8B'), [
      'O = capital o', 'l = small L', '1 = one', 'I = capital i', '0 = zero', '8 = eight', 'B = capital b',
    ]);
    assert.deepEqual(WifiCard.confusables('5S|2Z'), ['5 = five', 'S = capital s', '| = vertical bar', '2 = two', 'Z = capital z']);
  });

  test('says nothing when there is nothing to confuse', () => {
    assert.deepEqual(WifiCard.confusables('garden-party'), []);
    assert.deepEqual(WifiCard.confusables(''), []);
    assert.deepEqual(WifiCard.confusables(undefined), []);
  });

  test('security labels', () => {
    assert.equal(WifiCard.securityLabel('WPA'), 'WPA / WPA2 / WPA3');
    assert.equal(WifiCard.securityLabel('WEP'), 'WEP');
    assert.equal(WifiCard.securityLabel('nopass'), 'None (open network)');
  });
});

describe('the card’s look', () => {
  test('keeps the shapes, prints black on white with the standard margin, and drops everything else', () => {
    const style = {
      fg: '#1a3d7c', bg: '#fdf6e3', modules: 'dots', eyeFrame: 'circle', eyeBall: 'dot', eyeColor: '#aa3300',
      gradient: { type: 'linear', to: '#ff0000', angle: 30 }, transparent: true, quiet: 1,
      logo: { href: 'data:image/png;base64,AA==', width: 1, height: 1 },
    };
    assert.deepEqual(WifiCard.cardStyle(style), { fg: '#000000', bg: '#ffffff', quiet: 4, modules: 'dots', eyeFrame: 'circle', eyeBall: 'dot' });
    assert.deepEqual(WifiCard.cardStyle(undefined), { fg: '#000000', bg: '#ffffff', quiet: 4, modules: undefined, eyeFrame: undefined, eyeBall: undefined });
  });
});
