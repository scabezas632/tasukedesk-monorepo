# Design: Time spent in each status

Inputs: [proposal.md](proposal.md) (decisions 1-13 binding), [explore.md](explore.md),
[ADR-0114](../../../docs/adr/0114-tiempo-en-cada-estado.md) (`Propuesta`: no implementation before the product owner accepts it).
Mirror: Engram `sdd/ticket-time-in-status/design`.

## Technical Approach

A new `analytics` projection, `ticket_status_facts`, keeps one document per ticket with its **status-entry marks** (one per
`aggregateVersion`). Intervals are never stored: a pure function derives them from the marks at read time, exactly as
`ticket_dependency_facts` derives open intervals from transitions (`analytics/application/internal-request-metrics.ts:25`
`openIntervalsOf`). Only two derived instants are stored, for the period index of the report.

- Write side: `TicketStatusFactsHandler` (fixed inbox consumer) parses seven ticketing events with their zod contracts and
  upserts one mark per version; a category lookup port to `products` fills the category for opened/triaged/restored.
- Backfill: an `organization` migration replays the outbox per ticket into the same marks.
- Read side: two query use cases in `analytics` (`GetTicketTimeInStatus`, `GetTimeInStatusMetrics`), two controllers, one
  new per-product setting in `products` (`timeInStatusReport.minimumRole`), business hours computed with the kernel
  `BusinessCalendar.businessMinutesBetween` (`shared/kernel/business-calendar.ts:150`) through a calendar port.
- Panel: a report page, a section of the ticket detail, a setting control; `@tasuke/sdk` only.

## Code evidence (what is copied)

| Concern | Evidence |
|---|---|
| Handler shape: fixed `consumer`, `eventTypes`, `safeParse`, `PermanentHandlerError` | `analytics/infrastructure/messaging/ticket-dependency-facts.handler.ts:21-34` |
| Store: upsert `$setOnInsert`, then `$push ... $sort` filtered by `'transitions.version': { $ne }`, then derived instants | `analytics/infrastructure/persistence/mongo-ticket-dependency-fact.store.ts:36-63` |
| Schema: Binary ids, `tenantId` UUID, `versionKey: false`, index starting with `tenantId` | `analytics/infrastructure/persistence/ticket-dependency-fact.schema.ts:37-53` |
| Wiring: `TENANT_MODELS` model, `TenantScopedCollection`, `AnalyticsHandlerRegistration` | `analytics/analytics.module.ts:38-50`, `:77-86` |
| Report access: `member` before reading the product, `check` against the minimum after | `analytics/application/satisfaction-report.policy.ts:15-27`, `get-internal-request-metrics.ts:50-58` |
| Minimum role read from the Product aggregate | `analytics/infrastructure/products/repository-product-report-access.reader.ts:9-11`, `shared/kernel/satisfaction-survey-settings.ts:49-65` |
| Period query (max 366 days) | `packages/contracts/src/internal-requests.ts:141` reuses `satisfactionSurveyMetricsQuerySchema` (`satisfaction-survey-metrics.ts:17-20`) |
| Category of any status, archived included | `products/domain/status-catalog.ts:138`, `products/infrastructure/ticketing-directories.ts:110-120` (`ProductsStatusDirectory`, token `TICKET_STATUS_DIRECTORY`, exported `products.module.ts:336`) |
| Calendar | `products/application/ports/product-sla.reader.ts:24-49` (`ProductSlaReader.slaOf`, `calendar` always present; token `PRODUCT_SLA_READER`, exported `products.module.ts:336`) |
| Ticket read rule (ADR-0063) | `ticketing/application/ticket-access.policy.ts:72-82` (`readerOf`, `canRead`) |
| Event payloads | `packages/contracts/src/ticketing-events.ts:65-87` (opened, `originKind` `MOVE` + `originTicketId`), `:104`, `:121` (`reason` incl. `MOVED`), `:129`, `:144`, `:166`, `:179` |
| Backfill precedent (outbox by ticket page) | `shared/infrastructure/migrations/scripts/2026-10-25-001-ticket-status-changed-at.ts:38-60`; projection backfill `2026-10-28-002-csat-survey-facts-backfill.ts:55-100`; registry `migrations/registry.ts:26` |
| Outbox index the backfill uses | `shared/infrastructure/persistence/outbox.schema.ts:102` `{ aggregateType, aggregateId, aggregateVersion }` |
| Settings event precedent | `packages/contracts/src/products-events.ts:32` `products.satisfaction-survey-configured { productId }` |

