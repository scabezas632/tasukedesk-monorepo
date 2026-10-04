import { defineConfig } from 'vitest/config';
import { swcPlugin } from './vitest.swc.js';

// Two projects in one run: `unit` needs nothing but Node; `mongo` (files named `*.mongo.spec.ts`) shares one
// in-memory replica set, started only when such a file is part of the run (ADR-0022).
export default defineConfig({
  plugins: [swcPlugin()],
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
          exclude: ['**/*.mongo.spec.ts', '**/node_modules/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'mongo',
          include: ['src/**/*.mongo.spec.ts', 'test/**/*.mongo.spec.ts'],
          globalSetup: ['./test/support/mongo-global-setup.ts'],
          // The first run downloads the mongod binary (cached afterwards) and transactions are slower than reads.
          hookTimeout: 120_000,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
