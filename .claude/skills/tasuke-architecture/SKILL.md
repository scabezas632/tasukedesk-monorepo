---
name: tasuke-architecture
description: Hexagonal + DDD architecture rules for the Tasuke Desk NestJS backend. Use this skill whenever you create or modify anything under apps/api — a new use case, aggregate, repository, controller, module, event, projection or scheduled task — or when deciding where a piece of code belongs, even if the task looks small.
---

# Tasuke Desk backend architecture

The backend is a NestJS app organized as **bounded contexts**, each split into
hexagonal layers. The goal is that the domain can be tested and reasoned about without
any framework, and that every external system is a replaceable adapter.

## Bounded contexts

```
apps/api/src/
  ticketing/          Ticket, Message, transitions, customer replies, delivery
  escalations/        Escalation aggregate, redirects, information requests
  products/           Product, Team (with level), Workflow, Status, SLA policy + level targets, notification rules
  contacts/           Contact, Company, ContactResolver chain
  identity/           Agent (linked identities, product memberships, platformAdmin), API keys,
                      used-jti store, token exchange, AgentIdentityProvider port
  canned-responses/   Canned responses (later: macros)
  automations/        Event and time-based rules (event → condition → action)
  analytics/          Read models / projections for statistics
  audit/              Audit trail: append-only projection of outbox events (ADR-0021)
  scheduling/         Mongo-backed scheduler for time-based work
  knowledge/          Customer academy (ADR-0170), «Tasuke Dojo» in the panel. It and ticketing never import each other,
                      in any layer (lint: `separateContexts` in eslint.config.mjs); published events are the contract.
                      `AcademyPortal` (ADR-0176) is its settings of a portal; who enters one (visits, sessions, tokens) is of `contacts`
  bulletins/          Service bulletins (ADR-0173), «Tasuke Shirase» in the panel: the organization's, never a product's. Components, their groups,
                      the widgets each one is seen in, and the incidents and maintenances (`Bulletin`). Who says that an incident happens to them too
                      is personal data and lives in `contacts`, behind its port `BulletinCustomers`: never in an event. The link of a ticket to one is
                      `Ticket.bulletinId`, in ticketing (which asks its port `BulletinDirectory`); here the linked ones are only counted (`BulletinTickets`).
                      The monitoring (§6) lives here too: `MonitoringConnection` is the aggregate, and a `MonitoringSignal` is a record kept 7 days, no event.
                      `MonitoredService` says which components a service affects (§7); an alert adds the ones nobody knew (`noteAlert`), without an event.
                      `StatusPages` (§8) holds the public pages, one per group and a general one: what a page may show is decided only in
                      `application/status-page-content.ts`, for the public one, its preview and the panel alike
  privacy/            Requests about personal data (ADR-0191), the organization's. `PersonalDataRequest` holds who the person is, what stays and the run of its erasure.
                      It knows nobody's collections: each context registers a `PersonalDataHolder` (`erase`, `remaining`), which must be safe to repeat.
                      `TicketFreezer`, `ContactFreezer`, `TicketCorrector` and `ContactCorrector` (§5) are ports of ticketing and contacts that join its unit of work.
                      `privacy reapply` builds those same holders by hand (`reapplying-over-mongo.ts`), without the application: a new one joins both places.
                      What a person is told goes the same way: `PersonDataSource` (what each context keeps), `PersonConversations` (their tickets as they read
                      them) and `InternalTextSource` (what only the officer reads). `Disclosure` is the part of the request that holds the file and the extract
  shared/             Kernel (shared/kernel): Result/Option, DomainEvent, Clock, ids, base errors
```

Contexts communicate through **domain events** (via the outbox) or through explicit
application-level ports. Never import another context's domain internals or repository.

## Layers inside a context

