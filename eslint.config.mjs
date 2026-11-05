// Flat config shared by every workspace. ESLint resolves it from each linted file upwards,
// so `eslint .` works from any workspace directory. Boundary rules: monorepo skill,
// references/boundaries.md (ADR-0001, ADR-0014).
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const oxideMessage = 'Import Result/Option from shared/kernel/result.ts (ADR-0014).';
const oxidePaths = [{ name: 'oxide.ts', message: oxideMessage }];
const oxidePatterns = [{ group: ['oxide.ts/*'], message: oxideMessage }];

// Packages the domain (and the shared kernel) must never import (golden rule 8).
const frameworkPackages = [
  '@nestjs/*', 'mongoose', 'mongodb', 'bson', 'amqplib', 'amqp-connection-manager',
  '@slack/*', '@linear/*', 'zod', 'pino', 'nestjs-pino', '@opentelemetry/*',
];
// Packages the application layer must reach through ports (Nest itself is only discouraged there).
const adapterPackages = frameworkPackages.filter((name) => name !== '@nestjs/*');

/** One `no-restricted-imports` setting per file group: a later block replaces an earlier one. */
function restrict({ files, patterns = [], allowOxide = false }) {
  return {
    files,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: allowOxide ? [] : oxidePaths,
          patterns: [...(allowOxide ? [] : oxidePatterns), ...patterns],
        },
      ],
    },
  };
}

const domainPatterns = [
  { group: frameworkPackages, message: 'The domain imports nothing from frameworks (golden rule 8).' },
  { group: ['**/application/**', '**/infrastructure/**'], message: 'Dependency rule: domain depends on nothing outward.' },
];
// The main @tasuke/contracts entry loads zod; production domain and kernel code may only use its zod-free subpaths.
const contractsEntryPatterns = [
  { regex: '^@tasuke/contracts$', message: 'The main contracts entry loads zod; import a zod-free subpath such as @tasuke/contracts/automation-notice-placeholders.' },
];
const applicationPatterns = [
  { group: adapterPackages, message: 'Use a port; adapters live in infrastructure.' },
  { group: ['**/infrastructure/**'], message: 'application must not import infrastructure.' },
];

export default tseslint.config(
  { ignores: ['**/dist/**', '**/.openapi-build/**', '**/coverage/**', '**/.turbo/**', '**/.nuxt/**', '**/.output/**', '**/node_modules/**', '**/src/generated/**', '**/playwright-report/**', '**/test-results/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ['**/*.mjs', '**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // Test files: supertest bodies and fixtures are loosely typed.
    files: ['**/__tests__/**', '**/test/**', '**/*.spec.ts', '**/*.e2e-spec.ts', '**/*.contract.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
    },
  },

  // oxide.ts is a dependency of apps/api only and is imported from the kernel file only.
  restrict({ files: ['**/*.ts'] }),
  restrict({ files: ['apps/api/src/*/domain/**/*.ts', 'apps/api/src/shared/kernel/**/*.ts'], patterns: [...domainPatterns, ...contractsEntryPatterns] }),
  // Domain and kernel tests may validate events against the contract schemas.
  restrict({ files: ['apps/api/src/*/domain/**/__tests__/**/*.ts', 'apps/api/src/shared/kernel/**/__tests__/**/*.ts'], patterns: domainPatterns }),
  restrict({ files: ['apps/api/src/*/application/**/*.ts'], patterns: applicationPatterns }),
  // Declared LAST so it wins for this single file: the kernel rules without the oxide ban.
  restrict({ files: ['apps/api/src/shared/kernel/result.ts'], patterns: domainPatterns, allowOxide: true }),
);
