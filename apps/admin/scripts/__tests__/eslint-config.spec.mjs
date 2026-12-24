// @vitest-environment node
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

describe('the lint of the panel', () => {
  // typescript-eslint reloads the whole TypeScript project each time two files in a row differ in this option, and keeps the previous one in memory: with .vue and .ts files mixed, the lint took up to 16 minutes in CI.
  it('declares the same extra file extensions for every typed file', async () => {
    const eslint = new ESLint({ cwd: fileURLToPath(new URL('../..', import.meta.url)) });
    const extensionsOf = async (file) => (await eslint.calculateConfigForFile(file)).languageOptions.parserOptions.extraFileExtensions;

    const files = ['app/pages/index.vue', 'app/composables/useApi.ts', 'app/components/ui/__tests__/x.spec.ts', 'server/utils/x.ts', 'shared/x.ts', 'test/x.spec.ts', 'nuxt.config.ts', 'vitest.config.ts'];
    for (const file of files) expect(await extensionsOf(file), file).toEqual(['.vue']);
  });
});
