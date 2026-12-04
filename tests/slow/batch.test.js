// The full batch scan: a 1,000-row CSV file in every type, built into a ZIP of
// PNG and SVG files, and every file read back as its own row's payload with
// jsQR and ZXing. See tests/helpers/batch-tools.js. The types run in parallel
// worker threads (decoding 16,000 files one after another takes half an hour).
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { Batch, checkBatch } = require('../helpers/batch-tools.js');

const TYPES = Object.keys(Batch.FIELDS);
const PARALLEL = Math.max(1, Math.min(TYPES.length, (os.availableParallelism ? os.availableParallelism() : os.cpus().length) - 1));

function runInWorker(type, separator) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const { checkBatch } = require(workerData.tools);
      checkBatch(workerData.type, 1000, { separator: workerData.separator })
        .then((out) => parentPort.postMessage(out), (err) => parentPort.postMessage({ error: String(err && err.stack || err) }));
    `, { eval: true, workerData: { type, separator, tools: path.join(__dirname, '..', 'helpers', 'batch-tools.js') } });
    worker.once('message', (out) => (out.error ? reject(new Error(out.error)) : resolve(out)));
    worker.once('error', reject);
  });
}

describe('batch scan (full)', () => {
  const results = {};
  // Start every type, a few at a time; each test then waits for its own.
  const queue = TYPES.map((type, i) => ({ type, separator: [',', ';', '\t'][i % 3] }));
  let running = 0;
  const next = () => {
    while (running < PARALLEL && queue.length) {
      const { type, separator } = queue.shift();
      running++;
      results[type] = runInWorker(type, separator).finally(() => { running--; next(); });
    }
  };
  next();
  const resultFor = async (type) => {
    while (!results[type]) await new Promise((r) => setTimeout(r, 200));
    return results[type];
  };

  for (const type of TYPES) {
    test(`1,000 ${type} rows: every file in the ZIP reads back as its own row`, async (t) => {
      const out = await resultFor(type);
      t.diagnostic(`${out.rows} rows, ${out.valid} valid, ${out.files} files`);
      assert.equal(out.rows, 1000);
      // Random rows: some are invalid on purpose (skipping them is tested elsewhere).
      assert.ok(out.valid >= 500, `${out.valid} valid rows`);
      assert.equal(out.files, out.valid * 2);
      assert.deepEqual(out.failed, []);
    });
  }
});

describe('batch scan (20-row sample)', () => {
  test('20 rows across the types and separators: every PNG and SVG in the ZIP reads back as its own row', async () => {
    const types = Object.keys(Batch.FIELDS);
    const failed = [];
    let files = 0;
    for (let i = 0; i < types.length; i++) {
      const out = await checkBatch(types[i], i < 4 ? 3 : 2, { separator: [',', ';', '	'][i % 3] });
      files += out.files;
      failed.push(...out.failed);
    }
    assert.ok(files >= 30, `${files} files`);
    assert.deepEqual(failed, []);
  });
});
