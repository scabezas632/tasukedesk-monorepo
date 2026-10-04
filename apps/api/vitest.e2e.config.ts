import { defineConfig } from 'vitest/config';
import { swcPlugin } from './vitest.swc.js';

export default defineConfig({
  plugins: [swcPlugin()],
  test: {
    include: ['test/**/*.e2e-spec.ts'],
    globalSetup: ['./test/support/mongo-global-setup.ts'],
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
