---
name: monorepo
description: Tasuke Desk monorepo structure and tooling — pnpm 12 workspaces with catalogs, Turborepo 2.x tasks and caching, package naming, allowed dependency directions between apps/api, apps/admin, packages/sdk, packages/widget and packages/contracts, the lint boundary that lets apps/admin import only @tasuke/sdk, SDK generation/staleness checks, Node and TypeScript version policy and supply-chain settings. Use this skill whenever you create or move an app or package, add or upgrade a dependency, edit pnpm-workspace.yaml, turbo.json, root scripts or CI tasks, wire a new import between workspaces, or the build/cache behaves unexpectedly.
---

# Monorepo (pnpm + Turborepo)

Stack decision is in `docs/02-arquitectura.md` and ADR-0001/0009/0010/0022 (Turborepo only; Nx is not used). Templates:
[assets/pnpm-workspace.yaml](assets/pnpm-workspace.yaml), [assets/turbo.json](assets/turbo.json).
Lint and CI snippets: [references/boundaries.md](references/boundaries.md).

Tooling versions: **pnpm 12.x**, **Turborepo 2.11.x**, **Node.js 24** (`.nvmrc`; Active LTS when ADR-0022 was written, maintenance from
2026-10-20; satisfies Nest 12 and Nuxt 4.5. Moving to Node 26, LTS from 2026-10-28, is a deliberate
update of ADR-0022, never automatic), **TypeScript 6.x** from the catalog (see `typescript`), NestJS `~12.1.1`,
Nuxt `~4.5.1`. Nuxt 4.5.1 is a security release; `~4.5.1` resolves to the newest 4.5.x patch.

## Layout and names

```
apps/
  api/            package "api"        NestJS (bounded contexts under src/)
  admin/          package "admin"      Nuxt BFF, an external consumer of the API
packages/
  contracts/      @tasuke/contracts    Zod schemas and inferred types (see zod-4)
  sdk/            @tasuke/sdk          Typed client generated from OpenAPI + thin auth/errors layer
  widget/         @tasuke/widget       Lit Web Components
tsconfig.base.json  eslint.config.mjs  pnpm-workspace.yaml  turbo.json  package.json  .nvmrc
```

- Apps are private and named plainly (`api`, `admin`) so `pnpm --filter api dev` works as in
  `CLAUDE.md`; libraries use the `@tasuke/` scope.
- No `packages/shared` or `utils` grab bag. Code used by two workspaces becomes a package with a
  real name and owner, or stays duplicated until the second use is real.
- Backend domain types never leave `apps/api` (they are not a package). `oxide.ts` is a dependency
  of `apps/api` only and is imported only from `src/shared/kernel/result.ts` (lint rule and CI
  backstop in `references/boundaries.md`, ADR-0014).

## Allowed dependencies

```
apps/api      → @tasuke/contracts
apps/admin    → @tasuke/sdk                       (and nothing else from @tasuke/*)
@tasuke/sdk   → (generated from api's OpenAPI; no runtime workspace deps; no oxide.ts)
@tasuke/widget→ @tasuke/sdk
@tasuke/contracts → zod only
```

Never: app → app, package → app, `contracts` → anything internal, anything → `apps/api` internals,
circular package dependencies. `apps/admin` is built to be extracted into its own repository
(ADR-0009), so it must work with `@tasuke/sdk` as its only workspace dependency; the SDK
re-exports every type and helper the admin needs.

### How the admin boundary is enforced (defense in depth)

1. `apps/admin/package.json` declares only `@tasuke/sdk` as a workspace dependency, and pnpm's
   strict `node_modules` makes undeclared packages unresolvable.
2. ESLint `no-restricted-imports` in `apps/admin` rejects every `@tasuke/*` import except
   `@tasuke/sdk`, and any relative/path import that reaches `packages/` or `apps/api/`.
3. A CI script fails if `apps/admin/package.json` (including `nuxt.config` `extends`/`modules`
   workspace references) mentions another workspace package.
4. `turbo boundaries` can add a package-graph check; it is documented as experimental, so treat
   it as an extra, not as the enforcement.

