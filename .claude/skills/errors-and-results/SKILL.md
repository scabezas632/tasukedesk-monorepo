---
name: errors-and-results
description: Error and outcome handling in Tasuke Desk — oxide.ts Result/Option in apps/api (aggregates, policies, use cases, repositories) and RFC 9457 Problem Details (application/problem+json) for every API error response, including the error-to-HTTP table, exception filter, validation errors, the contracts schema, the SDK TasukeApiError and the Nuxt BFF. Use this skill whenever you add or change a domain error, make a function return Result or Option, write a controller or adapter that handles a failure, change an error response, add a 4xx/5xx to OpenAPI, or write a test that asserts a failure.
---

# Errors, Result/Option and Problem Details

Single source of truth for ADR-0014. Other skills link here instead of repeating it.
Long examples: [references/kernel-result.md](references/kernel-result.md) (canonical
`result.ts`, contract tests, lint rule), [references/oxide-patterns.md](references/oxide-patterns.md)
(Result/Option in each layer, tests) and
[references/problem-details.md](references/problem-details.md) (builder, filter, validation,
contracts, SDK, BFF).

## 1. Result and Option (apps/api only)

**The kernel owns the contract.** `apps/api/src/shared/kernel/result.ts` defines its **own**
`Result<T, E>` and `Option<T>` interfaces and the constructors `Ok`, `Err`, `Some`, `None`, which
are the only way to create values. Internally they wrap `oxide.ts` **1.1.0** (exact pin; pure
TypeScript, so using it in `domain/` does not break golden rule 8; no release since 2022-10-25,
CJS only, zero deps, MIT). Nothing else sees oxide types. The canonical, type-checked file and
its contract tests are in [references/kernel-result.md](references/kernel-result.md).

- `Result`: `isOk()`, `isErr()`, `unwrap()`, `unwrapErr()`, `unwrapOr()`, `map()`, `mapErr()`,
  `andThen()`, `match({ Ok, Err })`.
- `Option`: `isSome()`, `isNone()`, `unwrap()`, `unwrapOr()`, `map()`, `match({ Some, None })`.
- Nothing else exists: no `Result.safe`, `Option.from`, `Result.all`, `into`, `okOr`, free `match()`.
  Need more? Extend the interface and the contract suite in the kernel first.
- **Never write `from 'oxide.ts'` outside `result.ts`.** `no-restricted-imports` enforces it
  (config in `monorepo` `references/boundaries.md`); a convention without a lint rule does not hold.
- Swapping the library (or writing an own implementation) means rewriting `result.ts` only; the
  contract suite must still pass. `@tasuke/sdk`, `@tasuke/contracts`, `apps/admin` and
  `packages/widget` never depend on `oxide.ts` or on the kernel.

| Situation | Use |
|---|---|
| Domain rule violated, authorization denied, not found, conflict, optimistic concurrency, invalid input to a value object | `Result<T, SpecificError>` |
| A value that may legitimately not exist (`findById`, optional domain field where it reads naturally) | `Option<T>` |
| Bug, broken invariant that means a programming error, Mongo/RabbitMQ unavailable, anything unexpected | `throw` (becomes a generic 500) |
| DTOs, contracts, events, anything on the wire | Plain JSON / Zod. **Never** `Option` or `Result` |

### Rules

1. Aggregate behavior, factories, value-object parsing and policies return `Result` instead of
   throwing: `Result<void, E>` for commands, `Result<T, E>` for factories.
2. Use cases return `Promise<Result<Output, A | B | C>>` with the **specific** `DomainError`
   subclasses they can produce, exported as a named union (`ReplyToCustomerError`). Never a bare
   `DomainError`: adapters need the union to map exhaustively and to see new errors at compile time.
3. Repositories: `findById(id): Promise<Option<T>>`; `save(aggregate): Promise<Result<void,
   ConcurrencyError>>`. A missing aggregate becomes the use case's `Err(new XNotFoundError(id))`.
4. Propagate with an early return of the checked value: `if (r.isErr()) return r;` (the narrowed
   `Err<E>` is assignable to any `Result<U, E | ...>`, so there is no `Err(r.unwrapErr())`
   boilerplate and no propagation helper). Prefer `match`, `map` and `andThen` for short
   transformations. **Never call `unwrap()` without a prior `isOk()` / `isSome()` check**
   (`unwrap` throws on `Err`). Narrowing works in the `true` branch only; after an early return
   the variable keeps its declared type.
5. `andThen` requires the callback's error type to fit the receiver's `E`: a callback that can
   return a new error type fails to compile. Widen first
   (`(r as Result<T, A | B>).andThen(...)`) or use early returns, the default style here.
6. `void` results are `Ok(undefined)` (`Ok()` without an argument does not compile).
7. Domain events are recorded only on success paths, after the invariant check passes.
8. A `Result` is never discarded: no `void useCase.execute()` and no ignoring an `isErr()`.
   Inside a `UnitOfWork`, always propagate the `Err` so the transaction rolls back (below).
