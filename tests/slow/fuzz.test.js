// Long fuzz runs for QrParse: thousands of random codes of every type built,
// read back and compared, plus random garbage that must never throw.
// Slow, so it runs in npm run test:slow and in CI; npm test runs a sample.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { fuzzRoundTrips, parseGarbage, FUZZ_TYPES } = require('../helpers/roundtrip.js');

describe('fuzz: random fields with special characters and emoji (long run)', () => {
  for (const type of FUZZ_TYPES()) {
    test(`${type}: 3000 random codes`, () => {
      assert.ok(fuzzRoundTrips(type, 3000) > 1500);
    });
  }
});

test('random garbage after every prefix never throws (long run)', () => {
  parseGarbage(40000);
});
