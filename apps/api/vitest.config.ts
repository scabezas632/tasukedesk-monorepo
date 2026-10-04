import { defineConfig } from 'vitest/config';
import { swcPlugin } from './vitest.swc.js';

export default defineConfig({
  test: { include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'] },
  plugins: [swcPlugin()],
});
