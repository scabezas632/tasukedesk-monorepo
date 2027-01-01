---
name: outbox-inbox
description: Transactional outbox, relay, and idempotent inbox consumers for Tasuke Desk on MongoDB transactions and RabbitMQ (quorum queues, publisher confirms, manual acks, DLQ per consumer, at-least-once delivery), including event envelope, claim leases, retries without broker delays, trace-context propagation and tests. Use this skill whenever you persist domain events, write or change the outbox relay, publish to or consume from RabbitMQ, make a consumer idempotent, add a projection fed by events, handle a dead-letter queue, or touch the outbox/inbox collections.
---

# Outbox, relay and inbox

Decision record: ADR-0007. Architecture rules (aggregates record events; the repository
persists them in `outbox` **in the same transaction** as the aggregate; the relay publishes;
consumers dedupe by event id) are in `tasuke-architecture`; broker conventions in
`integration-adapters`. This skill is the detailed recipe. Code:
[references/outbox-relay.md](references/outbox-relay.md) (write side and relay) and
[references/inbox-consumer.md](references/inbox-consumer.md) (consumer, topology, retries).

Versions: `amqplib` 2.x (promise API, `createConfirmChannel`; 2.x added connection-recovery
options), `mongodb` driver 7.x through Mongoose 9, RabbitMQ with quorum queues. MongoDB
transactions need a **replica set** from Phase 1 (ADR-0021): single-node replica set in Docker
Compose for local work and `MongoMemoryReplSet` with `storageEngine: 'wiredTiger'` in tests
(ADR-0022).

Phase 1 has no broker. An in-process dispatcher claims pending events with the same atomic update
as the relay and calls local handlers (the audit projection first), each guarded by the inbox.
Phase 2 swaps the dispatcher for the relay and the handlers for RabbitMQ consumers.

## Guarantees and non-goals

| We guarantee | We do not |
|---|---|
| No event is lost if the aggregate commit succeeded | Exactly-once delivery |
| No event exists if the aggregate commit failed | Global ordering. Per-aggregate order is best effort; use `aggregateVersion` to tolerate reordering |
| Delivery at least once; consumers make effects idempotent | Business delays. **Time-based work goes to `scheduled_tasks`, never to broker delays, TTL tricks or the delayed-message plugin** (ADR-0006) |

## Rules

```
ALWAYS write the outbox documents in the SAME Mongo transaction as the aggregate
ALWAYS publish to the broker only from the relay, never from a use case or inside a transaction
ALWAYS use publisher confirms, persistent messages and manual acks
ALWAYS dedupe in the consumer with an inbox keyed by (consumer, eventId)
ALWAYS claim relay work with an atomic conditional update plus a lease
ALWAYS keep event payloads free of customer PII and message bodies (golden rule 7)
ALWAYS give events ids from the domain id generator (UUIDv7) and time from the Clock

NEVER publish before commit or "optimistically" from the use case path
NEVER use $inc / $push in a consumer without the inbox
NEVER requeue forever: quorum queues have a delivery limit and a dead-letter exchange
NEVER delete failed outbox events or DLQ messages without a recorded decision
NEVER use broker delays for retries, SLA timers, undo windows or reminders
```

## Data model

### `outbox` (one document per domain event)

```ts
interface OutboxDocument {
  _id: string;               // event id (UUIDv7), also the AMQP messageId
  type: string;              // routing key: '<context>.<event-in-kebab>', e.g. 'ticketing.reply-delivered'
  exchange: string;          // 'tasuke.<context>.events'
  aggregateType: string;     // 'Ticket'
  aggregateId: string;
  aggregateVersion: number;  // aggregate version after the change; ordering hint, never a gap detector
  productId: string | null;  // indexes start with productId elsewhere; useful for routing and metrics
  payload: Record<string, unknown>; // ids and facts only, validated by a contracts schema
  schemaVersion: number;
  correlationId: string;     // same for the whole causal chain
  causationId: string;       // command or event id that caused this event
  actor: { type: string; id: string | null };
  traceContext: Record<string, string>; // W3C carrier, see observability-logging
  occurredAt: Date;          // from the Clock, set by the aggregate/use case
  status: 'pending' | 'claimed' | 'published' | 'failed';
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: Date;       // retry backoff for PUBLISH failures only; initially occurredAt
  claimedBy: string | null;
  leaseExpiresAt: Date | null;
  publishedAt: Date | null;
  lastError: { name: string; code?: string | number } | null; // sanitized: no messages
}
```

