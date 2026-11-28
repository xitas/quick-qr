// Read mode with the camera. Runs in the chromium-camera and firefox-camera
// projects (see playwright.config.js):
//   Chromium: a fake camera playing a video file with a QR code in it.
//   Firefox: fake media settings (a test pattern, no QR code) for starting and
//   releasing a real camera stream.
// To read a code in both browsers, some tests replace getUserMedia with a
// canvas stream showing a QR code; the page's own code runs unchanged.
'use strict';

const { test, expect } = require('@playwright/test');
const { openApp } = require('./helpers.js');
const { FAKE_CAMERA_PAYLOAD } = require('./fake-camera.js');

// Record every stream the page gets, so the test can check each track is stopped.
function recordStreams() {
  window.__streams = [];
  window.__gumCalls = [];
  const md = navigator.mediaDevices;
  if (!md || !md.getUserMedia) return;
  const original = md.getUserMedia.bind(md);
  md.getUserMedia = async (constraints) => {
    window.__gumCalls.push(JSON.parse(JSON.stringify(constraints)));
    const stream = await (window.__fakeGetUserMedia || original)(constraints);
    window.__streams.push(stream);
    return stream;
  };
}

// A camera that films a QR code (or nothing): a canvas stream. Options can add
// a second camera, a torch, or make getUserMedia fail with an error name.
function fakeCamera({ payload = null, cameras = 1, torch = false, error = null } = {}) {
  window.__torchCalls = [];
  window.__fakeGetUserMedia = async () => {
    if (error) throw new DOMException('fake camera error', error);
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const ctx = c.getContext('2d');
    let code = null;
    const draw = () => {
      ctx.fillStyle = '#dedede';
      ctx.fillRect(0, 0, 640, 480);
      if (payload && !code && window.Render) {
        code = document.createElement('canvas');
        Render.drawToCanvas(code, Render.createQr(payload, 'M'), 320, '#000000', '#ffffff');
      }
      if (code) ctx.drawImage(code, 160, 80);
    };
    draw();
    const stream = c.captureStream(15);
    const timer = setInterval(draw, 60);
    stream.getVideoTracks()[0].addEventListener('ended', () => clearInterval(timer));
    return stream;
  };
  if (cameras > 1) {
    navigator.mediaDevices.enumerateDevices = async () => [
      { kind: 'videoinput', deviceId: 'back-camera', label: 'Back camera', groupId: 'a' },
      { kind: 'videoinput', deviceId: 'front-camera', label: 'Front camera', groupId: 'b' },
    ];
  }
  if (torch) {
    const proto = MediaStreamTrack.prototype;
    const caps = proto.getCapabilities;
    proto.getCapabilities = function () { return { ...(caps ? caps.call(this) : {}), torch: true }; };
    proto.applyConstraints = async function (c) { window.__torchCalls.push(JSON.parse(JSON.stringify(c))); };
  }
}

async function openReadWith(page, camera) {
  await page.addInitScript(recordStreams);
  if (camera) await page.addInitScript(fakeCamera, camera);
  const info = await openApp(page);
  await page.getByRole('radio', { name: 'Read' }).check();
  return info;
}

const allTracksStopped = (page) => page.evaluate(() =>
  window.__streams.length > 0 && window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended')));
const gumCalls = (page) => page.evaluate(() => window.__gumCalls.length);
const start = (page) => page.getByRole('button', { name: 'Scan with camera' }).click();

test('Chromium’s fake camera with a video file: reads the code, then releases the camera', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Firefox’s fake camera shows a test pattern, not a video file');
  await openReadWith(page);
  await start(page);
  await expect(page.locator('#readRaw')).toHaveText(FAKE_CAMERA_PAYLOAD, { timeout: 20000 });
  await expect(page.locator('#readTitle')).toHaveText('Link');
  await expect(page.locator('#cameraPanel')).toBeHidden();
  expect(await allTracksStopped(page)).toBe(true);
  // The back camera is asked for, and only video.
  expect(await page.evaluate(() => window.__gumCalls[0])).toEqual({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
  });
});

test('Firefox’s fake media: the camera starts, shows frames, and Stop releases it', async ({ page, browserName }) => {
  test.skip(browserName !== 'firefox', 'covered by the video-file test in Chromium');
  await openReadWith(page);
  await start(page);
  await expect(page.locator('#cameraPanel')).toBeVisible();
  await expect.poll(() => page.locator('#cameraVideo').evaluate((v) => v.videoWidth), { timeout: 10000 }).toBeGreaterThan(0);
  await expect(page.locator('#readStatus')).toHaveText('Point the camera at a QR code.');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('#readStatus')).toHaveText('Camera stopped.');
  expect(await allTracksStopped(page)).toBe(true);
  expect(await page.locator('#cameraVideo').evaluate((v) => v.srcObject)).toBeNull();
});

