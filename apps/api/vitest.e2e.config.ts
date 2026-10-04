import { defineConfig } from 'vitest/config';
import { swcPlugin } from './vitest.swc.js';

export default defineConfig({
  test: { include: ['test/**/*.e2e-spec.ts'] },
  plugins: [swcPlugin()],
});
