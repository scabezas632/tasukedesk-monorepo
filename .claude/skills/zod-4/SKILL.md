---
name: zod-4
description: Zod 4 schema conventions for Tasuke Desk — shared request/response/event schemas in packages/contracts, validation at the HTTP, webhook, message and environment boundaries, error customization without leaking PII, JSON Schema/OpenAPI output and Zod 3 to 4 migration traps. Use this skill whenever you create or change a Zod schema, add or change an API request or response shape, parse an external payload (Slack, email, Linear, RabbitMQ, env vars), or migrate Zod 3 code.
---

# Zod 4 in Tasuke Desk

Version: **zod 4.6.x** (`import { z } from 'zod'`; the root export is Zod 4). Zod 4 implements
Standard Schema, which NestJS 12 consumes directly (`nestjs`) so no `nestjs-zod` is needed.

## Where Zod lives

| Place | Zod allowed | Notes |
|---|---|---|
| `packages/contracts` | Yes, this is its job | Request/response bodies, query objects, event payloads, shared enums. Exports schema + inferred type |
| `apps/api/**/infrastructure/**` | Yes | Controllers (`@Body({ schema })`), webhook/message parsing, env schema, Mongo document parsing in mappers |
| `apps/api/**/application`, `domain` | **No** | The domain enforces its own invariants with value objects and aggregates (golden rule 8). Application commands are plain types |
| `packages/sdk` | Types only | Generated from OpenAPI (ADR-0010); do not import runtime Zod into browsers unless needed |
| `packages/widget` | Avoid; if needed `zod/mini` | Bundle size matters in embedded code; `zod/mini` is tree-shakable |
| `apps/admin` | Server routes and forms, for **shape** checks | Import types/schemas only from `@tasuke/sdk` among `@tasuke/*`. Business rules stay in the API |

A schema describes the *wire shape*. A rule like "no SOLVED while escalations are open" is
never a schema refinement: it is an invariant in the domain.

## Contracts package conventions

```
packages/contracts/src/
  ticketing/
    open-ticket.schema.ts     # request + response schemas + inferred types
    ticket-events.schema.ts   # event payloads (versioned)
  shared/
    ids.ts  enums.ts  pagination.ts  problem-details.ts   # ProblemDetails + ValidationProblemDetails
  index.ts                    # re-exports; no side effects
```

```ts
import { z } from 'zod';

export const TicketSource = { WEB: 'WEB', EMAIL: 'EMAIL', API: 'API' } as const;
export const ticketSourceSchema = z.enum(TicketSource); // enum-like object accepted by z.enum

export const openTicketBodySchema = z.strictObject({
  productKey: z.string().min(1).optional(),
  source: ticketSourceSchema,
  externalId: z.string().min(1).max(200).optional(),
  subject: z.string().trim().min(1).max(200),
  body: z.string().min(1).max(20_000),
});
export type OpenTicketBody = z.infer<typeof openTicketBodySchema>;

export const ticketSummarySchema = z.object({
  id: z.string(),
  number: z.string(), // e.g. IBU-1042
  subject: z.string(),
  statusCategory: z.enum(StatusCategory),
  updatedAt: z.iso.datetime(),
});
```

- One file per use case or resource; export `xSchema` and `type X = z.infer<typeof xSchema>`.
- **Response schemas are allowlists**: `z.object()` strips undeclared keys, and Nest's
  serializer applies them (`@SerializeOptions({ schema })`). Never add a field to a response
  schema that carries customer email/phone, INTERNAL message content or tokens
  (golden rules 2 and 7).
- **Request schemas**: `z.object()` (strips unknown keys) for tolerant public bodies,
  `z.strictObject()` where silently ignoring a typo is dangerous (settings, workflow editor).
  Say which in a comment if it is not obvious.
- Dates on the wire are ISO strings (`z.iso.datetime()`). Convert to `Date` in the adapter,
  or use `z.codec(z.iso.datetime(), z.date(), { decode, encode })` for symmetrical
  decode/encode at an SDK/BFF boundary. Domain time still comes from the `Clock`.
