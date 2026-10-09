import { defineConfig, devices } from '@playwright/test';
import { widgetUrl, widgetPort } from './test/support/ports.ts';

// Browser tests of the widget (playwright skill): the elements in Shadow DOM, embedded in a plain host page served by the
// development server (dev/dev-server.ts) with its in-memory fake of the customer API. Run: `corepack pnpm turbo run test:e2e
// --filter=@tasuke/widget` (builds the bundle first). One-time setup: `corepack pnpm --filter @tasuke/widget exec playwright
// install chromium`; WIDGET_ALL_BROWSERS=1 adds Firefox and WebKit (install them the same way).
const engines = process.env['WIDGET_ALL_BROWSERS'] === '1' ? (['Desktop Chrome', 'Desktop Firefox', 'Desktop Safari'] as const) : (['Desktop Chrome'] as const);

export default defineConfig({
  testDir: './test',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 2 : 0,
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: widgetUrl,
    locale: 'es-ES', // Spanish is the first language; tests resolve copy from the catalog
    timezoneId: 'UTC',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: engines.map((device) => ({ name: devices[device].defaultBrowserType, use: { ...devices[device] } })),
  webServer: {
    // The bundle is built here too, so `playwright test` on a clean checkout never serves a missing or stale dist/tasuke-widget.js
    // (turbo's test:e2e also builds first; this covers running Playwright directly). It needs @tasuke/sdk built.
    command: 'node scripts/bundle.mjs && node scripts/demo-server.ts',
    url: `${widgetUrl}/harness/launcher.html`,
    env: { WIDGET_DEMO_PORT: String(widgetPort) },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
