# Proposal: Time spent in each status

Decision record: [ADR-0114](../../../docs/adr/0114-tiempo-en-cada-estado.md) (Propuesta). Exploration:
[explore.md](explore.md). Product decisions: Engram `sdd/ticket-time-in-status/decisions` (product owner, 2026-11-16).

## Intent

Nothing measures how long a ticket stays in each status. `Ticket.statusChangedAt`
(`apps/api/src/ticketing/domain/ticket.ts:66`) holds only the entry into the current status and is overwritten on every
change; only the automation time rules read it. Supervisors cannot see where tickets stall (waiting on the customer,
internal review, pending communication), and an agent cannot see the status history of one ticket as durations.

Success: an `analytics` projection records every status interval of every product ticket from its events, a panel
report shows time per `StatusCategory` with drill-down to the product's statuses, and the ticket shows its own time per
status, in wall-clock and business hours, including tickets created before the release (backfill).

## Product decisions (2026-11-16, binding inputs)

| # | Decision |
|---|---|
| 1 | Imported tickets (ADR-0078/0079) are excluded from the measurement. |
| 2 | Two consumers: a panel report and a per-ticket view. |
| 3 | Per-ticket view: any agent with a role in the product (ADR-0063). Report: a per-product minimum role (`AGENT` \| `SUPERVISOR` \| `PRODUCT_ADMIN`), a setting of its own (decision 12); an org admin without a role in the product never sees it. |
| 4 | Wall-clock and business hours. Store instants only; business hours are computed at read time with the product's CURRENT calendar (ADR-0058), so a calendar change recomputes history. |
| 5 | Moved tickets (ADR-0095): time does not carry. The origin's open interval closes at its `MOVED` discard; the destination starts at zero; the destination's view links to the origin's history. |
| 6 | Report grouped by `StatusCategory` with drill-down to statuses; per-ticket view by status. |
| 7 | Imported tickets are excluded forever, including status changes made in Tasuke Desk after the import. |
| 8 | Triage time is a system interval shown in the ticket view and excluded from product totals. |
| 9 | A moved ticket's view carries the origin's intervals (status, category, entered/exited, duration) plus the origin's number and product, for anyone who reads the destination, even without a role in the origin's product. No messages, subject or contact data; opening the origin ticket itself still follows ADR-0063. |
| 10 | The report's default minimum role is `PRODUCT_ADMIN`, as ADR-0089. |
| 11 | `CLOSED` does not count: time in a `CLOSED`-category status is excluded from all totals. A ticket's measured time ends when it enters `CLOSED` or is discarded; a reopen starts measuring again from the reopen (a restore does the same after a discard). |
| 12 | The report has its OWN per-product minimum-role setting (`AGENT` \| `SUPERVISOR` \| `PRODUCT_ADMIN`, default `PRODUCT_ADMIN`), independent of the CSAT `reportMinimumRole` (unlike ADR-0110's internal-request metrics, which reuse it). An org admin without a role in the product never sees it. |
| 13 | Business hours always: every product has a calendar (`ProductSla.calendar` is required; default Mon-Fri 09:00-18:00). Business hours are always computed with the product's current calendar, even when the product's SLA is off. |
| 14 | A ticket moved more than once (A -> B -> C) shows only its direct origin's intervals (B); A's are seen from B's view. |

## Scope

### In Scope
- `analytics` projection of status intervals per ticket, fed by the seven status-bearing ticketing events, idempotent
  and order-tolerant by `aggregateVersion`.
- Forward, idempotent backfill migration over the outbox, one run per organization.
- Query `GET /v1/tickets/:ticketId/time-in-status` (per-ticket view) and
  `GET /v1/products/:productId/time-in-status-metrics` (report with period, by category and by status).
- Per-product setting of its own for the report's minimum role (default `PRODUCT_ADMIN`, independent of the CSAT
  `reportMinimumRole`), enforced in the use-case policy.
- Business-hours computation at read time with the product's current calendar.
- Panel: a report page and a section in the ticket view (i18n keys only), SDK regeneration, OpenAPI (additive).
- Contracts (zod) for the two responses and the setting. No change to any event contract.

