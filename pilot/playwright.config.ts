import { defineConfig } from '@playwright/test';
import { isAbsolute, join } from 'node:path';

const origin = process.env.PILOT_LOOPBACK ?? '';
const runDir = process.env.PILOT_RUN_DIR ?? '';
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !isAbsolute(runDir)) throw new Error('Run the pilot through npm test');
const listing = process.env.PILOT_LISTING === 'yes';

export default defineConfig({
  testDir: process.env.PILOT_WEAK_CONTROL === 'yes' ? './controls' : './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 15_000,
  expect: { timeout: 4_000 },
  forbidOnly: true,
  retries: 0,
  failOnFlakyTests: true,
  outputDir: join(runDir, 'test-results'),
  reporter: listing
    ? [['json', { outputFile: join(runDir, 'discovery.json') }]]
    : [
        ['line'],
        ['json', { outputFile: join(runDir, 'playwright.json') }],
        ['allure-playwright', { resultsDir: join(runDir, 'allure-results'), detail: false }],
      ],
  use: {
    baseURL: origin,
    browserName: 'chromium',
    channel: process.env.PILOT_BROWSER_CHANNEL === 'msedge' ? 'msedge' : undefined,
    serviceWorkers: 'block',
    screenshot: 'off',
    trace: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium' }],
});