```
<context>/
  domain/           Entities, value objects, aggregates, domain events, domain errors,
                    repository interfaces (ports), policies, specifications
  application/      Use cases (one class per use case), commands, query handlers,
                    application ports (Clock, Notifier, OutboundCustomerChannel, ...)
  infrastructure/
    persistence/    Mongoose schemas, mappers, Mongo repository implementations
    http/           Controllers, request/response DTOs
    messaging/      RabbitMQ publishers/consumers
    <integration>/  Slack, email, Linear adapters
  <context>.module.ts   Nest wiring only
```

**Dependency rule:** `infrastructure → application → domain`. Never the other way.
The domain imports nothing from `@nestjs/*`, `mongoose`, `amqplib`, Slack or Linear SDKs.
Enforce it with an ESLint rule (`eslint-plugin-boundaries` or `no-restricted-imports`);
ready-made config is in the `monorepo` skill (`references/boundaries.md`).

## File and class naming

Files are `kebab-case`, one main concept per file, suffix by role. Classes are PascalCase.

| Role | File | Class / symbol |
|---|---|---|
| Aggregate, entity | `domain/message.entity.ts` | `Message` |
| Value object | `domain/ticket-number.vo.ts` | `TicketNumber` |
| Domain event | `domain/message.events.ts` | `ReplyScheduled` (type `ticketing.reply-scheduled`) |
| Domain error | `domain/reply-not-allowed.error.ts` | `ReplyNotAllowedError` |
| Policy / specification | `domain/can-reply-to-customer.policy.ts` | `CanReplyToCustomerPolicy` |
| Repository port | `domain/message.repository.ts` | `MessageRepository` (interface) |
| Command + use case | `application/reply-to-customer.command.ts`, `.use-case.ts` | `ReplyToCustomerCommand`, `ReplyToCustomer` |
| Application port | `application/ports/scheduler.port.ts` | `Scheduler` (interface) |
| Query handler / read port | `application/get-ticket-thread.query.ts` | `GetTicketThread`, `TicketThreadReader` |
| Mongo schema, mapper, repository | `infrastructure/persistence/message.schema.ts`, `message.mapper.ts`, `mongo-message.repository.ts` | `MessageDoc`, `MessageMapper`, `MongoMessageRepository` |
| Controller, consumer, adapter | `infrastructure/http/reply.controller.ts`, `infrastructure/messaging/*.consumer.ts`, `infrastructure/slack/*.ts` | `ReplyController` ... |
| DI tokens | `<context>.tokens.ts` | `MESSAGE_REPOSITORY` (Symbol) |
| Tests | `__tests__/<file>.spec.ts` beside the layer; builders, in-memory adapters and fakes in `test/` | `InMemoryMessageRepository`, `FakeClock` |

Ports are named for the capability, not the technology (`Scheduler`, not `MongoSchedulerService`).
Ready-to-copy examples are in the references listed at the end.

## Conventions

- **Use cases**: one class, one public `execute(command)` method, named as a verb in
  PascalCase: `OpenTicket`, `ReplyToCustomer`, `EscalateTicket`, `RedirectEscalation`.
  Every command carries an `actor` (`ActorRef`) — there are no anonymous writes.
- **Authorization** lives in the use case via domain policies
  (`CanReplyToCustomerPolicy`), not in guards alone. Guards may add coarse checks.
- **Errors and outcomes** (ADR-0014, full rules in `errors-and-results`): expected failures are
  explicit `DomainError` classes with a stable `code` (`InvalidTransitionError`,
  `ReplyNotAllowedError`) **returned** as `Result<T, E>`, never thrown; `Option<T>` replaces
  `null` for values that may not exist. `throw` is only for bugs and unavailable infrastructure.
  `Result`/`Option` come from `shared/kernel/result.ts`, the only file allowed to import
  `oxide.ts`. Adapters translate each `Err` to their channel (HTTP Problem Details, Slack
  ephemeral message, consumer ack/nack).
