import { defineConfig, devices } from '@playwright/test';
import { urls } from './test/support/ports';

// Browser flows of the panel (playwright skill). The stack (MongoDB, API, development identity provider, panel) is started by test/global-setup.ts.
// One-time setup on a machine: `corepack pnpm --filter admin exec playwright install chromium`. Run: `corepack pnpm --filter admin test:e2e`.
export default defineConfig({
  testDir: './test',
  testMatch: /.*\.spec\.ts/,
  globalSetup: './test/global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: urls.admin,
    locale: 'es-ES', // Spanish is the first language; tests resolve copy from the catalog
    timezoneId: 'UTC',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    testIdAttribute: 'data-testid',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
