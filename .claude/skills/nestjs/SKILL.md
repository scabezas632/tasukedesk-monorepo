---
name: nestjs
description: NestJS 12 framework practices for the Tasuke Desk API — modules, dependency injection, controllers, guards, pipes (Standard Schema validation), interceptors, exception filters, configuration, lifecycle and graceful shutdown, health checks, security, performance and the Nest testing module. Use this skill whenever you write or change Nest wiring in apps/api (modules, controllers, guards, filters, pipes, providers, bootstrap, config, tests), upgrade a @nestjs/* package, or are unsure how a Nest feature should be used without breaking the hexagonal rules.
---

# NestJS 12 in Tasuke Desk

Target: **NestJS 12.1.x** (`@nestjs/*` all on the same major), Node.js 24 LTS
(Nest 12 needs 20.19+, Nuxt 4.5 needs `^22.19 || ^24.11 || >=26`; one version for the whole
monorepo). Layers, naming and persistence rules live in `tasuke-architecture`; this skill
is only about **how to use Nest inside the infrastructure layer and the module wiring**.
Long code is in [references/patterns.md](references/patterns.md).

## Where Nest is allowed

| Layer | Nest imports |
|---|---|
| `domain/` | Never (golden rule 8) |
| `application/` | Avoid. Use cases are plain classes; the module wires them with `useFactory` |
| `infrastructure/` | Yes: controllers, guards, filters, interceptors, adapters, consumers |
| `<context>.module.ts` | Yes: the only place where tokens, factories and imports are assembled |

Plain application classes keep use case tests free of `Test.createTestingModule`, SWC and
decorator metadata (see `tdd-workflow`). Nest's testing module is for infrastructure and e2e.

## What changed in Nest 12 (vs 11) that affects us

- **ESM-only core packages.** CommonJS apps keep working through `require(esm)`, but new code
  should be ESM (`"type": "module"`, `module`/`moduleResolution: nodenext`, `.js` suffix in
  relative imports). **Vitest is the only test runner** (ADR-0022); Jest is not used.
- **Standard Schema validation is built in.** `@Body({ schema })`, `@Query({ schema })`,
  `@Param('id', { schema })` plus `StandardSchemaValidationPipe` (from `@nestjs/common`) and
  `StandardSchemaSerializerInterceptor`. With Zod 4 schemas from `@tasuke/contracts` this
  replaces `class-validator`, and **`nestjs-zod` is not needed** (its npm peer range stops at
  Nest 11). See `zod-4`.
- `@nestjs/config` accepts a Standard Schema in `validationSchema`; Joi-specific options moved
  under `validationOptions.libraryOptions`.
- `HttpException` options take `errorCode` (machine-readable); `ValidationPipe` has
  `errorFormat: 'list' | 'grouped'`.
- Terminus: the legacy `HealthIndicator` / `HealthCheckError` are gone; use
  `HealthIndicatorService` (`.check(key).up() / .down()`).
- `@Optional()` is **no longer inherited** by subclasses: redeclare it in the subclass constructor.
- Lifecycle hooks are invoked per component hierarchy level: do not rely on cross-provider
  ordering inside one hook.
- `ConsoleLogger` treats a plain object after the message as structured params. Irrelevant in
  production (we use Pino, see `observability-logging`) but visible in local runs.
- `nest upgrade` bumps every `@nestjs/*` package at once (use `--dry-run` first). It also
  moves TypeScript to 6.x, which is what the tooling supports (see `typescript`).
- `@nestjs/observe` (the official APM SaaS) exists but is **not** our observability stack.

## Rules

### Always
- Constructor injection only. Inject ports with **Symbol tokens** declared in
  `<context>.tokens.ts` (never in `domain/`); application classes receive the port as a plain
  constructor argument.
- Wire use cases with factory providers:
  `{ provide: ReplyToCustomer, useFactory: (...deps) => new ReplyToCustomer(...deps), inject: [...] }`.
- Validate every input at the controller edge with a schema from `@tasuke/contracts`
  (`@Body({ schema })`). No endpoint without a body/query/param schema.
- Give every response an allowlist schema (`@SerializeOptions({ schema })` with
  `StandardSchemaSerializerInterceptor`): `z.object()` strips undeclared keys, which protects
  golden rules 2 and 7 (no INTERNAL content, no customer email/phone by accident).
- Controllers are thin: parse input, read the `ActorRef`, build the command, call
  `useCase.execute(command)` and return `orProblem(result)` (the single `Err` → Problem Details
  conversion point, see `errors-and-results`). No business `if`s.
- Export tokens or modules from a module, never concrete infrastructure classes. Import the
  **module**, not the provider.
- Handle every promise: `await`, or `.catch()` with a log. No floating promises
  (enable `@typescript-eslint/no-floating-promises`).
- Call `app.enableShutdownHooks()` and release resources in `onApplicationShutdown`.
- Inject the `Clock` port; never `new Date()` in domain/application (see `tasuke-architecture`).

### Never
- Circular module dependencies or `forwardRef`. If two contexts need each other, one of them
  should react to a domain event from the outbox (see `outbox-inbox`) or use a port.
- `ModuleRef.get()` to resolve dependencies at runtime (service locator).
- `REQUEST`-scoped or `TRANSIENT` providers in the request path. Request context (ids for
  logs) lives in `AsyncLocalStorage`, which `nestjs-pino` already provides. Actors are never
  ambient: they travel inside commands.
- `@nestjs/event-emitter` / `@nestjs/cqrs` buses for cross-context events or to break
  cycles: domain events go to the outbox. In-process events are not durable.
- Authorization in a guard, a pipe or an interceptor (see below).
- Business `HttpException`s from use cases, and `throw` for business outcomes in general: use
  cases return `Err(domainError)` (ADR-0014). Throwing is for faults, plus the one `orProblem`
  conversion in controllers.

## Request pipeline responsibilities

```
middleware (raw body, request id) → guards (authenticate) → interceptors (before)
→ pipes (validate with contract schema) → controller → use case (authorize + act)
→ interceptors (after: response schema allowlist) → exception filters (map errors)
```

| Piece | Does | Does not |
|---|---|---|
| Guard | Authenticate (token, API key, provider signature) and attach an `ActorRef` | Decide roles/ownership. Roles, memberships and teams are loaded from Tasuke Desk, never trusted from claims (see `auth-and-identity`) |
| Pipe | Validate/parse input with a contract schema | Business rules |
| Interceptor | Cross-cutting: response allowlist, timing, trace attributes | Mutate domain state |
| Exception filter | Write every error body as RFC 9457 Problem Details (`application/problem+json`) from the error-to-HTTP table | Contain logic about *why* an error happened |
| Use case | Authorize via domain policies, enforce invariants, persist, record events | Know about HTTP |

### Guards and the actor
- One guard per mechanism: `AgentAuthGuard`, `ContactAuthGuard`, `ApiKeyGuard`, per-adapter
  signature verifiers. Compose them in a decorator (`applyDecorators(UseGuards(...))`) so a
  controller declares what it accepts in one line. There is **no implicit public endpoint**;
  public routes (health, widget bootstrap) are explicit.
- The guard stores the `ActorRef` on the request; a `@CurrentActor()` param decorator reads it.
  The controller copies it into the command (`actor`), nothing else reads it.
- Webhooks (Slack, Linear, email provider) need the raw bytes for signature checks: create the
  app with `{ rawBody: true }` and read `RawBodyRequest`. Do not disable the body parser.

### Errors
- Every 4xx/5xx is `application/problem+json` (RFC 9457, ADR-0014). Rules, the member table, the
  validation `errors[]` format and the code are in `errors-and-results`; this skill only covers
  the Nest wiring.
- Use cases return `Result`; the controller calls `orProblem(result)`, which throws a
  `DomainProblemException` that the filter turns into the Problem. No per-endpoint
  `throw err.toHttpException()`.
- **One `@Catch()` filter is the only writer of error bodies** (`ProblemDetailsFilter`, built on
  `HttpAdapterHost` so it stays platform-agnostic). It also converts Nest's own `HttpException`s
  (404 route, 405, guards), maps unexpected faults to a generic 500, logs once and never leaks the
  exception message or stack. Nest 12 has no built-in Problem Details support. The exceptions are bounded to one
  controller with `@UseFilters`, because who asks cannot read a Problem: the MCP protocol errors, and the public status page
  (`StatusPageFailureFilter`), which answers a person with a page. They reuse `classifyException` and `buildProblem`.
- Validation: `new StandardSchemaValidationPipe({ exceptionFactory })` (verified option) throws a
  `ValidationProblemException`, which the filter renders with `errors[]`.
- Guards still throw Nest exceptions, now with a stable code:
  `new UnauthorizedException('...', { errorCode: 'AUTHENTICATION_REQUIRED' })` (the `errorCode`
  option is verified in `@nestjs/common` 12.1.2); the filter uses it as the Problem `code`.

### Configuration
- `ConfigModule.forRoot({ isGlobal: true, validationSchema })` with a Zod env schema; the app
  must fail at boot on a missing or malformed variable. Group settings with `registerAs`
  and inject them typed (`ConfigType<typeof mongoConfig>`).
- Secrets (API key pepper, JWT keys, Slack signing secret) come from the environment/secret
  store, are never logged (see `observability-logging`) and are never in `registerAs` defaults.

### Lifecycle, jobs and shutdown
- The outbox relay, scheduler poller and RabbitMQ consumers are providers that start in
  `onApplicationBootstrap` and stop in `beforeApplicationShutdown` (stop taking work) /
  `onApplicationShutdown` (close connections). In-flight work is finished or nacked.
- Heavy background roles can run as a separate process using
  `NestFactory.createApplicationContext(WorkerModule)` with the same modules; keep the role
  switch in config, not in code paths.
- Health: `GET /v1/health` is trivial liveness (no dependencies). `GET /v1/health/ready` is a plain
  controller over the `ReadinessProbe` port (Mongo ping with a deadline; a failure becomes the generic 503
  Problem Details through the one filter). It will also check RabbitMQ and relay lag (see `outbox-inbox`).
  `@nestjs/terminus` is not used: its own response format would bypass `application/problem+json`.
  Exclude both from request logging and tracing.

### Security
- `helmet` for security headers (Express adapter), strict CORS per product
  (the widget is cross-origin: allowed origins come from product config, not `*`).
- Rate limiting is a port (`RateLimiter` in `shared/application`: `consume(key)` decides and counts in one step and answers allowed or the seconds to wait, `refund(key)` gives one unit back)
  with an in-memory adapter (`InMemoryRateLimiter`: a fixed window per key, bounded table, the injected `Clock`). `@nestjs/throttler` is **not** used: its timers cannot
  be driven by a fake clock and its storage choice (per-instance vs shared by the replicas) is an ADR matter, so a shared store is another adapter of the same port.
  Built for the token exchange only (`POST /v1/auth/exchange`), with two limits whose numbers come from validated env (`EXCHANGE_RATE_LIMIT_*`, see docs/07): the budget
  of each VERIFIED identity (provider + subject, consumed in `ExchangeAgentToken` after the provider vouched for the token: the caller is the panel BFF, so every login
  comes from one address) and a coarse brake per address (IPv6 by /64; `ExchangeAddressGuard` spends one unit per attempt up front through `ExchangeAddressBrake.admit`; the controller gives it back with `refund` when a token was issued: garbage, 503s and verified non-agents keep it). Both
  answer 429 + `Retry-After` and never log or repeat the address or the subject (personal data). On Express the body parser middleware runs BEFORE guards, so a guard cannot
  "not read the body": what the brake decides before is the schema validation of the body and the token verification. Limits per actor or API key id for the other
  routes are not built; behind a reverse proxy the address is the proxy's until the app trusts it (`TRUSTED_PROXIES` becomes Express `trust proxy` in `configureApp`; unset trusts nobody; docs/07).
- Reject browser `Origin` on API-key routes (see `auth-and-identity`).
- Body size limits on JSON endpoints; attachments go through the upload path, not JSON.
- Never log or return stack traces in production responses.

### Performance
- Platform adapter: **Express** (`@nestjs/platform-express`, ADR-0022). Switching to Fastify needs a
  new ADR. Platform types (`Request`, `Response`) stay inside `infrastructure/http`.
- Keep the DI graph static. `LazyModuleLoader` is for rarely used heavy modules only.
- Prefer indexes and projections over in-memory work (see `tasuke-architecture`).
- Do not cache authorization decisions across requests.

## Testing with Nest

Domain and use case tests do not use Nest (see `tdd-workflow`). Use
`Test.createTestingModule` only for infrastructure: controllers (validation, status codes,
filter mapping, guards), consumers and e2e.

- Override with fakes, not mocks of what we own: `.overrideProvider(TOKEN).useValue(new InMemoryX())`.
- Vitest needs SWC for `emitDecoratorMetadata` (esbuild does not emit it). The common setup is
  `unplugin-swc` with `legacyDecorator` and `decoratorMetadata` enabled; this comes from
  community guides, not the Nest docs, so treat it as a starting point.
- e2e: `app.createNestApplication()` + supertest against real Mongo
  (`MongoMemoryReplSet`; repositories use transactions for the outbox, ADR-0021).
  Create the app with the same global pipes/filters/interceptors as `main.ts`: put that setup
  in one `configureApp(app)` function used by both.
- Test guards for each rejection listed in `auth-and-identity` and the error-to-HTTP table for
  every domain error (status, `Content-Type: application/problem+json`, `code`, no PII).

## Checklist for a new endpoint

1. Contract schemas (request and response) in `@tasuke/contracts` (see `zod-4`).
2. Use case test and use case first (see `tdd-workflow`).
3. Controller method: auth decorator, `@Body({ schema })`, `@SerializeOptions({ schema })`,
   `@CurrentActor()`, one `execute` call. A command with nothing to answer is `@ApiNoContent()` (204); a creation
   is `@ApiOk(schema, { status: 201 })`. A route shared by two kinds of caller chooses its guard by header in a
   small composing guard (`CallerGuard`: `product-key` means a customer, otherwise an agent; each guard still authenticates by itself).
4. Domain errors it can return are in the error-to-HTTP table; its 4xx/5xx are declared in
   OpenAPI with the shared problem decorator (`errors-and-results`).
5. Regenerate `@tasuke/sdk` in the same PR (ADR-0010).
6. Logs contain ids only (see `observability-logging`).
