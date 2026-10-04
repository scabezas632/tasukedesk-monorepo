---
name: tdd-workflow
description: Test-driven development workflow and test conventions for Tasuke Desk (Vitest, in-memory adapters, repository contract tests, mongodb-memory-server replica set, Clock injection, e2e with supertest, Playwright for the widget). Use this skill whenever you implement or change behavior, fix a bug, add an adapter, or write any test in this repository — tests come first, so read this before writing production code.
---

# TDD in Tasuke Desk

Every behavior change starts with a failing test. The loop is **red → green → refactor**,
and each step is small: one rule, one test, minimal code to pass, then clean up.

Why it matters here: most of the system's value is in its rules (who can reply, what
reaches the customer, when side effects fire). Those rules must be pinned by tests
before they exist in code, otherwise a refactor or a new adapter silently breaks them.

## Test levels

| Level | What | Tools | Location |
|---|---|---|---|
| Domain | Aggregates, value objects, policies, specifications | Vitest, no mocks of frameworks | `domain/__tests__` |
| Use case | Application services with in-memory adapters | In-memory repos, `FakeClock`, spy ports | `application/__tests__` |
| Contract | Same suite run against in-memory and Mongo repositories | `MongoMemoryReplSet` from `mongodb-memory-server` | `infrastructure/persistence/__tests__` |
| Adapter | Slack/email/Linear/RabbitMQ translation to commands | Recorded payload fixtures | `infrastructure/<integration>/__tests__` |
| E2E | HTTP API through Nest | supertest + real Mongo | `apps/api/test/` |
| Widget/UI | Web Components and critical admin flows | Playwright | `packages/widget/test`, `apps/admin/test` |

**Vitest is the only test runner** (ADR-0022); never add Jest. Mongo-backed tests (contract, e2e)
use `MongoMemoryReplSet` because repositories write the aggregate and its outbox rows in one
transaction (ADR-0021):

```ts
import { MongoMemoryReplSet } from 'mongodb-memory-server';

// transactions need a replica set and the wiredTiger storage engine
const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
const uri = replSet.getUri();
// ...
await replSet.stop();
```

Start it once per run (vitest `globalSetup`, `apps/api/test/support/mongo-global-setup.ts`) and give each
test file its own database (`openTestDatabase()` in `test/support/mongo.ts`, `createTestApp()` for e2e).
Files that need it are named `*.mongo.spec.ts` (the `mongo` vitest project; plain `*.spec.ts` stay Node-only
and fast). Pin the `mongod` binary in `apps/api/package.json` (`config.mongodbMemoryServer.version`, the
same series as the Docker Compose image; `MONGOMS_VERSION` also works).
Testcontainers is allowed only for RabbitMQ topology tests (Phase 2).

Aim for the pyramid: many domain and use case tests, fewer contract/adapter tests, a
handful of e2e flows.

## Rules

- **Name tests as behavior, in English**:
  `it('rejects a customer reply from a specialist team member')`.
- **Arrange with builders**, not giant literals: `aTicket().owned(helpDesk).withOpenEscalation().build()`.
  Builders live in `test/builders/` per context.
- **Inject time.** Use `FakeClock` and advance it explicitly
  (`clock.advance({ seconds: 30 })`). Never use real timers or `setTimeout` in tests.
- **No mocking of what you own.** Use in-memory implementations of your ports. Mock
  only at the edges you do not own (Slack API client, SMTP), and prefer fakes there too.
- **Contract tests for every repository port.** Write the suite once as a function and
  run it against both implementations:

  ```ts
  export function ticketRepositoryContract(make: () => Promise<TicketRepository>) {
    it('persists and reloads a ticket with its version', async () => { /* ... */ });
    it('returns Err(ConcurrencyError) on a stale write', async () => { /* ... */ });
    it('returns None for an unknown id', async () => { /* ... */ });
  }
  describe('InMemoryTicketRepository', () => ticketRepositoryContract(async () => new InMemoryTicketRepository()));
  describe('MongoTicketRepository', () => ticketRepositoryContract(makeMongoRepo));
  ```

- **Invariants are table-driven.** For transitions and policies, enumerate cases:

  ```ts
  it.each([
    ['help desk agent', helpDeskAgent, 'allowed'],
    ['technology agent', techAgent, 'ReplyNotAllowedError'],
    ['onboarding agent', onboardingAgent, 'ReplyNotAllowedError'],
  ])('reply to customer as %s → %s', async (_, actor, expected) => { /* ... */ });
  ```

- **Assert outcomes, not exceptions.** Domain and use case failures are `Result` values
  (ADR-0014, `errors-and-results`): assert `result.isErr()` and the error class or `code`
  (`expectErr(result, ReplyNotAllowedError)`), and call `unwrap()` only after asserting `isOk()`
  (`expectOk(result)`). Do not use `toThrow` / `rejects` for business outcomes; keep them for
  genuine faults (bugs, unavailable infrastructure). A failed use case writes nothing: assert no
  outbox rows and no scheduled task. The kernel `Result`/`Option` has its own contract suite that
  runs against our module, not against `oxide.ts`.
- **HTTP errors are `application/problem+json`.** Controller tests assert status,
  `Content-Type`, `code`, that the body parses with the contracts `ProblemDetails` schema, and that
  no PII appears (golden rule 7).

- **Race conditions get explicit tests**, e.g. cancel vs. send of a delayed reply:
  run both against the real Mongo adapter and assert exactly one wins.
- **Every invariant in `tasuke-domain/references/invariants.md` has a test.**
  When you add one, add the test in the same PR.
- **Bug fixes start with a test that reproduces the bug.**

## Workflow for a new use case

1. Write the domain test for the new rule → make it pass in the aggregate.
2. Write the use case test with in-memory repos, `FakeClock` and spy ports → implement.
3. If persistence changed, extend the contract suite → implement the Mongo adapter.
4. Write an adapter test from a real payload fixture (Slack, email, webhook).
5. Add or extend one e2e test only if a new HTTP flow exists.
6. Refactor with all tests green; then commit (see `commit-and-pr`).

## Coverage

Coverage is a signal, not the goal. Domain and application layers should be close to
fully covered; do not chase coverage in Nest wiring or DTOs.
