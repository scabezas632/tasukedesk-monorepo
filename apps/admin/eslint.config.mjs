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
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    // Nuxt auto-imports (defineEventHandler, useRuntimeConfig, ...) are typed by .nuxt/ (run `nuxt prepare`), which TypeScript checks; `no-undef` cannot see them.
    files: ['**/*.vue', '**/*.ts'],
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: import.meta.dirname,
        // For the .ts files too: typescript-eslint reloads the whole TypeScript project each time two files in a row differ in this option, and keeps the previous one in memory
        // (typescript-eslint.io/troubleshooting/typed-linting/performance). Declared only for the .vue files, the lint took up to 16 minutes in CI and ran out of a 4 GB heap locally.
        extraFileExtensions: ['.vue'],
        projectService: { allowDefaultProject: ['vitest.config.ts', 'playwright.config.ts'], defaultProject: 'test/tsconfig.json' },
      },
    },
    rules: { 'no-undef': 'off', 'vue/multi-word-component-names': 'off' },
  },
  {
    // `const { t } = useI18n()` is the documented usage; the function does not use `this`.
    files: ['**/*.vue'],
    rules: { '@typescript-eslint/unbound-method': 'off' },
  },
  adminBoundary,
  {
    // F37: the SPA talks to the BFF through the handler of `plugins/api-session.client.ts` (CSRF header, and a 401 ends the session). `useFetch` and a bare `$fetch` do not use it unless told to.
    files: ['app/**/*.{ts,vue}'],
    ignores: ['app/plugins/**', 'app/composables/useApi.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.name=/^(useFetch|useLazyFetch)$/]:not(:has(Property[key.name="$fetch"]))',
          message: 'Pass `$fetch: useApi()` so that a 401 ends the session and the CSRF header is sent (plugins/api-session.client.ts).',
        },
        { selector: 'CallExpression[callee.name="$fetch"]', message: 'Use `useApi()`: the bare $fetch is not the one that handles a 401 and carries the CSRF header.' },
        { selector: 'CallExpression[callee.name="useAsyncData"]:has(CallExpression[callee.name="$fetch"])', message: 'Use `useApi()` inside useAsyncData.' },
      ],
    },
  },
);