- **Aggregates** expose behavior, not setters: `ticket.transitionTo(...)`,
  `escalation.redirect(...)`. Invariants are checked inside the aggregate, which returns
  `Result<void, SpecificError>` instead of throwing; events are recorded only on success.
- **Cross-aggregate rules** (e.g. "no SOLVED while escalations are open") are enforced
  in the use case by loading the needed read model, or via a domain service.
- **IDs** are generated in the domain (UUIDv7, see below), not by Mongo.
- **Time**: always inject the `Clock` port. Never call `new Date()` or `Date.now()` in
  domain or application code.
- **Commands are plain data** (`readonly`, primitives and branded ids) and always include
  `actor: ActorRef`. There is no command bus: controllers, consumers and Slack handlers call
  `useCase.execute(command)` directly. Do not introduce `@nestjs/cqrs` buses or sagas;
  cross-aggregate reactions are consumers of outbox events (see `outbox-inbox`).
- **Domain context**: behavior methods receive a `DomainContext`
  (`actor`, `now`, `nextId()`, `correlationId`, `causationId`) built by the use case from the
  `Clock` and `IdGenerator` ports, so aggregates stay deterministic and stamp every event.
- **Use case shape**: load (`Option`), authorize (policy), call aggregate behavior, `save`, with
  an early return on every `Err`. Return `Promise<Result<Output, A | B | C>>` where the output is
  a small result (ids, status), never the aggregate or a Mongoose document, and the error is a
  union of the specific `DomainError` subclasses. Read endpoints use query handlers over read
  ports (`TicketThreadReader`), which return DTOs shaped for the client (and a `Result` when
  access can be denied).
- **Application classes are plain TypeScript** (no Nest decorators). `<context>.module.ts`
  builds them with `useFactory` providers (see `nestjs`).
- **Validation** of wire shapes happens in infrastructure with schemas from
  `@tasuke/contracts` (see `zod-4`); the domain validates its own invariants and never
  imports Zod.

## Persistence (MongoDB)

- Mongoose schemas exist only in `infrastructure/persistence`; map to/from domain with
  explicit mappers. Do not leak Mongoose documents beyond the repository.
- `tickets` and `messages` are separate collections; tickets keep denormalized counters
  (`lastMessageAt`, `messageCount`, `firstResponseAt`).
- Optimistic concurrency with a `version` field on every aggregate; a stale write
  returns `Err(ConcurrencyError)` from `save`. Writes are conditional updates on `{ _id, version }`; do not use
  Mongoose's `__v` (`versionKey: false`) or `timestamps` (time comes from the `Clock`).
- Repositories use `lean()` reads and explicit mappers (`toDomain` / `toDocument`);
  `findById` returns `Option<T>` (the mapper is where `null` becomes `None`) and `save` returns
  `Result<void, ConcurrencyError>`. A `save` that records events and the outbox rows run in one
  transaction (see `outbox-inbox`); `UnitOfWork.run` rolls back when the work returns `Err`.
- Ids are UUIDv7 stored as BSON UUID (binary subtype 4), never as strings. The domain and the
  API see canonical text; conversion lives in the mappers (`persistence-and-wiring.md`).
- Human-readable ticket numbers (`IBU-1042`, ADR-0018) come from a `counters` collection
  (`findOneAndUpdate` + `$inc`), per product prefix, requested **before** the ticket transaction.
  Gaps are expected and not a bug: the counter is not rolled back if the transaction aborts.
  Keep a unique index on `tickets.number` and look tickets up by number through a query handler.
  Triage tickets use the reserved `TRI` prefix and keep it after classification.
- Compound indexes start with `productId`, e.g. `{ productId, status, priority, updatedAt }`.
  Tickets in triage have no `productId`, so the triage queue gets its own partial index
  (`{ createdAt: 1 }` where `state = 'PENDING_TRIAGE'`).