### Out of Scope
- Imported tickets, including their pre-import history (`statusChangedAt` is not used as a source).
- SLA time (ADR-0058 pauses depend on reply marks as well as categories): a different measure, not touched.
- Time carried across a move, follow-up chain or split.
- Percentiles, per-agent or per-team breakdowns, exports, automation conditions on accumulated status time.
- Time-in-status for escalations or internal-request dependencies (they have their own metrics, ADR-0019/0110).
- A generic projection replay tool (ADR-0089 notes none exists).

## Capabilities

### New Capabilities
- `ticket-status-intervals`: the projection (events consumed, interval rules, discard/restore/move/triage handling,
  exclusion of imported tickets, idempotency and ordering) and its backfill migration.
- `time-in-status-report`: the per-product report, its period clipping, category and status aggregation, wall-clock
  and business-hours units, and the minimum-role setting and policy.
- `ticket-time-in-status-view`: the per-ticket view, its access rule and the link to a moved ticket's origin.

### Modified Capabilities
- None (`openspec/specs/` holds no specs yet).

## Approach

Option A of the exploration: **interval segments per ticket** in `analytics`, copying the shape of
`ticket-dependency-facts.handler.ts` / `mongo-ticket-dependency-fact.store.ts` (ADR-0110).

| Topic | Choice and rationale |
|---|---|
| Storage | Per ticket, the status-entry marks keyed by `aggregateVersion` (each kept once), and the intervals derived from them: an interval runs from one mark to the next; the last one is open. Instants only (`enteredAt`, `exitedAt`), plus `productId`, `statusId` and `statusCategory` taken at entry. `TenantScopedCollection` (ADR-0030). |
| Events | `ticket-opened`, `ticket-triaged`, `ticket-status-changed`, `ticket-reopened`, `ticket-discarded`, `ticket-restored`; `ticket-imported` marks the ticket as excluded and no intervals are kept for it. |
| Ordering | By `aggregateVersion`, never by `occurredAt` or arrival. Redelivery is a no-op (mark already present); an older event arriving late inserts its mark and the intervals of that ticket are recomputed, so any order converges. |
| Category for opened / triaged / restored | **Handler lookup** through a read port to `products` (`StatusCategoryDirectory` or the existing `StatusDirectory` shape), not event `schemaVersion` 2. A status's category is immutable (names change, categories do not, ADR-0020/0027) and statuses are archived, never deleted, so the lookup is exact at any time. The backfill needs the lookup for old events anyway; a v2 event would add an upcaster and a second code path for no gain. `ticket-status-changed` and `ticket-reopened` already carry the category and use it. |
| `CLOSED` | Entering a `CLOSED`-category status ends the ticket's measured time; the `CLOSED` interval is shown in the per-ticket view without a duration and excluded from every total. A reopen starts measuring again from the reopen (decision 11). |
| `DISCARDED` | The discard closes the open interval and opens a system interval with no category. It is shown in the per-ticket view and excluded from every status and category total. A restore opens a new interval in the restored status. A `MOVED` discard is final (not restorable). |
| `PENDING_TRIAGE` | A system interval with no product status, shown in the per-ticket view, excluded from product totals (decision 8). |
| Move | Origin: the `MOVED` discard closes its interval (rule above). Destination: a new ticket whose intervals start at its own `ticket-opened`; its view carries the origin's id (`origin.kind = MOVE`) and the origin's intervals, restricted to the decision 9 fields. |
| Units | Wall-clock from the stored instants. Business hours at read time with the product's current calendar (ADR-0058), reusing the SLA calendar arithmetic. Every product has a calendar, so business hours are always answered for product intervals, also when the product's SLA is off (decision 13); only triage intervals (no product) have `null` business hours. |
| Report | Intervals clipped to the period; open intervals clipped to now (from the `Clock`). Per category: total time, tickets that spent time there, average per ticket; drill-down per status id. Status names resolved by the panel from the catalog (ids only in the API, as ADR-0089 §2). |
| Access | Policies in the use cases (golden rule 9): the view uses the ADR-0063 read rule of the ticket; the report uses its own per-product minimum-role setting (decision 12); no role in the product means no report. |
| Backfill | Forward migration (precedent `shared/infrastructure/migrations/scripts/2026-10-25-001-ticket-status-changed-at.ts`) reading the outbox per organization in `(aggregateId, aggregateVersion)` order, upserting the same marks as the live handler, so live events and the backfill converge on the same rows. |

