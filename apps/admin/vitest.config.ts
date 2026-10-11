import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

// Unit tests of the BFF logic (pure modules under server/), the logic and components of the SPA (app/; a component spec opts into `// @vitest-environment happy-dom`)
// and the Nuxt integration tests of the BFF routes. The browser flows live in test/ and run with Playwright (`pnpm test:e2e`).
export default defineConfig({
  plugins: [vue()],
  test: {
    include: ['server/**/*.spec.ts', 'app/**/*.spec.ts', 'shared/**/*.spec.ts', 'test/support/**/*.test.ts'], // test/support: the helpers of the browser stack (*.test.ts, which Playwright does not collect)
    setupFiles: ['app/test-support/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 180_000, // the BFF integration tests build the Nuxt app once
  },
});