## Architecture Decisions

### Decision: one document per ticket holding marks, intervals derived on read

**Choice**: `ticket_status_facts`, `_id` = ticket id, `marks[]` (one per `aggregateVersion`, sorted), plus derived
`measuredFrom` / `measuredUntil` for the period index.
**Alternatives considered**: one document per interval (needs a rewrite of neighbour rows when a late event inserts a
mark in the middle; no atomic per-ticket convergence); cumulative totals (no periods; rejected in ADR-0114).
**Rationale**: a single-document `$push` filtered by `'marks.version': { $ne: v }` is atomic, so redelivery and
concurrent duplicates are no-ops and any order converges. It is the ADR-0110 shape the team already reviews and tests.

### Decision: derived instants computed by a pipeline update, not read-then-write

**Choice**: after the `$push`, a single `updateOne({ _id }, [ { $set: { measuredFrom, measuredUntil, productId } } ])`
whose expressions read `$marks` inside the server.
**Alternatives considered**: the dependency store's `findOneAndUpdate` then `$set` from the returned document
(`mongo-ticket-dependency-fact.store.ts:55-62`).
**Rationale**: two concurrent handlers for different versions of the same ticket could each compute from a stale
`marks` array and the last `$set` would win with a wrong value. The pipeline form derives from the committed array, so
it is idempotent and race-free. The migration uses a frozen copy of the same pipeline.

### Decision: category lookup in the handler through `TICKET_STATUS_DIRECTORY`

**Choice**: analytics port `StatusCategoryLookup.categoryOf(productId, statusId): Promise<Option<StatusCategory>>`,
bound to the existing `ProductsStatusDirectory` (already exported). An unknown status stores the mark with
`statusCategory: null` and logs `warn` with ids; such intervals appear in the ticket view and never in a total.
**Alternatives considered**: event `schemaVersion` 2 (rejected by the proposal); `PermanentHandlerError` on an unknown
status (would fail the outbox row for a read-model inconsistency).
**Rationale**: categories are immutable and statuses are never deleted (ADR-0027), so the lookup is exact at any time; a
projection must never poison event delivery.

### Decision: `CLOSED` and a discard end the measured time of a ticket (decision 11)

**Choice**: `measuredUntil` = `at` of the last mark when that mark is a `CLOSED`-category status or a `DISCARDED` mark
(a later reopen or restore removes it, because the last mark changes, and measuring starts again from that mark).
Terminal intervals (`CLOSED`, `MOVED` discard, a discard never restored) are shown in the ticket view with
`exitedAt: null` and `seconds: null`. A `CLOSED` interval ended by a later reopen shows its `exitedAt` and still
`seconds: null`. No `CLOSED` interval is ever summed.
**Alternatives considered**: open `CLOSED` intervals that grow until now (rejected by the product owner).
**Rationale**: product decision 11. It also keeps the period bound of the report index: a `CLOSED` duration would grow
forever and make every closed ticket match every later period. Today the domain never reopens a `CLOSED` ticket (it is
immutable and a later message opens a follow-up, ADR-0035; only a `SOLVED` ticket reopens), so the reopen-after-close
rule is defensive: it costs nothing because it falls out of the last-mark rule.

### Decision: a separate per-product setting, stored on the `Product` aggregate

**Choice**: `Product.timeInStatusReport: { minimumRole: ProductRole }` (absent in storage reads as `PRODUCT_ADMIN`,
the same lazy-default pattern as `product.ts:322-325`), use case `ConfigureTimeInStatusReport` (`PRODUCT_ADMIN`,
`ProductConfigurationPolicy`), event `products.time-in-status-report-configured { productId }`.
**Alternatives considered**: reuse the CSAT `satisfactionSurvey.reportMinimumRole`, as ADR-0110 did for the internal
request metrics (`get-internal-request-metrics.ts:36-40`) (rejected by the product owner, decision 12); an
analytics-owned settings collection.
**Rationale**: product decision 12 asks for a setting of its own, independent of the CSAT value; product configuration
lives in `products` and analytics only owns read models (`analytics.module.ts:52-56`). No data migration: the default
applies when the field is absent.