- Query strings: `z.coerce.number()`, `z.coerce.boolean()` is a trap (`"false"` is truthy);
  use `z.stringbool()` for flags.
- Event payloads carry `schemaVersion` and are `z.discriminatedUnion('type', [...])`
  (see `outbox-inbox`). Add optional fields; never change a field's type in place.
- Branded ids: `z.string().brand<'TicketId'>()` when the contract should hand out branded
  types (see `typescript`).
- Name shared enums once (const map + `z.enum`) and reuse them in domain code through a
  plain type, not by importing Zod into the domain: if the domain needs the same union, the
  domain owns the const map and `contracts` imports it from the shared kernel or mirrors it
  with a test that fails when they diverge.

## Parsing at the boundaries

```ts
const result = slackInteractionSchema.safeParse(payload);
if (!result.success) {
  logger.warn({ issues: z.flattenError(result.error) }, 'slack_payload_rejected');
  return; // ack and drop; never retry a payload that cannot parse
}
const command = toReplyCommand(result.data, actor);
```

- Parse once at the edge, pass typed data inward. Do not re-validate inside use cases.
- Env: parse `process.env` at boot and fail fast (see `nestjs`, configuration).
- Messages from RabbitMQ: parse with the contract schema; an unparseable message is
  dead-lettered, not requeued forever (see `outbox-inbox`).
- Mongo documents are trusted in repositories (we wrote them); parse only data that crossed
  a trust boundary.

## Errors, messages and PII

- Customize with the single `error` option: `z.string().min(1, { error: 'validation.required' })`
  or `error: (issue) => ...`. `message`, `invalid_type_error`, `required_error` and `errorMap`
  are Zod 3 style.
- Schema messages are **i18n keys or codes**, never end-user prose (UI copy goes through i18n;
  API errors are English codes and Problem Details `title`/`detail` are never shown to users).
- The API answers validation failures with a `422` `application/problem+json` body
  (`code: 'VALIDATION_FAILED'`) whose `errors[]` has `{ pointer, detail, code }` per issue: the
  `pointer` is a JSON Pointer (`#/profile/color`) built from the issue path, `detail` is the schema
  message and `code` the Zod issue code (see `errors-and-results`). **Do not echo input values**
  (they can be emails or message text). Zod omits input from issues by default; never pass
  `reportInput: true` when parsing customer data. Default Zod messages such as
  `unrecognized_keys` echo client-sent key names; the Problem mapper replaces that one.
- Formatters: `z.flattenError(err)`, `z.treeifyError(err)`, `z.prettifyError(err)`
  (the `.format()`/`.flatten()` methods are deprecated; `.formErrors` is removed).
- Never log the parsed payload of a customer message; log the issues only (see
  `observability-logging`).

## Refinements and transforms

```ts
export const dateRangeSchema = z
  .object({ from: z.iso.datetime(), to: z.iso.datetime() })
  .refine((v) => v.from < v.to, { error: 'validation.date_range', path: ['to'] });

// Several issues:
const schema = z.array(z.string()).superRefine((val, ctx) => {
  if (val.length !== new Set(val).size) {
    ctx.addIssue({ code: 'custom', message: 'validation.duplicates', input: val });
  }
});
```

- `.refine()` no longer narrows types through type predicates; `ctx.path` is gone; the
  `z.ZodIssueCode` enum is legacy, use the string `'custom'`.
- Prefer a schema that *describes* over a transform that *fixes*. Keep `.transform()` for
  trimming, normalizing case of identifiers and parsing wire formats.
- `.default(x)` short-circuits on `undefined` and returns `x` without parsing it; use
  `.prefault(x)` when the default must go through the schema (Zod 3 behaviour).
- Defaults now apply inside optional fields; re-check inferred types after migration.

## Zod 3 to 4 migration traps