9. Catch exceptions only to wrap an expected infrastructure outcome into a `Result` at the
   adapter that knows it (for example Mongo `E11000` on a unique index → `Err(DuplicateError)`).
   Everything else propagates. Wrap with `cause`, do not log in the lower layer.

### Domain errors

```ts
export class ReplyNotAllowedError extends DomainError {
  readonly code = 'REPLY_NOT_ALLOWED'; // stable SCREAMING_SNAKE_CASE; the contract with TasukeApiError.code
  constructor() { super('The actor cannot reply to the customer on this ticket'); }
}
```

One class per rule, a stable `code` (kept from before; **not** `{PREFIX}_{NUMBER}`), a message that
is English, static and **PII-free** (it becomes the Problem `detail` and reaches logs: no
customer email/phone, no message text; golden rule 7). Never change a `code` once released.

### Where `Err` goes (each adapter translates to its channel)

| Adapter | On `Err` |
|---|---|
| HTTP controller | `return orProblem(await useCase.execute(...))`: the single conversion point; it throws a `DomainProblemException` and the global filter writes the Problem. Never a per-endpoint `throw err.toHttpException()` |
| Slack handler | Ephemeral message from the i18n key `errors.<code>`; never raw `detail`; log `warn` with `code` |
| RabbitMQ consumer | Business `Err`: ack and log `warn` with `code` (a retry cannot succeed). `ConcurrencyError` and infrastructure faults: throw so the consumer nacks with requeue (`outbox-inbox`) |
| Scheduler task | Business `Err`: complete the task and log; infrastructure faults: leave it for retry |
| Test | Assert `isErr()` and the class or `code` |

### UnitOfWork and `Err`

`UnitOfWork.run` takes `() => Promise<Result<T, E>>`, **commits on `Ok`, rolls back on `Err` or
throw**, and returns the `Result`. Joined (nested) calls return the `Err` to the outer work, which
must return it too. Implementation in `references/oxide-patterns.md`.

## 2. Problem Details (RFC 9457)

Every 4xx and 5xx is `Content-Type: application/problem+json`. RFC 9457 obsoletes RFC 7807.

| Member | Rule |
|---|---|
| `type` | Absolute URI `${PROBLEM_TYPE_BASE_URI}/<kebab-case-of-code>` (config value; `REPLY_NOT_ALLOWED` → `.../reply-not-allowed`). `about:blank` only for generic HTTP errors without a domain code (unknown route, 405) |
| `title` | Stable per type, English, not localized. For `about:blank`, the HTTP reason phrase (RFC). Clients never parse it |
| `status` | The HTTP status (same as the response) |
| `detail` | Human-readable, English, **no PII**, no stack, no internal messages. For 5xx always `An unexpected error occurred`. Clients never parse it |
| `instance` | Request path **without query string** (it may carry PII) |
| `code` | Extension. The domain error `code`; `VALIDATION_FAILED` for validation. What `TasukeApiError.code` exposes |
| `traceId` | Extension. OpenTelemetry trace id of the request (the same `trace_id` as in logs); omitted if there is no active span |
| `errors` | Extension, validation only: `[{ pointer, detail, code? }]` |
| `field`, `reason` | Extension, 4xx domain errors that name the input they refused (`INVALID_PRODUCT_DATA` → `field: 'timeZone'`; `INVALID_SLA_SETTINGS` → `field: 'calendar', reason: 'INVALID_HOLIDAY'`). Only the field name and a fixed SCREAMING_SNAKE_CASE code, **never a value**; the contract patterns admit nothing else. Omitted otherwise and on every 5xx |

Clients read a refused field from `field`/`reason`, never by parsing `detail`. An error opts in through the
`DomainError` constructor (`super(message, { problemField: { field, reason } })`), never because it happens
to have a `field` or `reason` property: some `reason`s (authentication failures, for one) must not reach a client.
An internal error mapped to 5xx (`INVALID_AGENT_SESSION_DATA`) does not opt in.

Clients localize with `code` + i18n (`errors.<code>`), never from `title` or `detail`.

### Validation failures (`422`, `code: 'VALIDATION_FAILED'`)

Well-formed input that fails its schema is `422 Unprocessable Content` (as in the RFC 9457
example). A body that cannot be parsed at all (malformed JSON, wrong content type) stays `400`
from the body parser and is converted by the filter's `HttpException` branch (`about:blank`,
title `Bad Request`). Domain rule violations keep their own status from the mapping table and
are told apart by `code`, never by status alone.

`errors[].pointer` is a JSON Pointer in URI-fragment form like the RFC example (`#/profile/color`,
`#` for the root), built from the Zod issue path with `~` → `~0` and `/` → `~1`. `detail` is the
schema message (an i18n key or code per `zod-4`), `code` is the Zod issue code. **Never echo input
values.** Wire it with `new StandardSchemaValidationPipe({ exceptionFactory })` (option verified in
`@nestjs/common` 12.1.2) so the pipe throws a `ValidationProblemException`.

