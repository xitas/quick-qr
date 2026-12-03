// The full style scan matrix: every module shape × corner frame and center ×
// gradient on and off × logo size × error correction level, from the PNG and
// the SVG, with jsQR and ZXing. See tests/helpers/style-matrix.js.
'use strict';

const { describe } = require('node:test');
const { runMatrix } = require('../helpers/style-matrix.js');

describe('style scan matrix (full)', () => {
  runMatrix('every combination scans, or is prevented or warned about');
});