### Decision: the ticket view authorizes through a ticketing-backed port

**Choice**: analytics port `TicketTimeInStatusAccess` with
`readable(actor, ticketId): Promise<Option<{ ticketId; productId: string | null }>>` and
`summaryOf(ticketId): Promise<Option<{ number; productId }>>` (no access check, decision 9). Adapter
`analytics/infrastructure/ticketing/repository-ticket-time-in-status.access.ts` over `TICKET_REPOSITORY`
(`TicketStoreModule`) and `TicketAccessPolicy.canRead`, mirroring `RepositoryProductReportAccessReader`.
Not readable = `TicketNotFoundError` (404), as `GetTicket`.
**Alternatives considered**: placing the use case in `ticketing`; copying the role rule into analytics.
**Rationale**: parity with ADR-0063 by construction (one policy), and the origin's number is not in any event, so a
ticketing read is needed anyway. `TicketStoreModule` is the cycle-free module other contexts already import.

### Decision: the ticket view carries status names; the report carries ids

**Choice**: each interval of the view has `statusId` and the current `statusName` (archived included); the report
answers ids only and the panel resolves names from the catalog (ADR-0114 §6, ADR-0089 §2).
**Rationale**: decision 9 lets an agent without a role in the origin product see the origin's status per interval; that
agent cannot read the origin's catalog, so the server resolves the names. Status names are admin text, never PII, and
never enter the projection or events (golden rule 7 kept). Port: `StatusNamesLookup.namesOf(productId)`.

### Decision: business hours with the current calendar, bounded reads

**Choice**: port `ProductCalendarReader.calendarOf(productId): Promise<Option<BusinessCalendar>>` over
`PRODUCT_SLA_READER` (`slaOf(p).map(s => s.calendar)`). Ignore `calendarHistory` (decision 4, unlike the SLA clocks of
ADR-0059 §3). Every product has a calendar (`ProductSla.calendar` is required, default Mon-Fri 09:00-18:00), and the
reader returns it whatever `ProductSla.enabled` says: business hours are computed even when the product's SLA is off
(decision 13). `None` happens only for a product that cannot be read, which the use cases already answer as 404; no
business figure of a product interval is ever `null`. Triage intervals (no product) keep `businessSeconds: null`.
**Bounds**: period at most 366 days (reuse `satisfactionSurveyMetricsQuerySchema`); the report reads at most
`MAX_TIME_IN_STATUS_FACTS = 20 000` documents (asks `limit + 1`; above it, 422 `TIME_IN_STATUS_PERIOD_TOO_LARGE` with
the field `from`), streamed through a driver cursor with a projection of `marks` and `productId` only. One calendar per
request. Cost: `businessMinutesBetween` walks only the edges plus holidays and DST changes in range
(`business-calendar.ts:143-165`), so roughly 20 000 tickets x ~5 measured intervals = 100k calls, each tens of
microseconds: well under one second. A Mongo-backed benchmark spec records the real figure before the cap is final.

## Data Model

```ts
// analytics/infrastructure/persistence/ticket-status-fact.schema.ts
export const TICKET_STATUS_FACTS_COLLECTION = 'ticket_status_facts';

interface TicketStatusMarkDoc {
  version: number;                 // event aggregateVersion, unique within the array
  at: Date;                        // event occurredAt
  kind: 'STATUS' | 'TRIAGE' | 'DISCARDED';
  productId: Binary | null;        // null for TRIAGE and a triage discard
  statusId: Binary | null;         // null for TRIAGE and DISCARDED
  statusCategory: string | null;   // null for TRIAGE, DISCARDED, unknown status
  final: boolean;                  // true only for a MOVED discard
}

interface TicketStatusFactDoc {
  _id: Binary;                     // ticket id
  tenantId: Binary;
  productId: Binary | null;        // product of the latest mark that has one
  excluded: boolean;               // ticket-imported seen (decisions 1 and 7)
  origin: { kind: 'MOVE'; ticketId: Binary } | null;  // from ticket-opened originKind MOVE
  marks: TicketStatusMarkDoc[];    // sorted by version
  measuredFrom: Date | null;       // first STATUS mark with a product
  measuredUntil: Date | null;      // see the CLOSED decision
}
```