| Zod 3 | Zod 4 |
|---|---|
| `z.string().email()`, `.uuid()`, `.url()`, `.datetime()` | `z.email()`, `z.uuid()` (strict RFC variant bits; `z.guid()` is permissive), `z.url()`, `z.iso.datetime()` |
| `.ip()`, `.cidr()` | `z.ipv4()`/`z.ipv6()`, `z.cidrv4()`/`z.cidrv6()` |
| `{ message }`, `required_error`, `invalid_type_error`, `errorMap` | `{ error }` (string or function) |
| `.strict()`, `.passthrough()` | `z.strictObject()`, `z.looseObject()` |
| `.merge(B)` | `.extend(B.shape)` or spread shapes; `.deepPartial()` is removed |
| `z.record(valueSchema)` | `z.record(keySchema, valueSchema)`; enum keys must all be present (use `z.partialRecord` for optional keys) |
| `z.nativeEnum(E)` | `z.enum(E)` |
| `.nonempty()` | `.min(1)` (type is `string[]`, not a non-empty tuple); use `z.tuple([...], rest)` if the tuple type matters |
| `z.function()` as a schema | A function factory with `.implement()`; do not validate callbacks |
| `z.promise()` | Await first, then parse |
| `ZodEffects`, `schema._def` | Removed; use `schema._zod.def` only in tooling |
| `z.number()` accepted `Infinity` and unsafe ints | Rejected; `.int()` means safe integers |
| `z.unknown()`/`z.any()` keys optional | Required unless you add `.optional()` |
| `z.ZodType<Output, Def, Input>` | `z.ZodType<Output, Input>` |
| Recursive types via `z.lazy` casts | Use getters: `get children() { return z.array(Node) }` |

## JSON Schema and OpenAPI

- `z.toJSONSchema(schema, { target, io, unrepresentable, reused, cycles })` produces JSON
  Schema (targets include `draft-2020-12` and `openapi-3.0`); `io: 'input' | 'output'` picks
  the side for coerce/default/transform schemas. Attach docs with `.meta({ title, description })`.
- **OpenAPI route (ADR-0013):** `@nestjs/swagger` 12 converts Zod natively (Zod ≥ 4.2 exposes
  `~standard.jsonSchema`; Nest requests `target: 'openapi-3.0'` and moves `$defs` into
  `components.schemas`). Do **not** configure `standardSchemaConverter` or add `zod-openapi`;
  the document stays OpenAPI 3.0.
  - Requests: `@Body({ schema })`, `@Query({ schema })`, `@Param({ schema })` (input side).
  - Responses are never inferred from return types. Declare every response with the shared
    `@ApiOk(schema)` decorator, which applies `@ApiResponse({ status, standardSchema })` and
    `@SerializeOptions({ schema })` together (output side). 4xx/5xx responses are documented
    as `application/problem+json` with the shared `ProblemDetails` schema (`.meta({ id:
    'ProblemDetails' })`, plus `ValidationProblemDetails` for 422) through a sibling decorator
    (`errors-and-results`).
  - Name reusable schemas with `.meta({ id: 'Ticket' })` so they become named components and
    named SDK types. Confirm the component names in `openapi.json` when the API is scaffolded.
- `@tasuke/sdk` is generated from that document with orval (ADR-0013, `monorepo`); a response
  without `@ApiOk` ends up untyped in the SDK, so review the `openapi.json` diff in every PR.
- Snapshot `z.toJSONSchema(...)` of the public contracts in a test: an unreviewed change
  becomes a visible diff.

## Testing schemas

- Table-driven (`it.each`) valid and invalid fixtures per schema; assert issue `code`/`path`,
  not message text.
- Fixtures for webhook/event payloads are recorded real payloads with PII removed
  (see `tdd-workflow`).
- A test per response schema proving a forbidden field passed in is stripped.

## Doc sources

zod.dev (v4 changelog, API, JSON Schema, codecs, mini); NestJS validation and serialization
docs; `@nestjs/swagger` 12.0.0 release notes.