Indexes: `{ status: 1, nextAttemptAt: 1 }` (relay), `{ status: 1, leaseExpiresAt: 1 }`
(lease reclaim), `{ aggregateType: 1, aggregateId: 1, aggregateVersion: 1 }` (replay and
debugging), partial index on `status: 'failed'` (alerting).

**No TTL on `outbox`** (ADR-0191 §6): `privacy.apply-retention` deletes, every day, what was delivered
more than 90 days ago, once the organization saved its periods. Never a pending or failed row, nor one
with a `dedupeKey` (ADR-0075): the row is what avoids saying it twice. So a projection that has to
outlive those 90 days keeps its own data, and a backfill from the outbox only reaches that far.

Not copied from the generic pattern: `tenantId` (Tasuke is multi-product, not multi-tenant) and
`scheduledAt` for deferred publication (it would be a broker-side delay by another name).
`nextAttemptAt` only spaces out publish retries.

### `inbox` (one document per consumer per event)

```ts
interface InboxDocument {
  _id: string;          // `${consumer}:${eventId}`; the unique key
  consumer: string;     // queue/consumer name: several consumers receive the same event
  eventId: string;
  eventType: string;
  processedAt: Date;
}
```

TTL on `processedAt` longer than the longest realistic redelivery/replay horizon (for example
30 days). Keying by `eventId` alone is wrong as soon as two consumers read the same event.

## Write side (use case and repository)

1. The use case loads the aggregate, calls behavior, then `repository.save(aggregate)`.
2. `save` opens one transaction (`readConcern: snapshot`, `writeConcern: majority`),
   updates the aggregate with the optimistic-concurrency filter `{ _id, version: expected }`
   (zero matches means `Err(ConcurrencyError)`: return before writing the outbox rows), and inserts
   `aggregate.pullEvents()` mapped to outbox documents. Both commit or neither does. `save` returns
   `Result<void, ConcurrencyError>` and the `UnitOfWork` rolls back when the work returns `Err`
   (`errors-and-results`).
3. Nothing is published here. For an aggregate plus another write that must be atomic, use a
   `UnitOfWork` port implemented with `connection.transaction()` and Mongoose's
   `transactionAsyncLocalStorage`; prefer eventual consistency through events first.
4. Event payload schemas live in `@tasuke/contracts` (see `zod-4`); the mapper validates before
   insert so a malformed event can never reach the broker.

## Relay

- A provider started in `onApplicationBootstrap`, stopped in `beforeApplicationShutdown`
  (see `nestjs`). Replicas are safe: each event is claimed with an atomic
  `findOneAndUpdate({ status: 'pending', nextAttemptAt <= now } or { status: 'claimed', leaseExpiresAt <= now }, ...)`.
  The same pattern as `scheduled_tasks`.
- Poll every 200-500 ms while work exists, back off to 1-2 s when idle. Polling is the decision;
  Change Streams would need an ADR (resume token persistence plus a polling fallback).
- Publish with a confirm channel: persistent, `messageId = _id`, `mandatory: true` (and a
  `return` listener, otherwise a topic exchange with no matching queue drops the message while
  the confirm still succeeds), headers `correlation-id`, `x-causation-id`, `x-schema-version`,
  `x-aggregate-id`, `x-aggregate-version`, `traceparent`. Mark `published` only after the confirm.
- Failure: increment `attempts`; below `maxAttempts` return to `pending` with
  `nextAttemptAt = now + min(cap, base * 2^attempts) + jitter` (computed from the injected
  `Clock`); at the limit set `failed`, log `error` and raise the alert. A crash between confirm
  and marking republishes the event: that is expected and absorbed by the inbox. Every claim counts
  as an attempt, so a lease reclaim is allowed only while `attempts < maxAttempts` (checked in the
  claim query itself); a row that crashed its worker on the last attempt becomes `failed`, never
  loops. Failures that a retry cannot fix go to `failed` at once: a row that cannot become a valid
  envelope (unknown type, payload outside its contract) and a handler that throws
  `PermanentHandlerError`.
- Expose lag metrics (oldest pending age, pending count, failed count) and a readiness check
  (see `observability-logging`, `nestjs`). Alert: lag > 30 s, failed > 0, publish rate 0 for 1 min
  while pending > 0.