Indexes (all start with `tenantId`, checked by `test/tenant-index-audit.e2e-spec.ts`):
- `{ tenantId: 1, productId: 1, measuredFrom: 1 }` with `partialFilterExpression: { excluded: false }`: the report filter
  `{ productId, excluded: false, measuredFrom: { $lt: to }, $or: [{ measuredUntil: null }, { measuredUntil: { $gte: from } }] }`.
- The `_id` index serves the ticket view (the chokepoint adds `tenantId`).

## Event to mark mapping (handler and migration)

| Event | Mark | Notes |
|---|---|---|
| `ticket-opened`, `productId` null | `TRIAGE` | |
| `ticket-opened`, product | `STATUS(statusId, lookup)` | `originKind === 'MOVE'` sets `origin` |
| `ticket-triaged` | `STATUS(statusId, lookup)` | closes the triage interval |
| `ticket-status-changed` | `STATUS(toStatusId, to)` | |
| `ticket-reopened` | `STATUS(toStatusId, 'OPEN')` | |
| `ticket-discarded` | `DISCARDED`, `final = reason === 'MOVED'` | |
| `ticket-restored` | `STATUS(statusId, lookup)` | |
| `ticket-imported` | none: `excluded = true`, `marks = []` | later pushes filter `excluded: false` |

Consumer name: `analytics-ticket-status-facts` (never renamed). A payload that breaks its contract:
`PermanentHandlerError(..., 'INVALID_PAYLOAD')`, never echoed.

## Interval rules (pure, `analytics/application/ticket-status-intervals.ts`)

`statusIntervalsOf(marks, now)`: sort by version; each mark opens an interval that the next mark closes
(`exitedAt = max(next.at, at)`, guarding clock skew). The last one is open until `now`, except terminal ones (see the
CLOSED decision). A missing version just widens the previous interval until it arrives. `measuredIntervals(...)` keeps
`STATUS` intervals with a non-null, non-`CLOSED` category of the given product: the only ones any total sums. `TRIAGE`
and `DISCARDED` are shown, never summed (decision 8).

Report: per fact, clip each measured interval to `[from, min(to, now))`; per category and per status sum whole seconds
(`floor(ms/1000)`), count tickets with positive clipped time, average = total / count; business seconds =
`businessMinutesBetween(start, end) * 60`, floored.

## Data Flow

```
ticketing outbox ──dispatcher──> TicketStatusFactsHandler ──categoryOf──> ProductsStatusDirectory
                                         │ (inbox tx)
                                         v
                                 ticket_status_facts <── backfill migration (outbox + status_catalogs)
                                         │
     GET /v1/tickets/:id/time-in-status  │   GET /v1/products/:id/time-in-status-metrics
     GetTicketTimeInStatus ──────────────┼──────────── GetTimeInStatusMetrics
       ├ TicketTimeInStatusAccess (ticketing)            ├ SatisfactionReportPolicy.member/check
       ├ StatusNamesLookup, ProductNameReader            ├ TimeInStatusReportAccessReader (Product)
       └ ProductCalendarReader ──> PRODUCT_SLA_READER    └ ProductCalendarReader
```

## Read use cases and policies

- `GetTicketTimeInStatus { actor, ticketId }` -> `Result<TicketTimeInStatusView, TicketNotFoundError>`: canonicalize the
  id; `access.readable` (404 otherwise); load the fact (`None` -> `measurement: 'PENDING'`, empty intervals);
  `excluded` -> `measurement: 'IMPORTED'`; else intervals with names and both units, per-status totals. If `origin`,
  load the origin fact, `summaryOf(origin)` and the origin product's name and calendar, and attach the origin's intervals
  with only decision 9 fields. No check of a role in the origin product. One level of origin only (Open Questions 4).
- `GetTimeInStatusMetrics { actor, productId, from, to }` -> `Result<TimeInStatusMetricsView, ProductAdministrationNotAllowedError | ProductNotFoundError | TimeInStatusPeriodTooLargeError>`:
  `policy.member` first, then `timeInStatusMinimumRoleOf` (`None` -> 404), `policy.check`, then the store, then compute.
  Reuses `SatisfactionReportPolicy` as `GetInternalRequestMetrics` does; an org admin without a role gets 403.

