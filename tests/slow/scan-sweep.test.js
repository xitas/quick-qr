// The full size sweep: every slider step from 128 to 1024 px, at lengths
// from a short link to the maximum, read back with jsQR and ZXing.
// Slow (about a minute), so it runs in npm run test:slow and in CI.
'use strict';

const { sizeSweep, ALL_SIZES, CAPACITY } = require('../helpers/scan-tools.js');

sizeSweep('every slider step', ALL_SIZES, [20, 150, 500, 1200, CAPACITY.M]);
