import { defineConfig, devices } from '@playwright/test';

// The trusted runner injects a URL and private run directory only after approval.
// Network isolation and origin enforcement also belong to the external sandbox.
const baseURL = process.env.QA_APPROVED_BASE_URL;
if (!baseURL || !/^https?:$/.test(new URL(baseURL).protocol)) throw new Error('Approved HTTP(S) target required');
const runId = process.env.QA_RUN_ID;
if (!runId || !/^[a-zA-Z0-9_-]{1,80}$/.test(runId)) throw new Error('Unique run ID required');
const out = '.qa-private/' + runId;
const ci = !!process.env.CI;
export default defineConfig({
  testDir: './tests/specs',
  forbidOnly: true,
  fullyParallel: true,
  workers: ci ? 1 : undefined,
  retries: 0,
  failOnFlakyTests: true,
  outputDir: out + '/test-results',
  reporter: [
    ['line'],
    ['json', { outputFile: out + '/playwright.json' }],
    ['allure-playwright', { resultsDir: out + '/allure-results', detail: false }],
  ],
  use: {
    baseURL,
    trace: ci ? 'off' : 'retain-on-failure',
    screenshot: ci ? 'off' : 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
