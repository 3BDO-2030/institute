'use strict';
const { defineConfig, devices } = require('playwright/test');

const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';

module.exports = defineConfig({
  testDir: './specs',
  timeout: 150000,
  expect: { timeout: 20000 },
  fullyParallel: false,
  workers: 2,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'report' }]],
  use: {
    channel: 'chrome',
    actionTimeout: 20000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    {
      /* The office Chrome on Windows: real Chrome, Windows user agent, 1440x900. */
      name: 'chrome-desktop-windows',
      use: { viewport: { width: 1440, height: 900 }, userAgent: WIN_UA }
    },
    {
      /* Chrome on Android: real Chrome, Pixel 7 viewport, mobile UA, touch. */
      name: 'chrome-android',
      use: Object.assign({}, devices['Pixel 7'], { channel: 'chrome' }),
      testIgnore: [/errors\.spec\.js/, /sw-stale\.spec\.js/, /screens\.spec\.js/]
    },
    {
      /* iPhone-sized Safari simulation. The engine is Chromium, NOT WebKit:
         this checks layout and touch behaviour, not Safari's JS engine. */
      name: 'iphone-safari-sim',
      use: Object.assign({}, devices['iPhone 13'], { browserName: 'chromium', channel: 'chrome' }),
      testIgnore: [/errors\.spec\.js/, /sw-stale\.spec\.js/, /screens\.spec\.js/]
    },
    {
      /* Phone-sized viewport on a slow connection: throttled in matrix.spec.js. */
      name: 'phone-slow-3g',
      use: Object.assign({}, devices['Pixel 5'], { channel: 'chrome' }),
      testIgnore: [/errors\.spec\.js/, /sw-stale\.spec\.js/, /screens\.spec\.js/]
    }
  ]
});