- Inbound idempotency: partial unique index on `{ productId, source, externalId }` (ADR-0034: two products' backends choose
  their ids independently, so the product is part of the key).
- Links between tickets (ADR-0035) are two PARTIAL unique indexes on `origin`: one follow-up per ticket (`origin.kind = FOLLOW_UP`) and one split per
  message (`origin.kind = SPLIT`). They are the only race-free check: the loser's save answers `TicketAlreadyExistsError('FOLLOW_UP' | 'SPLIT')` inside a
  transaction that MongoDB aborts, so the use case retries in a NEW transaction and reads the winner (a real-store test makes the loss certain).
- Listings are keyset pages on `(createdAt, _id)` descending, and every list query shape has an index that ENDS in that order
  (`productId`, `ownerTeamId`, `assigneeId`, `productId + statusCategory`, and `contactId + productId` for the customer's own list; a test
  reads the indexes and the plans). The visibility scope is part
  of the Mongo filter, never applied after reading a page. The list reader goes through the driver collection, because Mongoose
  cannot compare a BSON UUID with `$lt`, and returns a fixed projection (no message bodies, no contact address). The cursor is an
  opaque base64url value that carries a position, never authority. A read port with its own filter and projection (`TicketListReader`)
  is preferred to loading aggregates for a listing.

- Lists of agents and of API keys (slice 8a) are keyset pages on `_id` alone, newest first (UUIDv7 is the order of creation, which no write changes): the cursor is the
  opaque id of the last row (`shared/application/page-query.ts`: `pageBounds`, `pageOf`, `encodeIdCursor`/`decodeIdCursor`, 25 by default, 1 to 100), the store is
  asked for `limit + 1` rows, and a read port with its own projection (`AgentReader`, `ApiKeyReader`) never reads the e-mail, the subject at a provider or the hash of a
  secret. The product filter has an index that ends in `_id` (`memberships.productId + _id`, `productId + _id`); plan tests run on data, never on an empty collection
  (where every candidate index costs the same), and assert the documents examined.
- An id that arrives as text in a path is canonicalized by the use case or the load helper (`loadAgent`, `RevokeApiKey`, `GetAgent`): any letter case finds the row, and
  a value that is not an id never reaches a store of BSON UUIDs (it would throw) nor is repeated in the error.
- Configuration reads (slice 8b) follow the same shape: `ProductReader`, `TeamReader` (keyset on `_id`, index `productId + _id`), `TopicReader` (the topics of a product are ONE
  `topic_trees` document, ADR-0042: a page is cut from it with the same id keyset, each row with `parentTopicId` and `depth`) and `CompanyReader`
  (no product: the id index), each with its own projection, in-memory twin and contract test run by both adapters. Workflow versions are paged by the NUMBER of the version
  (`encodeNumberCursor`, `numberPageBounds`, `numberPageOf`; the unique `productId + number` index serves it backwards) and the list carries the size of a version, never its edges.
  A status catalog is one small aggregate per product: its query use case reads it through its repository, no page. Policy first, store second, on every read.
- Controllers that need the identity guards live in `ProductsHttpModule` / `ContactsHttpModule` (identity imports the domain modules for its ports: a controller inside them would be a
  cycle). A use case canonicalizes every id the caller typed (path and body: `canonicalUuid`) before it compares it with a membership or asks a store.

- **Every collection says what it keeps about people** in `privacy/infrastructure/persistence/personal-data-inventory.ts` (ADR-0191 §4): nothing, ids, data of
  agents, or data of customers, with how long and which context erases it. A test fails for one that is missing. A new field with data of a customer, in any
  collection, also goes into the `PersonalDataHolder` of its context: `erase` removes it and `remaining` finds it. Never mask: erase. It also goes in what the person is told (ADR-0191 §3): in
  the source of its context when they may read it, or as an `InternalText` when they may not.

## Events and async work

