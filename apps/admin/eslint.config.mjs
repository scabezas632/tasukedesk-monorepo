// The root flat config plus Vue single-file components and the admin boundary (ADR-0009, monorepo skill: boundaries.md).
// ESLint takes the nearest config, so this file re-exports the root one and appends to it.
import vue from 'eslint-plugin-vue';
import tseslint from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';
import root from '../../eslint.config.mjs';

export const adminBoundary = {
  files: ['**/*.{ts,vue,js,mjs}'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          { group: ['@tasuke/*', '!@tasuke/sdk', '!@tasuke/sdk/*'], message: 'apps/admin is an external consumer: import only @tasuke/sdk (ADR-0009).' },
          { group: ['**/packages/**', '**/apps/api/**', '**/apps/api', '**/tools/**'], message: 'Do not reach into other workspaces by path.' },
          { group: ['oxide.ts', 'oxide.ts/*'], message: 'oxide.ts belongs to apps/api only (ADR-0014).' },
        ],
      },
    ],
  },
};

export default tseslint.config(
  ...root,
  ...vue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: { parser: tseslint.parser, projectService: true, extraFileExtensions: ['.vue'], tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    // Nuxt auto-imports (defineEventHandler, useRuntimeConfig, ...) are typed by .nuxt/ (run `nuxt prepare`), which TypeScript checks; `no-undef` cannot see them.
    files: ['**/*.vue', '**/*.ts'],
    languageOptions: {
      parserOptions: { tsconfigRootDir: import.meta.dirname, projectService: { allowDefaultProject: ['vitest.config.ts', 'playwright.config.ts'], defaultProject: 'test/tsconfig.json' } },
    },
    rules: { 'no-undef': 'off', 'vue/multi-word-component-names': 'off' },
  },
  {
    // `const { t } = useI18n()` is the documented usage; the function does not use `this`.
    files: ['**/*.vue'],
    rules: { '@typescript-eslint/unbound-method': 'off' },
  },
  adminBoundary,
);
