import { defineConfig } from 'vitest/config';

// Component and unit tests of the widget. Lit renders into happy-dom; the browser flows are Playwright (test/).
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts', 'scripts/**/*.spec.ts', 'dev/**/*.spec.ts'],
    environment: 'happy-dom',
  },
});