- Aggregates record domain events; the repository persists them to an `outbox`
  collection **in the same transaction** as the aggregate, from Phase 1 (so MongoDB always runs as
  a replica set: local Compose, CI and production, ADR-0021/0022). A delivered event
  is deleted after 90 days and the audit trail after its own period (ADR-0191 §6): never build on an older event.
- Phase 1 has no broker: an in-process dispatcher claims pending events like the relay does and
  hands them to local idempotent handlers (inbox per consumer and event). The first one is the
  audit projection (`audit_entries`, append-only, ids and facts only). The ticket history (ADR-0067) is
  another: `ticket_activity` in ticketing, one line per ticket and event (unique `tenantId + ticketId + eventId`),
  escalation steps fanned out to the tickets linked at the time, read by `GetTicketActivity` with the escalation
  visibility in the store's filter (keyset on `occurredAt + eventId`, newest first). In Phase 2 the relay
  publishes to RabbitMQ and the same handlers become consumers. This is durable (it reads the
  outbox), unlike `@nestjs/event-emitter`.
- An outbox relay publishes to RabbitMQ (Phase 2). Consumers must be idempotent (deduplicate by
  event id) because delivery is at-least-once. Schema, relay, inbox and retry rules are in
  the `outbox-inbox` skill.
- Event payloads carry ids and facts only, never customer email/phone or message bodies
  (golden rule 7).
- A fact that changes no aggregate (the token exchange let somebody in) is recorded through the `EventRecorder` port (`AggregateWriter.record`): straight to the outbox
  with aggregate version 0, the payload validated against its contract before anything is written, joining the unit of work it is called in. Use it sparingly: an
  event per unauthenticated attempt would grow the outbox and the audit trail, which are kept for months (ADR-0191 §6), so only facts about a verified identity are recorded.
- **Time-based work never uses broker delays.** Create a document in
  `scheduled_tasks` (`{ type, payload, runAt, status }`); the scheduler polls every few
  seconds and claims tasks with an atomic conditional update:

  ```ts
  findOneAndUpdate(
    { _id, status: 'PENDING', runAt: { $lte: now } },
    { $set: { status: 'RUNNING', claimedAt: now } },
  )
  ```

  This covers delayed customer replies, SLA timers, reminders and auto-close.
  Several scheduler replicas can run safely; index `{ status, runAt }`.

## Adding a feature — checklist

1. Identify the bounded context; if none fits, propose one before coding.
2. Write the domain test first (see `tdd-workflow`), then the aggregate behavior.
3. Write the use case test with in-memory adapters (assert `isErr()` and the error class for
   each rejection), then the use case.
4. Add/extend the Mongo adapter and run the repository contract tests against it.
5. Add the inbound adapter (controller, Slack handler, consumer).
6. Emit the domain events the feature implies and check which projections,
   automations or notifications should react.
7. Update `docs/` if behavior visible to users changed; add an ADR if a decision did.

## Worked examples (references)

Examples use the delayed-reply flow (`Message`, `ReplyToCustomer`, delivery states) from
`tasuke-domain`; copy the shape, not the business rules.

- [references/domain-building-blocks.md](references/domain-building-blocks.md): shared kernel
  (`Clock`, `IdGenerator`, `DomainContext`, `DomainEvent`, `DomainError`, aggregate base with
  `version`), value object, aggregate with events and `Result`, policy.
- [references/application-layer.md](references/application-layer.md): command, use case with
  policy, repository and application ports, in-memory repository, query handler, use case test.
- [references/persistence-and-wiring.md](references/persistence-and-wiring.md): Mongoose
  schema, mapper, Mongo repository with the atomic claim, contract test hookup, module wiring.

Related skills: `errors-and-results` (Result/Option, domain errors, Problem Details), `nestjs`
(framework usage inside infrastructure), `outbox-inbox`,
`observability-logging`, `zod-4`, `typescript`, `tdd-workflow`, `integration-adapters`,
`auth-and-identity`.
