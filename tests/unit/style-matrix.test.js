// A quick sample of the style scan matrix (the full run is in tests/slow).
'use strict';

const { describe } = require('node:test');
const { runMatrix, PAYLOADS } = require('../helpers/style-matrix.js');

describe('style scan matrix (sample)', () => {
  // Two combinations here; the full matrix is in tests/slow/style-matrix.test.js.
  runMatrix('a sample of 2 combinations scans, or is prevented or warned about', { count: 2, payloads: [PAYLOADS[1]] });
});
