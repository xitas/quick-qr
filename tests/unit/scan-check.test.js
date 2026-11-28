// The scan check: read the drawn code back like a phone scanner and compare
// it with the payload. Plus the scheduler that drops stale checks, and the
// worker built from jsQR's captured source.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { QrTypes, Render, Scan, Contrast, ROOT } = require('../helpers/app.js');
const { fakeCanvas } = require('../helpers/pixels.js');
const recorded = require('../fixtures/recorded-payloads.json');

// Draw like the app, and describe the drawing like the app does.
function drawn(payload, { ecl = 'M', size = 512, fg = '#000000', bg = '#ffffff' } = {}) {
  const canvas = fakeCanvas();
  const box = Render.drawToCanvas(canvas, Render.createQr(payload, ecl), size, fg, bg);
  return {
    image: { data: canvas.data, width: canvas.width, height: canvas.height },
    context: {
      payload,
      inverted: Contrast.luminance(fg) > Contrast.luminance(bg),
      lowContrast: Contrast.contrastRatio(fg, bg) < 3,
      tooSmall: box.module < Render.MIN_SCAN_MODULE,
    },
  };
}
const checkDrawn = (payload, opts) => { const d = drawn(payload, opts); return Scan.check(d.image, d.context); };

describe('verdict', () => {
  test('a matching read is ✓ Scans correctly', () => {
    assert.deepEqual({ ...Scan.verdict({ decoded: 'abc', payload: 'abc' }) }, { status: 'ok', reason: null, message: 'Scans correctly' });
    assert.equal(Scan.verdict({ decoded: '', payload: '' }).status, 'ok');
  });

  test('a different read is "Reads as different text", even with warnings', () => {
    const v = Scan.verdict({ decoded: 'abd', payload: 'abc', lowContrast: true });
    assert.deepEqual({ ...v }, { status: 'mismatch', reason: null, message: 'Reads as different text' });
    assert.equal(Scan.verdict({ decoded: '', payload: 'abc' }).status, 'mismatch');
  });

  test('no read names the likely reason: light-on-dark, then low contrast, then module size', () => {
    const msg = (flags) => Scan.verdict({ decoded: null, payload: 'x', ...flags }).message;
    assert.equal(msg({ inverted: true, lowContrast: true, tooSmall: true }), 'Couldn’t read this code. Likely reason: light-on-dark colors.');
    assert.equal(msg({ lowContrast: true, tooSmall: true }), 'Couldn’t read this code. Likely reason: low contrast.');
    assert.equal(msg({ tooSmall: true }), 'Couldn’t read this code. Likely reason: modules too small.');
    assert.equal(msg({}), 'Couldn’t read this code.');
    assert.equal(Scan.verdict({ decoded: null, payload: 'x', tooSmall: true }).reason, 'module');
  });
});

describe('checking real drawings', () => {
  test('every recorded type scans correctly', () => {
    for (const c of recorded.cases.filter((x) => x.status === 'ok' && !x.renderError)) {
      const { payload } = QrTypes.TYPES[c.type].build(c.fields);
      assert.equal(checkDrawn(payload).status, 'ok', c.label);
    }
  });

  test('colored codes with good contrast scan correctly', () => {
    assert.equal(checkDrawn('https://example.com', { fg: '#1a3d7c', bg: '#fff5e0' }).status, 'ok');
    assert.equal(checkDrawn('https://example.com', { fg: '#5c5c5c', bg: '#ffffff' }).status, 'ok');
  });

  test('very low contrast fails with "low contrast"', () => {
    for (const fg of ['#cccccc', '#dddddd', '#bbbbbb']) {
      const v = checkDrawn('https://example.com/low', { fg });
      assert.equal(v.status, 'unreadable', fg);
      assert.equal(v.reason, 'contrast', fg);
    }
  });

  test('light-on-dark fails with "light-on-dark colors" (phone scanners often can’t invert)', () => {
    const v = checkDrawn('https://example.com/dark', { fg: '#ffffff', bg: '#000000' });
    assert.equal(v.status, 'unreadable');
    assert.equal(v.reason, 'inverted');
  });

  test('modules under 1 px fail with "modules too small"', () => {
    for (const size of [128, 160]) {
      const v = checkDrawn('x'.repeat(2331), { size });
      assert.equal(v.status, 'unreadable', `${size} px`);
      assert.equal(v.reason, 'module', `${size} px`);
    }
  });

  test('UTF-8 text is compared exactly', () => {
    assert.equal(checkDrawn('اردو 😀 Zoë 你好').status, 'ok');
  });
});