Config for 2 and 3 is in the boundaries reference. The same file has the `apps/api` rules that
keep `domain/` free of Nest, Mongoose, RabbitMQ, Slack, Zod and Pino (see `tasuke-architecture`).

## Package conventions

- ESM only: `"type": "module"`, `exports` map, **`types` condition first** (conditions match in
  order):

  ```json
  {
    "name": "@tasuke/contracts",
    "version": "0.0.0",
    "private": true,
    "type": "module",
    "exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } },
    "files": ["dist"],
    "scripts": {
      "build": "tsc -p tsconfig.build.json",
      "typecheck": "tsc --noEmit",
      "test": "vitest run",
      "lint": "eslint ."
    },
    "dependencies": { "zod": "catalog:" },
    "devDependencies": { "typescript": "catalog:", "vitest": "catalog:" }
  }
  ```

  A dual CJS build is not needed: Node 24 loads ESM through `require(esm)`, Nest 12 core is
  ESM-only and Nuxt/Vite consume ESM.
- Consumers use `"@tasuke/contracts": "workspace:*"`. Shared third-party versions use
  `"catalog:"` (`pnpm-workspace.yaml`), so TypeScript, Zod, Vitest, ESLint and Playwright move
  together.
- Every workspace exposes the same script names so Turborepo can run them everywhere:
  `build`, `dev`, `lint`, `typecheck`, `test`, plus `test:e2e` (api, admin, widget),
  `openapi` (api) and `generate` / `generate:check` (sdk).
- Install dependencies in the workspace that uses them
  (`pnpm add zod --filter @tasuke/contracts`); the root `package.json` holds only
  `turbo`, repo-wide lint/format tooling and scripts.
- `tsconfig.base.json` at the root, each workspace extends it (see `typescript`).

## Turborepo tasks

See the template for details; behavior to remember:

| Task | Depends on | Cached | Notes |
|---|---|---|---|
| `build` | `^build` | yes | outputs `dist/**` (api, libs), `.output/**` (Nuxt) |
| `typecheck` | `^build` | yes | libs need built `.d.ts` |
| `lint` | none | yes | |
| `test` | `^build` | yes | Vitest: domain/use case/contract tests; Mongo via `MongoMemoryReplSet` (`mongodb-memory-server`, ADR-0022) |
| `test:e2e` | `build` | **no** | supertest and Playwright; needs ports/DB |
| `dev` | `^build` | no, persistent | |
| `openapi` | `^build` | yes | api writes `openapi.json` without starting a server. Its script compiles into its own `.openapi-build/` first, so the document always reflects the current sources (never a stale `dist/`) and does not race `build`; it needs no database (`MONGODB_URI` is a placeholder) |
| `generate` | `api#openapi` | yes | sdk generates `src/generated/**` and copies `src/message-markdown.ts` and `src/article-markdown.ts` from contracts |
| `generate:check` | `api#openapi` | no | regenerates and fails on `git diff` (stale SDK) |

- Tasks are declared under `tasks` (the old `pipeline` key no longer exists). `$TURBO_DEFAULT$`
  keeps default inputs while you add exclusions.
- Environment variables are **strict by default**: a variable that a task needs must be listed in
  `env` (affects the cache key) or `passThroughEnv` (does not). A test that passes locally but
  fails in `turbo run` for a missing variable is this. Never put secrets in `env`.
- `outputs` must list everything a downstream task consumes, otherwise cache hits restore an
  incomplete workspace.
- Per-package overrides go in the package's own `turbo.json` with `"extends": ["//"]`;
  use `"$TURBO_EXTENDS$"` to append to an array instead of replacing it.
- CI (GitHub Actions, ADR-0022): `turbo run lint typecheck test --affected` on pull requests (needs
  enough git history), then `generate:check`, the `openapi.json` diff, `build` and `test:e2e`; full
  run on `main`. Cache the pnpm store, `.turbo` and the `mongodb-memory-server` binary (`~/.cache/mongodb-binaries`, keyed by `config.mongodbMemoryServer.version` in `apps/api/package.json`). Remote cache is optional and must not
  receive `.env` files or test artifacts with customer-like data.