A field that only a use case can refuse because it needs stored state, yet that the ADR answers as
`VALIDATION_FAILED` (ADR-0095 §4, ADR-0125 §1: a `noteIds` entry that is not an agent's note of the
origin), returns the kernel `ValidationFailedError(field)`. `buildProblem` writes it as the same
problem, with one `errors[]` entry (`pointer: '#/<field>'`, `detail: 'validation.invalid'`) and no
`field` member, so it satisfies `ValidationProblemDetails`. Never a value of the request.

### Implementation (infrastructure only)

- One table `DomainError class → HTTP status + title` (`satisfies`-typed) in
  `infrastructure/http`, plus a test that fails when a `DomainError` subclass is missing.
- A pure `buildProblem()` function (no Nest imports, unit-tested) assembles the body.
- One global `@Catch()` filter is the **only writer** of error bodies. Branch order:
  `DomainProblemException` → `DomainError` thrown by mistake (same table; log `error`) →
  `ValidationProblemException` → other `HttpException` (Nest built-ins such as 404 route, 405,
  guards; use `errorCode` as `code` when set) → anything else (500, generic). It sets
  `Content-Type: application/problem+json`, logs once (`warn` for 4xx with `code`, `error` for 5xx
  with `err` and trace id) and never leaks the exception message or stack.
- Nest 12 has **no built-in Problem Details support** (checked in `@nestjs/common` 12.1.2 and its
  docs): its default body is `{ statusCode, message, error? }`, plus `errorCode` when set.
- Guards throw Nest exceptions with a code: `new UnauthorizedException('...', { errorCode:
  'AUTHENTICATION_REQUIRED' })`. They are infrastructure and still never authorize (`nestjs`).
- A problem that needs a response header (the `WWW-Authenticate` challenge of a 401, the `Retry-After` of a 429 `RATE_LIMITED`, RFC 6585/9110) is thrown as
  `new DomainProblemException(error, { 'Retry-After': '30' })` (constants only); the filter writes the headers, and sets `Retry-After` itself only for a 503
  that did not choose one. Declare a 429 in OpenAPI with `@ApiRateLimited()` (it can say the header; `@ApiProblems` cannot). A route that cannot produce a
  status does not declare it: a 503 is only a customer's key set or an identity provider that cannot answer; a store that fails is a 500.
- Commands with nothing to answer are `204` (`@ApiNoContent()`, no body, the SDK reads `Promise<void>`); creations answer 201 with what the client needs.
- Lists that take a page answer `422 INVALID_LIST_QUERY` (`code` of `InvalidListQueryError`) for a limit or a cursor that cannot exist, naming the field (`field` member) and never the value.

### Contracts, OpenAPI, SDK, BFF

- `packages/contracts` exports Zod `ProblemDetails` (`.meta({ id: 'ProblemDetails' })`) and
  `ValidationProblemDetails`. A shared `@ApiProblems(...)` decorator (sibling of `@ApiOk`) documents
  4xx/5xx as `application/problem+json` using those schemas (ADR-0013).
- `@tasuke/sdk` stays **exception-based** (no `oxide.ts` dependency: external teams consume it). The
  orval mutator parses `application/problem+json` into `TasukeApiError` exposing `status`, `code`,
  `type`, `title`, `detail`, `instance`, `traceId`, `errors`, `field`, `reason`. A non-problem error body becomes
  `TasukeApiError` with `code: 'UNKNOWN'`.
- Nuxt BFF forwards the problem (status + body; already PII-free) and the UI shows
  `errors.<code>` (`frontend-clients`).

## 3. Tests

- Aggregates, policies, use cases: `expect(result.isErr()).toBe(true)` and the error class or
  `code`; unwrap only after asserting `isOk()`. No `toThrow` / `rejects` for business outcomes.
  `toThrow` stays valid for genuine faults (bugs, unavailable infrastructure).
- Failed use cases write nothing: assert no outbox rows and no scheduled task.
- Table-driven over actors for every policy (`tdd-workflow`).
- HTTP: a minimal Nest app with throwing controllers asserts status, `Content-Type` containing
  `application/problem+json`, a body that parses with the contracts `ProblemDetails` schema, and
  absence of PII canaries (`observability-logging`). One test per mapping-table row.

## Checklist

1. New rule: failing test first, then a `DomainError` subclass with a stable `code` (and `problemField` when it names a field).
2. Aggregate/policy returns `Result`; use case union updated; events only on success.
3. Mapping-table row (status, title) added; contracts/OpenAPI problem responses declared; SDK regenerated.
4. i18n key `errors.<code>` added for the UI and Slack (es first).
5. No `oxide.ts` import outside `result.ts`; no `unwrap()` without a check; kernel contract suite green.
6. `detail`, logs and spans carry no PII.

## Doc sources

RFC 9457 (rfc-editor.org/rfc/rfc9457); oxide.ts 1.1.0 README and `dist/*.d.ts`; `@nestjs/common`
12.1.2 type definitions (`HttpException` options, `StandardSchemaValidationPipe`); ADR-0014.
