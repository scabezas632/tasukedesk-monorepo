# Exploration: ticket-time-in-status

Mirror of Engram `sdd/ticket-time-in-status/explore`.

## Problem

Nothing measures how long a ticket spends in each status. `Ticket.statusChangedAt`
(`apps/api/src/ticketing/domain/ticket.ts:66`) only holds the entry into the current status and is
overwritten on every change; only the automation time rules read it.

## Event payloads (`packages/contracts/src/ticketing-events.ts`)

| Event | Status fields | Category |
|---|---|---|
| `ticket-status-changed` (:104) | `fromStatusId`, `toStatusId` | `from`, `to` |
| `ticket-reopened` (:179) | same as status-changed | yes |
| `ticket-imported` (:144) | `statusId` | `statusCategory` |
| `ticket-opened` (:65) | `statusId` (null while in triage) | no |
| `ticket-triaged` (:166) | `statusId` | no |
| `ticket-restored` (:129) | `statusId` | no |
| `ticket-discarded` (:121) | `previousStatusId` | no (`DISCARDED` is a system state) |

- Envelope (`shared/application/event-envelope.ts`): `occurredAt` and `aggregateVersion` always; `ticketSequence`
  only for thread events (absent on restored and imported). Order segments by `aggregateVersion`.
- Outbox has no TTL or purge (`outbox.schema.ts:107`; ADR-0021 leaves retention for Phase 4): it is a viable
  backfill source today. There is no replay tool (ADR-0089), so the backfill is a forward migration; precedent
  `shared/infrastructure/migrations/scripts/2026-10-25-001-ticket-status-changed-at.ts`.

## Pattern to copy

`analytics/infrastructure/messaging/ticket-dependency-facts.handler.ts` and
`persistence/mongo-ticket-dependency-fact.store.ts`: fixed inbox consumer name, zod parsing with
`PermanentHandlerError`, `TenantScopedCollection`, upsert per aggregate, transitions kept once per
`aggregateVersion` and sorted by it. Wired in `analytics/analytics.module.ts` (`AnalyticsHandlerRegistration`,
`TENANT_MODELS`, `analytics.tokens.ts`). Tests: Mongo store spec, shared contract, in-memory fake.

## Edge cases

- Move (ADR-0095): the origin is discarded with reason `MOVED` (`ticket.ts:1172`); the destination is a new ticket.
  The origin segment closes at the discard; totals do not follow across the move.
- Discard and restore: `DISCARDED` has no category (sentinel segment or excluded); restore re-enters `statusId`.
- Reopen: an ordinary status-entering event.
- Imported tickets: the event's `occurredAt` is the import time; the source history only survives in
  `statusChangedAt`. The re-import path (`ticket.ts:755-768`) may rewrite it without an event (unconfirmed).
- Category per segment, taken at entry, is stable under later renames and archives.
- SLA (ADR-0058) pauses depend on category and on the reply mark: SLA time is a different measure from status time.
  Store wall-clock instants; business hours, if wanted, are computed at read time with the product calendar.

## Options

| Option | Pros | Cons |
|---|---|---|
| A. Interval segments per ticket (`ticket_status_interval_facts`) | Any aggregation by status, category or period; ADR-0110 pattern; idempotent by version | Open segments clipped at read time; category lookup for 3 events |
| B. Cumulative totals per status | Cheap reads | No periods; hard to converge on redelivery |
| C. Computed from the outbox on read | No new storage | Scans the outbox; depends on pending retention |

**Recommendation:** A, with a forward idempotent backfill migration over the outbox.

## Decision gaps (product)

1. Consumer: API endpoint, panel report, per-ticket view; which roles see it.
2. Unit: wall clock only, or business hours too.
3. Imported tickets: excluded or one segment from `statusChangedAt`.
4. Moved tickets: does time carry to the destination.
5. Aggregation: per status, per category, or both.
6. Category on opened/triaged/restored: `schemaVersion` 2 or lookup in the handler.

## Related

ADR-0021, 0030, 0058, 0067, 0078, 0085, 0089, 0095, 0110; `docs/08-roadmap.md:204`; `docs/11-oportunidades-y-paridad.md:71`.
