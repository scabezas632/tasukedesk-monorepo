import { defineConfig } from 'vitest/config';

// Unit tests of the pure builders. The run against a real stack is `pnpm test:e2e` (vitest.e2e.config.ts).
export default defineConfig({
  test: { include: ['src/**/*.spec.ts'], exclude: ['src/**/*.e2e.spec.ts'] },
});