## Consumer rules

- One queue per consumer (`tasuke.<consumer>.<context>.<event>`), **quorum** (`x-queue-type: quorum`
  is declared in code because it cannot be set by policy), bound to the topic exchange, with a
  dead-letter exchange and a DLQ per consumer, manual acks, a per-consumer `prefetch`
  (global QoS is not supported on quorum queues). Prefer broker **policies** for
  `delivery-limit`, dead-letter exchange and strategy (`at-least-once` dead-lettering requires
  `overflow: reject-publish`) so operations can tune them.
- Handler order: parse the envelope with the contract schema, then inbox + effect inside one
  Mongo transaction, then `ack`. Duplicate-key on the inbox insert is a normal outcome: `ack`.
- **Outcome classification** drives the broker action:

  | Outcome | Action |
  |---|---|
  | Success or duplicate | `ack` |
  | Permanent (unparseable message, unknown `schemaVersion`, domain rule says "never") | `nack(requeue=false)` to the DLQ, log `error` with ids |
  | Use case returned a business `Err` (rejection that a retry cannot fix; it wrote nothing) | `ack`, log `warn` with the error `code` and ids. A `ConcurrencyError` is the exception: throw it so the message is requeued |
  | Transient infrastructure error, short | `nack(requeue=true)`; the quorum `delivery-limit` bounds the loop, then it dead-letters |
  | Provider asks to wait (Slack 429 with Retry-After, email provider throttle) | Create a `scheduled_tasks` retry with `runAt`, then `ack` |

  Retries never sleep in the consumer for seconds and never use broker delays.
- **External side effects** (Slack post, email send, Linear call) cannot join the Mongo
  transaction. Use a deterministic idempotency key derived from the event id (for example the
  outbound email `Message-ID`), record the provider id on the aggregate or in the inbox row
  after success, and on redelivery check it before calling again. Where a provider has no
  idempotency key, accept a rare duplicate and document it in the adapter.
- All side effects of a customer reply run in consumers of `ReplyDelivered`
  (golden rule 4): status change as a conditional update on the current state/version,
  `firstResponseAt` with `$min`/"only if null", notifications through the idempotency key above.

### Idempotency of Mongo updates

| Operator | Idempotent? | Inbox needed? |
|---|---|---|
| `$set` of a value derived from the event | Yes | No |
| `$setOnInsert`, upsert by event-derived key | Yes | No |
| `$min` / `$max` | Yes | No |
| `$inc` (counters such as `messageCount`) | No | Yes |
| `$push` / unconditional `$pull` | No | Yes |
| `$addToSet` | Primitives yes, objects verify | Verify |

Projections for analytics apply events with the inbox and tolerate reordering by comparing
`aggregateVersion` (ignore an event older than the projected version).

## Schema evolution

Add optional fields freely (consumers ignore unknown keys). A type change or removal needs a
new `schemaVersion` handled by an upcaster in the consumer, kept while events of the old version
remain in the outbox (retained, ADR-0021). Routing keys never change; add a new event type instead.

## Testing (see `tdd-workflow`)

1. Contract test on the Mongo repository: commit stores aggregate and outbox; a stale
   `version` or a failing event insert stores **neither**.
2. Relay with an in-memory broker fake: publishes pending events once, marks them published
   only after confirm, returns to `pending` with backoff on nack (FakeClock), moves to `failed`
   at the limit, reclaims an expired lease, and two relay instances never double-claim.
3. Crash simulation: publish succeeds, marking fails, relay restarts: the event is delivered
   twice and the consumer produces one effect.
4. Consumer: duplicate delivery, concurrent duplicates (exactly one effect), poison message to
   the DLQ, transient failure keeps the message unacked, Retry-After creates a scheduled task.
5. Phase 2: integration against real RabbitMQ (Testcontainers, the only Testcontainers use, ADR-0022) for topology only: quorum queue,
   DLQ binding and `mandatory` returns.

## Checklist for a new event

1. Record it in the aggregate; add the contract schema and the routing key.
2. Payload: ids and facts, no PII; add `schemaVersion`.
3. Repository mapping test (commit and rollback).
4. Each consumer: queue, DLQ, inbox key, idempotency, outcome classification.
5. Update `docs/06-integraciones.md` if an integration subscribes.
