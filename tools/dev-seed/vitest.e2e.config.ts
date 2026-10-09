import { defineConfig } from 'vitest/config';

// One test that starts a throwaway MongoDB, the API and the development identity provider, and runs the seed against them.
export default defineConfig({
  test: { include: ['src/**/*.e2e.spec.ts'], testTimeout: 240_000, hookTimeout: 180_000, fileParallelism: false },
});