## Interfaces / Contracts (`packages/contracts/src/time-in-status.ts`)

```ts
const seconds = z.number().int().min(0);
const interval = z.strictObject({
  kind: z.enum(['STATUS', 'TRIAGE', 'DISCARDED']),
  statusId: id.nullable(), statusName: z.string().nullable(), statusCategory: statusCategory.nullable(),
  enteredAt: z.iso.datetime(), exitedAt: z.iso.datetime().nullable(),
  seconds: seconds.nullable(), businessSeconds: seconds.nullable(),
});
export const ticketTimeInStatusSchema = z.strictObject({
  ticketId: id, measurement: z.enum(['MEASURED', 'IMPORTED', 'PENDING']),
  intervals: z.array(interval),
  totals: z.array(z.strictObject({ statusId: id, statusName: z.string().nullable(), statusCategory, seconds, businessSeconds: seconds })),
  origin: z.strictObject({ kind: z.literal('MOVE'), ticketId: id, number: ticketNumber, productId: id, productName: z.string().nullable(), intervals: z.array(interval) }).nullable(),
});
export const timeInStatusMetricsQuerySchema = satisfactionSurveyMetricsQuerySchema;
const figures = { ticketCount: seconds, totalSeconds: seconds, averageSeconds: seconds, totalBusinessSeconds: seconds, averageBusinessSeconds: seconds };
export const timeInStatusMetricsSchema = z.strictObject({
  from: z.iso.datetime(), to: z.iso.datetime(),
  categories: z.array(z.strictObject({ category: statusCategory, ...figures, statuses: z.array(z.strictObject({ statusId: id, ...figures })) })),
});
export const timeInStatusReportSettingsSchema = z.strictObject({ minimumRole: z.enum(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']) });
export const updateTimeInStatusReportSettingsRequestSchema = timeInStatusReportSettingsSchema;
// products-events.ts: 'products.time-in-status-report-configured': z.strictObject({ productId: id })
```

HTTP (all additive under `/v1`, `AgentAuthGuard`, `@ApiOk`, `@ApiProblems`):
- `GET /v1/tickets/:ticketId/time-in-status` (401, 404, 500) — `analytics/infrastructure/http/ticket-time-in-status.controller.ts`.
- `GET /v1/products/:productId/time-in-status-metrics?from&to` (401, 403, 404, 422, 500) — `time-in-status-metrics.controller.ts`.
- `GET|PUT /v1/products/:productId/time-in-status-report` (GET: any role in the product; PUT: `PRODUCT_ADMIN`, 422 on a bad role) — in `products.controller.ts` beside `satisfaction-survey`.
Then `pnpm turbo run generate` (OpenAPI + SDK), `generate:check`, `oasdiff` without breaking changes.

## Backfill migration

`scripts/2026-11-17-001-ticket-status-facts-backfill.ts` (id dated at implementation), target `organization`, listed
last in `MIGRATIONS` (`registry.ts:26`). Frozen constants: collection names, the seven event types, the mark mapping and
the derived-field pipeline.

1. Load `status_catalogs` of the location once: map `productId -> statusId -> category` (small; per tenant).
2. Page `tickets` by `_id` ascending (`PAGE = 500`, projection `_id, tenantId`), keyset on `_id` (`$gt` last) so the
   loop is bounded and restartable.
3. One outbox query per page: `{ aggregateType: 'Ticket', aggregateId: { $in }, type: { $in: SEVEN } }` sorted
   `{ aggregateId: 1, aggregateVersion: 1 }` (index `outbox.schema.ts:102`), projection without `payload` keys beyond the
   ones mapped (no PII is in these payloads anyway).
4. Per ticket: upsert the doc (`$setOnInsert` shape), then a `bulkWrite` of `$push` per mark filtered on
   `'marks.version': { $ne }` and `excluded: false` (or `excluded = true, marks = []` when an import is present), then the
   derived-field pipeline update. `ordered: false`.

Idempotency: every write is keyed by `(ticketId, version)`; rerun or overlap with the live handler converges on the same
document. Resumability: the runner re-runs an unrecorded migration from the start after a failure; the upserts make the
replay a no-op for written tickets. Load: two reads and one bulk write per 500 tickets; no transaction (marks are
convergent). Tickets without status events (none expected) get no document and read as `PENDING`.

## File Changes

