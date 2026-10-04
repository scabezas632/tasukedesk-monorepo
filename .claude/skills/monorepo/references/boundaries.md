# Boundary enforcement and CI snippets

ESLint 10 flat config (`eslint.config.mjs`). Rules use the core `no-restricted-imports`, so no
extra plugin is required. `patterns[].group` uses gitignore-style globs, including `!` to
re-allow a path.

## apps/admin may only import @tasuke/sdk (ADR-0009)

```js
// apps/admin/eslint.config.mjs (appended to the Nuxt config: withNuxt(..., this block))
export const adminBoundary = {
  files: ['**/*.{ts,vue,js,mjs}'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: ['@tasuke/*', '!@tasuke/sdk', '!@tasuke/sdk/*'],
            message: 'apps/admin is an external consumer: import only @tasuke/sdk (ADR-0009).',
          },
          {
            group: ['**/packages/**', '**/apps/api/**', '**/apps/api'],
            message: 'Do not reach into other workspaces by path.',
          },
        ],
      },
    ],
  },
};
```

Check that the rule fires: a test file `apps/admin/test/boundary.spec.ts` can run ESLint's
Node API over a fixture that imports `@tasuke/contracts` and expect one error.

## CI guard: the admin has exactly one workspace dependency

```js
// tools/check-admin-boundary.mjs (run in CI: node tools/check-admin-boundary.mjs)
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('apps/admin/package.json', 'utf8'));
const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
const workspaceDeps = Object.entries(deps)
  .filter(([name, range]) => name.startsWith('@tasuke/') || String(range).startsWith('workspace:'))
  .map(([name]) => name);

const extra = workspaceDeps.filter((name) => name !== '@tasuke/sdk');
if (extra.length > 0) {
  console.error(`apps/admin must depend only on @tasuke/sdk, found: ${extra.join(', ')}`);
  process.exit(1);
}

const nuxtConfig = readFileSync('apps/admin/nuxt.config.ts', 'utf8');
if (/@tasuke\/(?!sdk\b)/.test(nuxtConfig) || /\.\.\/\.\.\/(packages|apps)\//.test(nuxtConfig)) {
  console.error('nuxt.config.ts references another workspace (extends/modules/alias).');
  process.exit(1);
}
```

## apps/api layer rules (complements tasuke-architecture)

```js
// apps/api/eslint.config.mjs (excerpt)
const frameworkPackages = [
  '@nestjs/*', 'mongoose', 'mongodb', 'amqplib', 'amqp-connection-manager',
  '@slack/*', '@linear/*', 'zod', 'pino', 'nestjs-pino', '@opentelemetry/*',
];

const contexts = ['ticketing', 'escalations', 'products', 'contacts', 'identity', 'canned-responses', 'automations', 'analytics', 'scheduling'];

export default [
  {
    // domain: pure TypeScript
    files: ['src/*/domain/**/*.ts', 'src/shared/kernel/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: frameworkPackages, message: 'The domain imports nothing from frameworks (golden rule 8).' },
          { group: ['**/application/**', '**/infrastructure/**'], message: 'Dependency rule: domain depends on nothing outward.' },
        ],
      }],
    },
  },
  {
    // application: ports and use cases, no adapters or persistence/broker SDKs
    files: ['src/*/application/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['mongoose', 'mongodb', 'amqplib', '@slack/*', '@linear/*', 'zod', 'pino', 'nestjs-pino', '@opentelemetry/*'], message: 'Use a port; adapters live in infrastructure.' },
          { group: ['**/infrastructure/**'], message: 'application must not import infrastructure.' },
        ],
      }],
    },
  },
  // a context may use another context only through its public index (events and ports)
  ...contexts.map((ctx) => ({
    files: [`src/${ctx}/**/*.ts`],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: contexts
          .filter((other) => other !== ctx)
          .map((other) => ({
            group: [`**/${other}/domain/**`, `**/${other}/application/**`, `**/${other}/infrastructure/**`],
            message: `Do not import ${other} internals; use its events or an explicit port.`,
          })),
      }],
    },
  })),
];
```

Flat-config note: when several blocks match a file, the **last** `no-restricted-imports`
setting replaces earlier ones for that file; the layer blocks and the per-context blocks above
overlap, so in the real file merge the patterns into one array per file group (or generate the
combined list in a helper).

## oxide.ts only inside the kernel (ADR-0014, `errors-and-results`)

`Result` and `Option` come from `src/shared/kernel/result.ts`, which defines its own interfaces
and is the only file that imports `oxide.ts`. Without enforcement the library leaks into every
file, so the rule has two layers.

```js
// apps/api/eslint.config.mjs (excerpt). Merge into the options of every block above (see the
// flat-config note) or generate the combined lists in a helper.
export const oxideRestriction = {
  paths: [{ name: 'oxide.ts', message: 'Import Result/Option from shared/kernel/result.ts (ADR-0014).' }],
  patterns: [{ group: ['oxide.ts/*'], message: 'Import Result/Option from shared/kernel/result.ts (ADR-0014).' }],
};

// declared LAST so it wins for this single file
export const oxideException = {
  files: ['src/shared/kernel/result.ts'],
  rules: { 'no-restricted-imports': 'off' },
};
```

CI backstop that does not depend on the lint config being merged correctly:

```bash
# fails when anything except the kernel file imports oxide.ts
! rg -n "from 'oxide\.ts" apps/api/src -g '!src/shared/kernel/result.ts'
```

Also keep `oxide.ts` out of every other workspace's `package.json` (`packages/*`, `apps/admin`).

## CI outline

```yaml
# provider-agnostic steps
- corepack enable          # or the pnpm installer used by the team; version comes from packageManager
- pnpm install --frozen-lockfile
- node tools/check-admin-boundary.mjs
- "! rg -n \"from 'oxide\\.ts\" apps/api/src -g '!src/shared/kernel/result.ts'"   # oxide.ts only in the kernel
- pnpm turbo run lint typecheck test --affected   # full run on main
- pnpm turbo run generate:check          # SDK is not stale
- openapi.json diff against main         # fails on unversioned breaking changes (ADR-0016)
- pnpm turbo run build
- pnpm turbo run test:e2e                # api (supertest) and Playwright (widget/admin)
```

Use a full-history checkout for `--affected`. Cache `~/.local/share/pnpm/store` between runs.