- `turbo watch` re-runs tasks on change; mark a persistent task `interruptible` only if it should
  be restarted by it.

## SDK pipeline (ADR-0010)

1. `api#openapi` creates the Nest app without calling `listen`, builds the OpenAPI document
   with `SwaggerModule.createDocument` and writes `openapi.json`. It must run in CI without
   real Mongo/RabbitMQ (override those infrastructure providers for this entry point).
2. `sdk#generate` runs **orval** (exact version pin, `client: 'fetch'`, ADR-0013) and writes
   per-operation functions under `src/generated/`, with no runtime package; then
   `scripts/generate-markdown.mjs` writes `src/message-markdown.ts` and `src/article-markdown.ts` from `packages/contracts`. orval's `mutator`
   points to the hand-written fetch function that adds auth (`bearer` with async `getToken`,
   `apiKey`) and turns error responses into `TasukeApiError`: `application/problem+json` bodies
   (RFC 9457) are parsed into `status`, `code`, `type`, `title`, `detail`, `instance`, `traceId`
   and `errors`; any other error body becomes `code: 'UNKNOWN'` (`errors-and-results`). `oxide.ts`
   is not a dependency of the SDK.
3. `sdk#generate:check` runs in CI: if regeneration changes the working tree, the PR is stale.
4. The same PR that changes an endpoint commits the regenerated SDK and, when relevant, the
   contract schemas. Breaking API changes need a new major path version and a deprecation window (ADR-0016); CI diffs `openapi.json` against `main` and fails on unversioned breaking changes.

How request/response schemas become OpenAPI (native Nest conversion, OpenAPI 3.0, `@ApiOk`)
is explained in `zod-4`. Changing the conversion route, the OpenAPI version or the generator
regenerates the whole SDK and needs a new ADR.

## Supply chain and installs

- Install with `pnpm install --frozen-lockfile` in CI. Commit `pnpm-lock.yaml`.
- Dependency lifecycle scripts are blocked unless a package is listed in `allowBuilds`
  (pnpm 11 replaced `onlyBuiltDependencies`/`neverBuiltDependencies` with `allowBuilds`). Add
  entries one by one after reviewing why the build is needed.
- `minimumReleaseAge` (minutes, default 1440) delays freshly published versions. Do not lower
  it; use `minimumReleaseAgeExclude` with a comment for urgent security fixes.
- `trustPolicy: no-downgrade` blocks releases published with weaker provenance than before.
- Pin tool majors through the catalog; upgrade one concern per PR (`deps` scope in
  `commit-and-pr`). `@nestjs/*` move together (`nest upgrade --dry-run` first); never mix
  majors of `@nestjs/*`.
- Framework lines: NestJS `~12.1.1`, Nuxt `~4.5.1` (the npm `latest` may be a newer patch).

## Commands

```bash
pnpm install
pnpm turbo run build
pnpm turbo run lint typecheck test
pnpm turbo run test:e2e
pnpm --filter api dev                 # NestJS in watch mode
pnpm --filter admin dev               # Nuxt
pnpm --filter @tasuke/sdk generate    # after api#openapi
pnpm turbo run build --filter=...[origin/main]   # or: --affected
pnpm add <pkg> --filter <workspace>
pnpm why <pkg>                        # who pulls a dependency
```

## Checklist

1. New workspace: follows the layout, scripts, `catalog:` and ESM conventions; added to the
   allowed-dependency list above if it changes the graph.
2. New import between workspaces is in the allowed list; admin boundary still green.
3. Task outputs and env declared in `turbo.json`; `pnpm turbo run build --dry=json` shows the
   graph you expect.
4. Lockfile committed, no new `allowBuilds` entry without a reason, versions via catalog.

## Doc sources

pnpm settings, supply-chain-security and `allowBuilds` pages (pnpm.io); Turborepo
configuration reference and boundaries pages (turborepo.dev); NestJS 12 migration guide;
Nuxt 4.5 release notes.
