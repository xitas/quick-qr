// A quick sample of the style scan matrix (the full run is in tests/slow).
'use strict';

const { describe } = require('node:test');
const { runMatrix, PAYLOADS } = require('../helpers/style-matrix.js');

describe('style scan matrix (sample)', () => {
  runMatrix('a spread-out sample of 12 combinations scans, or is prevented or warned about', { count: 12, payloads: [PAYLOADS[1]] });
});