describe('createChecker', () => {
  // A run() whose jobs finish only when the test says so.
  function controlledRun() {
    const calls = [];
    const run = (job) => new Promise((resolve) => calls.push({ job, resolve }));
    return { calls, run };
  }
  const tick = () => new Promise((r) => setImmediate(r));

  test('a stale check never overwrites a newer result', async () => {
    const { calls, run } = controlledRun();
    const checker = Scan.createChecker(run);
    const shown = [];
    checker.request('old', (r) => shown.push(r));
    await tick();
    checker.request('new', (r) => shown.push(r));
    calls[0].resolve('result for old'); // finishes after the newer request
    await tick();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].job, 'new');
    calls[1].resolve('result for new');
    await tick();
    assert.deepEqual(shown, ['result for new']);
  });

  test('cancel() drops a check that is already running', async () => {
    const { calls, run } = controlledRun();
    const checker = Scan.createChecker(run);
    const shown = [];
    checker.request('a', (r) => shown.push(r));
    await tick();
    checker.cancel();
    calls[0].resolve('late');
    await tick();
    assert.deepEqual(shown, []);
    assert.equal(checker.busy, false);
  });

  test('quick requests don’t queue up: only the first and the newest run', async () => {
    const { calls, run } = controlledRun();
    const checker = Scan.createChecker(run);
    const shown = [];
    for (let i = 0; i < 50; i++) checker.request(`job ${i}`, (r) => shown.push(r));
    await tick();
    assert.equal(calls.length, 1);
    calls[0].resolve('stale');
    await tick();
    assert.deepEqual(calls.map((c) => c.job), ['job 0', 'job 49']);
    calls[1].resolve('final');
    await tick();
    assert.deepEqual(shown, ['final']);
  });

  test('a failing check shows nothing and doesn’t stop later checks', async () => {
    let n = 0;
    const checker = Scan.createChecker(async (job) => { if (n++ === 0) throw new Error('boom'); return job; });
    const shown = [];
    checker.request('first', (r) => shown.push(r));
    await tick();
    checker.request('second', (r) => shown.push(r));
    await tick(); await tick();
    assert.deepEqual(shown, ['second']);
  });
});

describe('the worker built from jsQR’s captured source', () => {
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

  // Load jsqr-capture.js and then the real vendored jsQR.js, as the page does.
  function capture() {
    const context = vm.createContext({});
    context.window = context;
    vm.runInContext(read('assets/js/jsqr-capture.js'), context);
    assert.equal(typeof context.define, 'function');
    vm.runInContext(read('assets/vendor/jsqr/jsQR.js'), context);
    return context;
  }

  test('jsqr-capture.js keeps the factory, creates jsQR and removes define again', () => {
    const page = capture();
    assert.equal(typeof page.JsqrCapture.factory, 'function');
    assert.equal(typeof page.jsQR, 'function');
    assert.equal('define' in page, false);
  });

  test('a worker made from the factory source decodes exactly like a phone scanner', () => {
    const source = Scan.workerSource(capture().JsqrCapture.factory.toString(), 'unused.js');
    assert.doesNotMatch(source, /importScripts/);
    // Run the worker script with a fake worker global (no files, no network).
    const messages = [];
    const self = { postMessage: (m) => messages.push(m) };
    const worker = vm.createContext({ self, Uint8ClampedArray });
    vm.runInContext(source, worker);
    assert.deepEqual({ ...messages.shift() }, { ready: true }); // a plain copy: the object comes from the sandbox

    const ok = drawn('اردو 😀 https://example.com');
    self.onmessage({ data: { id: 1, buffer: ok.image.data.buffer, width: 512, height: 512 } });
    const dark = drawn('dark', { fg: '#ffffff', bg: '#000000' });
    self.onmessage({ data: { id: 2, buffer: dark.image.data.buffer, width: 512, height: 512 } });
    assert.deepEqual(messages.map((m) => ({ ...m })), [
      { id: 1, text: 'اردو 😀 https://example.com' },
      { id: 2, text: null }, // no inverting, like a typical phone scanner
    ]);
  });

  test('without the factory the worker loads jsQR by URL', () => {
    assert.match(Scan.workerSource(null, 'file:///x/jsQR.js'), /^importScripts\("file:\/\/\/x\/jsQR\.js"\);/);
  });
});
