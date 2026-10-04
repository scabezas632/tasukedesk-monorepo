---
name: typescript
description: Strict TypeScript conventions for Tasuke Desk (TypeScript 6.x toolchain, 7.x for type-checking) — tsconfig baseline, const maps instead of enums, branded ids, discriminated unions for actors and state machines, exhaustive switches, unknown at boundaries, type-only imports, and how types are shared between packages. Use this skill whenever you write or refactor TypeScript in any package or app, add a type, interface or generic, touch a tsconfig, remove an `any`, or upgrade the TypeScript version.
---

# TypeScript in Tasuke Desk

## Version policy

- npm `latest` is **TypeScript 7.x** (native compiler). It ships **without a programmatic
  API** until 7.1, so tools that call the compiler (`nest build`, `typescript-eslint`,
  Vue/Nuxt language tooling, OpenAPI plugins) still need **TypeScript 6.x**
  (`typescript-eslint` 8.x declares `typescript <6.1`; Nest's `nest upgrade` installs 6).
- Therefore: pin `typescript` to the **6.x line** in the workspace (single version via a pnpm
  catalog, see `monorepo`). Using the 7.x native `tsc` only for `--noEmit` type-check tasks is
  an optional optimization; do it only after confirming the project still type-checks the
  same (see the removed options and `types`/`rootDir` defaults below).
- Revisit when TypeScript 7.1 (API) is out and `typescript-eslint`/Nest/Nuxt declare support.

## What changed vs older guidance

| Topic | Now |
|---|---|
| Defaults (TS 6, kept in 7) | `strict: true`, `module: esnext`, `target` floats to latest ES (es2025), `noUncheckedSideEffectImports: true`, **`types: []`** (list `@types` explicitly), `rootDir` defaults to the tsconfig folder |
| Deprecated in 6, **errors in 7** | `target: es5`, `downlevelIteration`, `moduleResolution: node/node10/classic`, `module: amd/umd/systemjs/none`, **`baseUrl`**, `esModuleInterop: false`, `allowSyntheticDefaultImports: false`, `alwaysStrict: false`, `outFile` |
| Path aliases | No `baseUrl`. Use package `exports`/`imports` or `paths` with relative targets. Prefer workspace packages (`@tasuke/*`) over aliases |
| Module resolution | `nodenext` for Node packages (api, contracts, sdk), `bundler` for code compiled by Vite/Nuxt |
| New language/lib | `es2025` target (`RegExp.escape`), `Temporal` types, Map `getOrInsert`/`getOrInsertComputed`; use only what the Node runtime in use supports. Time still goes through the `Clock` port |
| TS 7 CLI | With a `tsconfig.json` present, `tsc file.ts` is rejected unless `--ignoreConfig`; `tsc6` exists via `@typescript/typescript6` for side-by-side runs |

## Baseline `tsconfig.base.json`

One strict base in `packages/` or the repo root; every package extends it.

```jsonc
{
  "compilerOptions": {
    "target": "es2025",
    "lib": ["es2025"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "types": ["node"]
  }
}
```

- `apps/api` additionally enables `experimentalDecorators` and `emitDecoratorMetadata`
  (Nest DI). Nothing else in the monorepo enables them, and `domain/` does not use decorators.
- `apps/admin` extends the tsconfig files Nuxt generates (`.nuxt/tsconfig*.json`); do not
  override its `module`/`moduleResolution`.
- `packages/widget` adds `"lib": ["es2025", "dom", "dom.iterable"]` and the Lit decorator
  settings Lit documents.
- `verbatimModuleSyntax` makes `import type` mandatory for types.
- `erasableSyntaxOnly` is not used in `apps/api` (Nest relies on constructor parameter
  properties); it is fine in `contracts`, `sdk` and `domain/`.

## Patterns

### Const maps instead of enums

```ts
export const StatusCategory = {
  NEW: 'NEW',
  OPEN: 'OPEN',
  WAITING_CUSTOMER: 'WAITING_CUSTOMER',
  ON_HOLD: 'ON_HOLD',
  SOLVED: 'SOLVED',
  CLOSED: 'CLOSED',
} as const;
export type StatusCategory = (typeof StatusCategory)[keyof typeof StatusCategory];
```

One source of truth, runtime values for tests and schemas (`z.enum(Object.values(...))` or
`z.enum(StatusCategory)`; see `zod-4`), no TS `enum` emit. A small closed union used in one
place (`'asc' | 'desc'`) can stay a literal union.

### Branded ids

Ids are strings generated in the domain (UUIDv7). Brand them so a `TicketId` cannot be
passed where a `TeamId` is expected.

```ts
declare const brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [brand]: B };

export type TicketId = Brand<string, 'TicketId'>;
export const TicketId = (value: string): TicketId => value as TicketId; // only place with a cast
```

Parse once at the boundary (controller schema, mapper), pass the branded type inward.

### Discriminated unions and exhaustive switches

`ActorRef` (see `auth-and-identity`), delivery status and escalation states are unions
discriminated by a literal field. Handle them exhaustively:

```ts
export function assertNever(value: never): never {
  throw new Error(`Unhandled variant: ${JSON.stringify(value)}`);
}

switch (actor.type) {
  case 'AGENT': return ...;
  case 'CONTACT': return ...;
  case 'SERVICE': return ...;
  case 'SYSTEM': return ...;
  default: return assertNever(actor); // adding a variant fails compilation
}
```

Never put customer PII into the `assertNever` message; log ids only.

### `unknown` at the edges, narrow with schemas

External input (HTTP, Slack payloads, RabbitMQ messages, webhooks, Mongo documents typed
loosely) is `unknown` until a schema parses it. Prefer a Zod schema (`zod-4`) to a hand-made
type guard; write a guard only for tiny internal checks.

```ts
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
```

### Rules

- **No `any`.** Use `unknown`, generics, or a narrow cast documented with a comment at the
  boundary (e.g. Mongoose lean results inside a mapper). `@ts-expect-error` with a reason
  beats `@ts-ignore`; never commit either without a comment.
- **No non-null `!` and no `as` in domain/application.** Casts belong to mappers and brand
  constructors.
- **`readonly` by default**: value objects, events, commands, DTOs
  (`readonly` fields, `ReadonlyArray`). Aggregates mutate only through behavior methods.
- **Commands and events are plain data**: `interface`/`type` with primitives and branded
  ids; `Date`s only where the domain says so (time comes from the `Clock`).
- **Flat, named shapes.** One nesting level per interface; name nested objects instead of
  inlining them, and derive API shapes from the contract instead of redeclaring them:
  `type CreateTicketBody = z.infer<typeof createTicketBodySchema>`.
- **`satisfies`** for config tables so literals keep their narrow types
  (`const ERROR_TABLE = [...] as const satisfies ReadonlyArray<...>`).
- **Utility types** (`Pick`, `Omit`, `Partial`, `Required`, `Readonly`, `Record`, `Extract`,
  `Exclude`, `NonNullable`, `ReturnType`, `Parameters`, `Awaited`) over copy-paste. Do not
  nest more than two levels of conditional types; if a type needs a comment to read, name
  its pieces.
- **`import type`** / `import { type X }` for types (enforced by `verbatimModuleSyntax`).
- **No barrel files inside a context** except one `index.ts` that is the context's public
  surface (events and ports other contexts may use). Barrels cause cycles and slow builds.
- **Errors**: `class XError extends DomainError` with a stable `code`; never throw strings.
  Expected failures are returned as `Result<T, XError>` and absent values as `Option<T>` from
  `shared/kernel/result.ts` in `apps/api` (ADR-0014, `errors-and-results`), not thrown or
  `null`. `throw` stays for bugs and unavailable infrastructure; use `Error`'s `cause` option
  when wrapping those thrown faults. `Result`/`Option` never appear in contracts, events or the SDK.
  Under `exactOptionalPropertyTypes`, write `prop?: T | undefined` when callers pass possibly
  undefined values.
- **Async**: return `Promise<T>` explicitly on public methods, no floating promises, use
  `Promise.allSettled` when partial failure is acceptable.

## Sharing types across packages

- API request/response shapes: Zod schemas in `@tasuke/contracts` (inferred types).
- Client types: generated into `@tasuke/sdk`; `apps/admin` may import **only** `@tasuke/sdk`,
  so the SDK must re-export every type the admin needs.
- Domain types never leave `apps/api`.

## Checklist

1. `pnpm typecheck` passes with the shared base; no new `any`, `!` or unexplained casts.
2. New unions are discriminated and have an exhaustive `switch` somewhere that matters.
3. New ids are branded; new enumerations are const maps.
4. No tsconfig option listed as removed in TS 7.

## Doc sources

TypeScript 6.0 and 7.0 announcement posts (devblogs.microsoft.com/typescript); typescript-eslint
peer range on npm. The note that `emitDecoratorMetadata`/`experimentalDecorators` compile under
the native compiler comes from a community article, not from the TS release notes.
