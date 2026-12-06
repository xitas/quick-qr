// @ts-check
const { defineConfig, devices } = require('@playwright/test');
const { FAKE_CAMERA_FILE } = require('./tests/browser/fake-camera.js');

const PORT = 4173;
const CAMERA_TESTS = /camera\.spec\.js$/;

module.exports = defineConfig({
  testDir: 'tests/browser',
  outputDir: 'test-results',
  // Writes the fake camera's video file (a QR code) before any browser starts.
  globalSetup: require.resolve('./tests/browser/fake-camera.js'),
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // No service worker unless a test asks for one: installing it (fetching
    // and caching every app file) slowed every http test. Only the offline,
    // update and install tests allow it, with test.use({ serviceWorkers: 'allow' }).
    // Contexts a test makes itself use newContext() from helpers.js.
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'chromium', testIgnore: CAMERA_TESTS, use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', testIgnore: CAMERA_TESTS, use: { ...devices['Desktop Firefox'] } },
    // Camera tests run in browsers launched with a fake camera.
    {
      name: 'chromium-camera',
      testMatch: CAMERA_TESTS,
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          args: [
            '--use-fake-ui-for-media-stream',
            '--use-fake-device-for-media-stream',
            `--use-file-for-fake-video-capture=${FAKE_CAMERA_FILE}`,
          ],
        },
      },
    },
    {
      name: 'firefox-camera',
      testMatch: CAMERA_TESTS,
      use: {
        ...devices['Desktop Firefox'],
        launchOptions: {
          firefoxUserPrefs: {
            'media.navigator.streams.fake': true,
            'media.navigator.permission.disabled': true,
          },
        },
      },
    },
  ],
  webServer: {
    command: 'node tests/browser/server.js',
    url: `http://127.0.0.1:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
    env: { PORT: String(PORT) },
  },
});
