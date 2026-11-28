// @ts-check
// Benchmarks: one worker at a time so timings aren't skewed. Run with: npm run bench
const base = require('./playwright.config.js');

module.exports = {
  ...base,
  testDir: 'tests/bench',
  outputDir: 'test-results/bench',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  // Only the plain browsers; the camera projects have nothing to time.
  projects: base.projects.filter((p) => p.name === 'chromium' || p.name === 'firefox'),
};