| File | Action | Description |
|---|---|---|
| `apps/api/src/analytics/application/ticket-status-intervals.ts` | Create | Pure mark-to-interval rules, measured filter, clipping |
| `apps/api/src/analytics/application/time-in-status-metrics.ts` | Create | Pure report computation (both units) |
| `apps/api/src/analytics/application/ports/ticket-status-fact.store.ts` | Create | `TicketStatusFactStore` (`recordMark`, `markImported`, `factOf`, `streamMeasuredBetween`) |
| `apps/api/src/analytics/application/ports/{status-category.lookup,status-names.lookup,product-calendar.reader,ticket-time-in-status.access,time-in-status-report-access.reader}.ts` | Create | Read ports |
| `apps/api/src/analytics/application/get-ticket-time-in-status.ts`, `get-time-in-status-metrics.ts` | Create | Query use cases |
| `apps/api/src/analytics/application/time-in-status.errors.ts` | Create | `TimeInStatusPeriodTooLargeError` |
| `apps/api/src/analytics/infrastructure/persistence/ticket-status-fact.schema.ts`, `mongo-ticket-status-fact.store.ts` | Create | Schema, indexes, store |
| `apps/api/src/analytics/infrastructure/messaging/ticket-status-facts.handler.ts` | Create | Handler |
| `apps/api/src/analytics/infrastructure/products/*.ts` | Create | Adapters: category, names, calendar, report access |
| `apps/api/src/analytics/infrastructure/ticketing/repository-ticket-time-in-status.access.ts` | Create | Ticket read adapter |
| `apps/api/src/analytics/infrastructure/http/{ticket-time-in-status,time-in-status-metrics}.controller.ts` | Create | Controllers |
| `apps/api/src/analytics/analytics.module.ts`, `analytics.tokens.ts` | Modify | Model, store, handler, use cases, controllers; import `TicketStoreModule` |
| `apps/api/src/products/domain/product.ts`, product schema/mapper, `application/configure-time-in-status-report.ts`, `get-time-in-status-report-settings.ts`, `infrastructure/http/products.controller.ts`, `products.module.ts` | Modify/Create | Setting, use cases, routes, event |
| `apps/api/src/shared/kernel/time-in-status-report-settings.ts` | Create | Type and default (`PRODUCT_ADMIN`) |
| `apps/api/src/shared/infrastructure/migrations/scripts/<date>-001-ticket-status-facts-backfill.ts`, `registry.ts` | Create/Modify | Backfill |
| `apps/api/test/in-memory/in-memory-ticket-status-fact.store.ts` | Create | Fake |
| `packages/contracts/src/time-in-status.ts`, `index.ts`, `products-events.ts` | Create/Modify | Schemas, event |
| `apps/api/openapi.json`, `packages/sdk/src/generated/*` | Regenerate | Additive |
| `apps/admin/app/pages/product/time-in-status.vue` | Create | Report page (period picker, category table, drill-down) |
| `apps/admin/app/components/analytics/TimeInStatusReport.vue`, `TimeInStatusReportSettings.vue` | Create | Table; setting control (PRODUCT_ADMIN only) |
| `apps/admin/app/components/tickets/TicketTimeInStatus.vue`, `TicketDetail.vue` | Create/Modify | Ticket section, origin block with link |
| `apps/admin/app/utils/durations.ts` | Create/Modify | Duration formatting |
| Navigation component of the product menu | Modify | Entry shown when the actor's role reaches the setting |
| `apps/admin/i18n/locales/es.json`, `en.json` | Modify | `analytics.timeInStatus.*`, `tickets.timeInStatus.*`, `config.timeInStatusReport.*` (neutral Spanish, no voseo) |
| `docs/adr/0114-tiempo-en-cada-estado.md`, `docs/03`, `04`, `08` | Modify | `Implementación`, functional docs |

## Testing Strategy