## Affected Areas

| Area | Impact | Description |
|---|---|---|
| `apps/api/src/analytics/infrastructure/messaging/` | New | Status-interval handler (fixed inbox consumer name, zod parsing, `PermanentHandlerError`). |
| `apps/api/src/analytics/infrastructure/persistence/` | New | Mongo store, schema, indexes (`productId` first for the report). |
| `apps/api/src/analytics/application/` | New | Two query use cases, access policies, read ports, category port, calendar port. |
| `apps/api/src/analytics/infrastructure/http/` | New | Two controllers. |
| `apps/api/src/analytics/analytics.module.ts`, `analytics.tokens.ts` | Modified | Handler registration, `TENANT_MODELS`, tokens. |
| `apps/api/src/products/` | Modified | Port adapters (status category, calendar) and the report minimum-role setting (location fixed in design). |
| `apps/api/src/shared/infrastructure/migrations/scripts/` | New | Backfill migration. |
| `packages/contracts/` | New | Response and setting schemas. |
| `apps/api/openapi.json`, `packages/sdk/` | Modified | Regenerated (additive). |
| `apps/admin/` | New | Report page, ticket section, setting control, `es.json`/`en.json` keys. |
| `docs/adr/0114-tiempo-en-cada-estado.md` | New | Decision record. `docs/03`, `04`, `08` updated on acceptance/implementation. |

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Outbox retention (ADR-0021, pending Phase 4) purges old events: the backfill and any rebuild lose their source. | Med (later) | Stated as a dependency in ADR-0114; the retention ADR must keep the projection as the durable record or keep the status events. |
| Out-of-order or duplicate delivery corrupts intervals. | Med | Marks keyed by `aggregateVersion`; recompute per ticket; tests for redelivery, reordering and concurrent duplicates. |
| Backfill load on large outboxes. | Med | Batched by aggregate, resumable, idempotent; runs per organization. |
| Business-hours computation over many intervals is slow on read. | Med | Period clipping in the query; computation per interval in memory with bounded result sets; measure in design. |
| Report reveals product-wide data to a role the product did not intend. | Low | Default `PRODUCT_ADMIN`; enforced in the use case. |
| Re-import path may rewrite `statusChangedAt` without an event (exploration, unconfirmed). | Low | Irrelevant: imported tickets are excluded and `statusChangedAt` is not a source. |

## Rollback Plan

The feature is additive. Remove the handler registration from `analytics.module.ts` and hide the panel entries; the
projection collection and the setting can stay or be dropped without affecting any other read model, since nothing else
reads them. No event contract changes, so ticketing and other consumers are unaffected. The backfill writes only the new
collection; re-running it after a fix is safe (idempotent).

## Dependencies

- ADR-0114 accepted by the product owner (the ADR is `Propuesta`; no implementation before acceptance).
- Outbox retained for status events until the backfill has run in every organization (ADR-0021).
- ADR-0058 calendar arithmetic reusable from `analytics` through a port.

## Success Criteria

- [ ] Every non-imported product ticket has intervals whose sum equals its lifetime minus `DISCARDED`, `CLOSED` and
      triage time.
- [ ] Redelivered and reordered events produce the same intervals (tests).
- [ ] The backfill run twice produces the same rows as the live handler for the same events.
- [ ] The report answers per category and per status for a period, in wall-clock and business hours, and refuses roles
      below the product's minimum role and agents without a role in the product.
- [ ] The ticket view answers time per status for any agent who reads the ticket; a moved ticket shows the origin's
      intervals with only the decision 9 fields, also to agents without a role in the origin's product.
- [ ] A calendar change changes the business-hours figures of past periods.
- [ ] Business hours are answered for a product whose SLA is off.
- [ ] OpenAPI change is additive (`oasdiff` without breaking changes).

## Open Questions (for the product owner)

None: the questions of the first draft and of the design were resolved on 2026-11-16 (decisions 7 to 13).