test('a QR code in front of the camera is read and shown like an image result', async ({ page }) => {
  await openReadWith(page, { payload: 'WIFI:T:WPA;S:Camera Cafe;P:secret12;;' });
  await start(page);
  await expect(page.locator('#readTitle')).toHaveText('WiFi network', { timeout: 20000 });
  await expect(page.locator('#readStatus')).toHaveText('QR code found: WiFi network');
  await expect(page.locator('#readPreview')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Scan with camera' })).toBeVisible();
  expect(await allTracksStopped(page)).toBe(true);
});

test('permission is only asked for on click', async ({ page }) => {
  await openReadWith(page, { payload: null });
  await page.waitForTimeout(300);
  expect(await gumCalls(page)).toBe(0);
  await start(page);
  await expect(page.locator('#cameraPanel')).toBeVisible();
  expect(await gumCalls(page)).toBe(1);
});

test.describe('the camera is always released', () => {
  test('on Stop', async ({ page }) => {
    await openReadWith(page, { payload: null });
    await start(page);
    await expect(page.locator('#cameraPanel')).toBeVisible();
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(page.locator('#cameraPanel')).toBeHidden();
    expect(await allTracksStopped(page)).toBe(true);
    await expect(page.getByRole('button', { name: 'Scan with camera' })).toBeFocused();
  });

  test('when leaving Read mode', async ({ page }) => {
    await openReadWith(page, { payload: null });
    await start(page);
    await expect(page.locator('#cameraPanel')).toBeVisible();
    await page.getByRole('radio', { name: 'Create' }).check();
    expect(await allTracksStopped(page)).toBe(true);
  });

  test('when the tab is hidden', async ({ page }) => {
    await openReadWith(page, { payload: null });
    await start(page);
    await expect(page.locator('#cameraPanel')).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await allTracksStopped(page)).toBe(true);
    await expect(page.locator('#readStatus')).toHaveText('The camera was turned off while the page was hidden. Start it again when you’re ready.');
  });

  test('when an image is chosen instead', async ({ page }) => {
    await openReadWith(page, { payload: null });
    await start(page);
    await expect(page.locator('#cameraPanel')).toBeVisible();
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      Render.drawToCanvas(c, Render.createQr('from a file', 'M'), 300, '#000000', '#ffffff');
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.locator('#readFile').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await expect(page.locator('#readRaw')).toHaveText('from a file', { timeout: 15000 });
    expect(await allTracksStopped(page)).toBe(true);
  });
});

test('frames are read about 10 times a second, not continuously', async ({ page }) => {
  await openReadWith(page, { payload: null });
  await page.evaluate(() => {
    window.__frames = 0;
    const original = Scan.decodeCanvas;
    Scan.decodeCanvas = (...a) => { window.__frames++; return original(...a); };
  });
  await start(page);
  await expect(page.locator('#cameraPanel')).toBeVisible();
  await page.evaluate(() => { window.__frames = 0; });
  await page.waitForTimeout(1500);
  const frames = await page.evaluate(() => window.__frames);
  expect(frames).toBeGreaterThanOrEqual(3);
  expect(frames).toBeLessThanOrEqual(16); // at most ~10 a second
  const size = await page.evaluate(() => {
    const original = Scan.decodeCanvas;
    return new Promise((resolve) => { Scan.decodeCanvas = (c) => { Scan.decodeCanvas = original; resolve([c.width, c.height]); return original(c); }; });
  });
  expect(Math.max(...size)).toBeLessThanOrEqual(640); // shrunk first
  await page.getByRole('button', { name: 'Stop' }).click();
});

test('Switch camera moves to the next camera and releases the old one', async ({ page }) => {
  await openReadWith(page, { payload: null, cameras: 2 });
  await start(page);
  const switchButton = page.getByRole('button', { name: 'Switch camera' });
  await expect(switchButton).toBeVisible();
  await switchButton.click();
  await expect.poll(() => gumCalls(page)).toBe(2);
  expect(await page.evaluate(() => window.__gumCalls[1])).toEqual({ video: { deviceId: { exact: 'front-camera' } }, audio: false });
  const firstStopped = await page.evaluate(() => window.__streams[0].getTracks().every((t) => t.readyState === 'ended'));
  expect(firstStopped).toBe(true);
  await page.getByRole('button', { name: 'Stop' }).click();
  expect(await allTracksStopped(page)).toBe(true);
});

test('the Torch button appears only where supported, and toggles', async ({ page }) => {
  await openReadWith(page, { payload: null, torch: true });
  await start(page);
  const torch = page.getByRole('button', { name: 'Torch' });
  await expect(torch).toBeVisible();
  await torch.click();
  await expect(torch).toHaveAttribute('aria-pressed', 'true');
  await torch.click();
  await expect(torch).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => window.__torchCalls)).toEqual([{ advanced: [{ torch: true }] }, { advanced: [{ torch: false }] }]);
  await page.getByRole('button', { name: 'Stop' }).click();
});

test('no Torch or Switch camera buttons when the device has neither', async ({ page }) => {
  await openReadWith(page, { payload: null });
  await start(page);
  await expect(page.locator('#cameraPanel')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Torch' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Switch camera' })).toBeHidden();
  await page.getByRole('button', { name: 'Stop' }).click();
});

test.describe('clear messages', () => {
  const cases = [
    ['NotAllowedError', 'Camera access was blocked. Allow the camera for this page in your browser settings, then try again.'],
    ['NotFoundError', 'No camera was found on this device.'],
    ['NotReadableError', 'The camera is being used by another app. Close that app, then try again.'],
    ['TypeError', 'Couldn’t start the camera. Try again, or choose or paste an image instead.'],
  ];
  for (const [error, message] of cases) {
    test(error, async ({ page }) => {
      await openReadWith(page, { error });
      await start(page);
      await expect(page.locator('#readStatus')).toHaveText(message);
      await expect(page.locator('#readStatus')).toHaveAttribute('data-kind', 'error');
      await expect(page.locator('#cameraPanel')).toBeHidden();
    });
  }

  test('file:// says the camera needs the online version or a local server', async ({ page }) => {
    await page.addInitScript(recordStreams);
    await openApp(page, 'file');
    await page.getByRole('radio', { name: 'Read' }).check();
    await start(page);
    await expect(page.locator('#readStatus')).toHaveText('The camera needs the online version or a local server. It can’t start when the page is opened as a file.');
    expect(await page.evaluate(() => (window.__gumCalls || []).length)).toBe(0);
  });
});