| Layer | What | Approach |
|---|---|---|
| Unit (application) | `statusIntervalsOf`: every mapping row, triage, discard+restore, MOVED final, CLOSED terminal, skew, gaps, any permutation of marks gives the same intervals | Vitest, table-driven, property-style permutations |
| Unit | Report computation: clipping, open interval to `now`, counts, averages, business hours with the SLA off, CLOSED/TRIAGE/DISCARDED excluded, reopen after CLOSED resumes | `FakeClock`, kernel `BusinessCalendar` |
| Use case | Both queries: 404 parity, origin fields only (decision 9), no role in origin still sees it, report roles x minimum table, org admin without role 403, cap 422 | In-memory store and fake ports |
| Handler | Each event type, invalid payload, unknown status -> null category, imported before/after other marks | In-memory store |
| Contract | `ticketStatusFactStoreContract` run against in-memory and Mongo | `*.mongo.spec.ts`, `MongoMemoryReplSet` |
| Mongo | Concurrent duplicate and concurrent different versions converge; index plan for the report on data (docs examined) | `Promise.all`, `explain` |
| Migration | Twice = same rows; equals live handler on the same outbox fixture; imported excluded; paging | `scripts/__tests__/*.mongo.spec.ts` |
| Products | Setting default, PUT by PRODUCT_ADMIN only, event recorded, 422 | Domain, use case, e2e |
| E2E | Ticket flow open -> transitions -> view; move -> destination shows origin; report with role gating; OpenAPI additive | `apps/api/test/time-in-status.e2e-spec.ts`, supertest |
| Admin | Component specs for the section, report table, setting; page gating | Vitest + Vue test utils, mocked SDK |
| Playwright | Not required: no Shadow DOM widget change; one optional smoke of the report page if the admin suite already covers a report page | — |

## Threat Matrix

N/A — no routing, shell, subprocess, VCS/PR automation, executable-file classification, or process-integration boundary.

## Migration / Rollout

Staging holds pilot data: the backfill is forward-only and idempotent. Order: projection + handler and backfill ship in
the same release so no event is missed (migrations run at boot before the dispatcher; overlap converges). Read endpoints
and panel can follow in later releases. Rollback: unregister the handler, hide the panel entries; the collection and the
setting are inert. Outbox retention (ADR-0021) must keep status events until every organization ran the backfill.

## Slices and forecast (authored lines, generated excluded)

| # | Slice | ~Lines |
|---|---|---|
| 1 | Interval rules + report computation (pure) + port + in-memory fake + unit tests | 380 |
| 2 | Mongo schema/store + contract suite + Mongo spec | 350 |
| 3 | Handler + category adapter + module wiring + handler spec | 280 |
| 4 | Backfill migration + convergence spec + registry | 320 |
| 5 | Products setting (kernel type, aggregate, use cases, routes, event, contracts, tests) | 380 |
| 6 | Ticket view API (use case, access/names/calendar adapters, controller, contracts, e2e) + SDK regen | 420 |
| 7 | Report API (use case, cap error, controller, contracts, e2e) + SDK regen | 380 |
| 8 | Admin ticket section + i18n + specs | 300 |
| 9 | Admin report page + setting control + nav gating + i18n + specs | 400 |
| 10 | Docs (ADR `Implementación`, 03/04/08) | 80 |

Total about 3 300 lines: chained PRs required. Order 1 -> 2 -> 3 -> 4 (projection complete and backfilled), then 5, 6, 7
(6 does not need 5; 7 needs 5), then 8, 9, 10. Slice 6 may exceed 400 because of the e2e; split the e2e out if so.

## Open Questions

- [x] 1. (product) `CLOSED`: excluded from every total; measured time ends at `CLOSED` or a discard, and a reopen
  starts measuring again (decision 11, 2026-11-16).
- [x] 2. (product) A setting of its own, independent of the CSAT `reportMinimumRole` (decision 12, 2026-11-16).
- [x] 3. (product) Business hours always, with the product's current calendar, also when the SLA is off (decision 13,
  2026-11-16).
- [x] 4. (product) Chain of moves A -> B -> C: resolved 2026-11-16 (decision 14): C shows only B's intervals.
- [ ] 5. (product) View of a ticket still in triage: who reads it (the triage rule, `canWorkTriage`) — verify `GetTicket`
  parity for triage tickets at implementation.
- [ ] 6. (technical) Final `MAX_TIME_IN_STATUS_FACTS` after the benchmark spec; confirm `STATUS_CATALOG_REPOSITORY` (for
  names) is in `PRODUCT_CONFIGURATION_EXPORTS`, else export it.
- [ ] 7. (gate) ADR-0114 must be `Aceptada` before slice 1 starts.
