import {defineConfig} from '@playwright/test';

const ci = !!process.env.CI;

export default defineConfig({
  testDir: 'tests/browser',
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  timeout: 45_000,
  expect: {timeout: 7_000},
  reporter: ci ? [['list'], ['html', {open: 'never'}]] : 'list',
  use: {
    viewport: {width: 1207, height: 800},
    locale: 'en-GB',
    timezoneId: 'Europe/Berlin',
    actionTimeout: 7_000,
    navigationTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // The Mac app shows the page in WebKit, Android in Chromium.
  projects: [
    {name: 'chromium', use: {browserName: 'chromium'}},
    {name: 'webkit', use: {browserName: 'webkit'}},
  ],
});
