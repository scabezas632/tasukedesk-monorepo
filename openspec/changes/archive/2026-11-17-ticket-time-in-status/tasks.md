# Tasks: Time spent in each status (`ticket-time-in-status`)

Inputs: [proposal.md](proposal.md), [design.md](design.md), specs `ticket-status-intervals` (SI), `ticket-time-in-status-view` (TV),
`time-in-status-report` (TR); [ADR-0114](../../../docs/adr/0114-tiempo-en-cada-estado.md) (13 binding product decisions).
Spec requirement refs below use the order of the `### Requirement` headings in each spec (SI-1..SI-11, TV-1..TV-6, TR-1..TR-7).

## Review Workload Forecast

| Field | Value |
|-------|-------|
| Estimated changed lines | ~3,300 authored (generated `openapi.json` / SDK excluded) across 11 PRs |
| 400-line budget risk | Medium (slices 6 and 9 sit at the limit) |
| Chained PRs recommended | Yes |
| Suggested split | PR 0 (docs) -> PR 1 -> ... -> PR 10, one linear chain |
| Delivery strategy | ask-on-risk |
| Chain strategy | feature-branch-chain |

Decision needed before apply: Yes
Chained PRs recommended: Yes
Chain strategy: feature-branch-chain
400-line budget risk: Medium

Decision needed before apply: Yes, because ADR-0114 is `Propuesta`. Implementation slices (1-10) must not start until the
product owner marks it `Aceptada` (design Open Question 7). Open Questions 4, 5 and 6 are resolved inside the slices noted below;
4 (move chain depth) was answered on 2026-11-16 (decision 14: one level).

### Blocking dependencies (not tasks to perform)

- **BLOCK-A (gate)**: product owner accepts ADR-0114 (status `Aceptada`). Blocks slices 1-10. Slice 0 (docs) may merge as the proposal.
- **BLOCK-B (product)**: resolved 2026-11-16 (decision 14): C shows only B's intervals. No longer blocks slice 6.
- **BLOCK-C (product)**: Open Question 5 (triage ticket view reader). Slice 6 verifies `GetTicket` parity; any gap is raised, not decided here.

### Chain and branches (feature-branch-chain)

Tracker branch: `feat/ticket-time-in-status` (merges to main only at the end). Use a sibling worktree per session.

| PR | Branch | Base |
|----|--------|------|
| 0 | `feat/ticket-time-in-status-00-docs` | `feat/ticket-time-in-status` |
| 1 | `feat/ticket-time-in-status-01-interval-rules` | PR 0 branch |
| 2 | `feat/ticket-time-in-status-02-mongo-store` | PR 1 branch |
| 3 | `feat/ticket-time-in-status-03-handler` | PR 2 branch |
| 4 | `feat/ticket-time-in-status-04-backfill` | PR 3 branch |
| 5 | `feat/ticket-time-in-status-05-product-setting` | PR 4 branch |
| 6 | `feat/ticket-time-in-status-06-ticket-view-api` | PR 5 branch |
| 7 | `feat/ticket-time-in-status-07-report-api` | PR 6 branch |
| 8 | `feat/ticket-time-in-status-08-admin-ticket-section` | PR 7 branch |
| 9 | `feat/ticket-time-in-status-09-admin-report-page` | PR 8 branch |
| 10 | `feat/ticket-time-in-status-10-docs-closure` | PR 9 branch |

Release note: slices 1-4 (projection + handler + backfill) must ship in the same release (design, Migration / Rollout).
Commits are Conventional Commits (English, no AI attribution), tests and docs alongside behavior, one work-unit commit minimum per task group.

### Suggested Work Units

| Unit | Goal | Likely PR | Focused test command | Runtime harness | Rollback boundary |
|------|------|-----------|----------------------|-----------------|-------------------|
| 0 | ADR-0114 + openspec artifacts on the branch | PR 0 | `pnpm lint` (docs only) | N/A: documentation only | Revert the docs commit |
| 1 | Pure interval + report rules, store port, in-memory fake | PR 1 | `pnpm --filter api test -- ticket-status-intervals time-in-status-metrics` | N/A: pure functions, covered by unit specs | Delete new analytics application files |
| 2 | Mongo schema, store, shared contract suite | PR 2 | `pnpm --filter api test -- ticket-status-fact` | `MongoMemoryReplSet` concurrency + explain specs | Drop collection wiring; collection is inert |
| 3 | Handler, category adapter, module wiring | PR 3 | `pnpm --filter api test -- ticket-status-facts.handler` | Handler spec against in-memory store; API boot via `pnpm --filter api build` | Unregister handler from `analytics.module.ts` |
| 4 | Backfill migration + convergence | PR 4 | `pnpm --filter api test -- ticket-status-facts-backfill` | Mongo migration spec twice-run + equals live handler | Remove registry entry (forward-only data is inert) |
| 5 | Per-product `timeInStatusReport.minimumRole` setting | PR 5 | `pnpm --filter api test -- time-in-status-report` | `pnpm turbo run generate:check` | Revert setting; absent field reads default |
| 6 | Ticket view API | PR 6 | `pnpm --filter api test -- get-ticket-time-in-status` | `pnpm --filter api test:e2e -- time-in-status` | Remove controller + use case |
| 7 | Report API | PR 7 | `pnpm --filter api test -- get-time-in-status-metrics` | `pnpm --filter api test:e2e -- time-in-status` | Remove controller + use case |
| 8 | Admin ticket section | PR 8 | `pnpm --filter admin test -- TicketTimeInStatus` | `pnpm --filter admin dev` + login via `dev-idp` | Remove component + detail include |
| 9 | Admin report page, setting control, nav | PR 9 | `pnpm --filter admin test -- TimeInStatus` | `pnpm --filter admin dev` manual pass | Remove page, components, nav entry |
| 10 | ADR `Implementación` -> `Completa`, docs 03/04/08 | PR 10 | `pnpm lint` | N/A: documentation only | Revert docs commit |

Every code slice closes with: `pnpm --filter api test` (or `--filter admin`), `pnpm typecheck`, `pnpm lint`, `pnpm check:boundaries`
(API slices), and `pnpm turbo run generate` then `pnpm turbo run generate:check` when OpenAPI changes (slices 5, 6, 7).
Strict TDD: in each group the RED task precedes the GREEN task; run the spec and observe the failure before implementing.

---

## Slice 0: Docs PR (PR 0, `feat/ticket-time-in-status-00-docs`)

- [x] 0.1 Commit `docs/adr/0114-tiempo-en-cada-estado.md` with `Implementación: Pendiente (ADR not yet accepted)` and `Estado: Propuesta`. Done in slice 00-docs (the ADR was later accepted).
- [x] 0.2 Commit `openspec/changes/ticket-time-in-status/{proposal,explore,design,tasks}.md` and the three `specs/*/spec.md`. Done in slice 00-docs.
- [x] 0.3 Check: `pnpm lint`; read back that the ADR header fields are valid. Open PR 0 against the tracker branch. Done; only the tracker PR #23 was opened (user decision).
- BLOCKED until merge + acceptance: product owner accepts ADR-0114 (BLOCK-A). Do not start slice 1 before that.

## Slice 1: Pure interval rules and report computation (PR 1, `feat/ticket-time-in-status-01-interval-rules`)

Specs: SI-1 (event to mark), SI-3 (triage), SI-4/SI-5 (discard/restore), SI-6 (CLOSED ends), SI-7 (MOVED final), SI-9 (ordering), TR-1..TR-4.

- [x] 1.1 RED: create `apps/api/src/analytics/application/__tests__/ticket-status-intervals.spec.ts` (repo `__tests__` convention): table per mapping row of the design, triage, discard + restore, MOVED final, CLOSED terminal (`exitedAt: null`, `seconds: null`), reopen after CLOSED, clock skew (`max(next.at, at)`), missing version widens, every permutation of marks gives equal intervals.
- [x] 1.2 GREEN: create `apps/api/src/analytics/application/ticket-status-intervals.ts` (`statusIntervalsOf(marks, now)`, `measuredIntervals`, mark types shared with the store port).
- [x] 1.3 RED: create `apps/api/src/analytics/application/__tests__/time-in-status-metrics.spec.ts` (repo `__tests__` convention) with `FakeClock` and kernel `BusinessCalendar`: clipping to `[from, min(to, now))`, open interval to `now`, floor of whole seconds, ticket count (positive clipped time only), averages, business hours with SLA off, CLOSED/TRIAGE/DISCARDED never summed, reopen after CLOSED resumes.
- [x] 1.4 GREEN: create `apps/api/src/analytics/application/time-in-status-metrics.ts` (pure computation; business seconds = `businessMinutesBetween * 60`, floored).
- [x] 1.5 Create port `apps/api/src/analytics/application/ports/ticket-status-fact.store.ts` (`recordMark`, `markImported`, `factOf`, `streamMeasuredBetween`) and token in `analytics.tokens.ts`.
- [x] 1.6 Create `apps/api/test/in-memory/in-memory-ticket-status-fact.store.ts` (fake with the same idempotency: `(ticketId, version)` unique, `excluded` blocks pushes).
- [x] 1.7 (deferred to final verification by user instruction; not run in this slice) Checks: `pnpm --filter api test`, `pnpm typecheck`, `pnpm lint`, `pnpm check:boundaries` (domain/application import nothing from Nest/Mongoose). Done at final verification: full local run (generate:check, check:boundaries, typecheck, lint, test, test:e2e) and CI run 44009499129 on b2c0eee6 green.

## Slice 2: Mongo schema, store and contract suite (PR 2, `feat/ticket-time-in-status-02-mongo-store`)

Specs: SI-9 (idempotency/order), SI-10 (identified, tenant-scoped, id-only storage).

- [x] 2.1 RED: create `apps/api/src/analytics/application/ports/ticket-status-fact.store.contract.ts` (shared suite) and run it against the in-memory fake from 1.6; add fake fixes if it fails.
- [x] 2.2 RED: create `apps/api/src/analytics/infrastructure/persistence/mongo-ticket-status-fact.store.mongo.spec.ts` running the contract on `MongoMemoryReplSet`, plus: concurrent duplicate and concurrent different versions of one ticket converge, `explain` of the report query uses the partial index (docs examined bounded), `markImported` then later pushes are no-ops.
- [x] 2.3 GREEN: create `ticket-status-fact.schema.ts` (Binary ids, `tenantId` UUID, `versionKey: false`, collection `ticket_status_facts`, index `{ tenantId, productId, measuredFrom }` with `partialFilterExpression: { excluded: false }`).
- [x] 2.4 GREEN: create `mongo-ticket-status-fact.store.ts`: `$setOnInsert` upsert, `$push ... $sort` guarded by `'marks.version': { $ne }` and `excluded: false`, then pipeline `updateOne` deriving `measuredFrom`, `measuredUntil`, `productId` from `$marks`; `streamMeasuredBetween` through a cursor with projection `marks`, `productId`, ask `limit + 1`.
- [x] 2.5 Wire the model in `TENANT_MODELS` and a `TenantScopedCollection` provider in `analytics.module.ts`; extend `apps/api/test/tenant-index-audit.e2e-spec.ts` expectations if it enumerates collections.
- [x] 2.6 (deferred to final verification by user instruction; not run in this slice; `tenant-index-audit` expectations changed: `ticket_status_facts` added to the `_id` index allow-list) Checks: `pnpm --filter api test`, `pnpm --filter api test:e2e -- tenant-index-audit`, typecheck, lint, `pnpm check:boundaries`. Done at final verification: full local run (generate:check, check:boundaries, typecheck, lint, test, test:e2e) and CI run 44009499129 on b2c0eee6 green.

## Slice 3: Handler, category lookup, wiring (PR 3, `feat/ticket-time-in-status-03-handler`)

Specs: SI-1, SI-2 (category lookup), SI-3, SI-4, SI-5, SI-6, SI-7, SI-8 (imported), SI-9, SI-10.

- [x] 3.1 RED: create `apps/api/src/analytics/infrastructure/messaging/__tests__/ticket-status-facts.handler.spec.ts` (repo `__tests__` convention) on the in-memory store: each of the seven event types maps per the design table; `originKind: MOVE` sets `origin`; invalid payload throws `PermanentHandlerError(..., 'INVALID_PAYLOAD')` without echoing it; unknown status stores `statusCategory: null` and logs `warn` with ids only; imported before and after other marks excludes the ticket; redelivery is a no-op.
- [x] 3.2 Create port `ports/status-category.lookup.ts` (`categoryOf(productId, statusId): Option`) and adapter `analytics/infrastructure/products/products-status-category.lookup.ts` over `TICKET_STATUS_DIRECTORY` (archived included); adapter spec.
- [x] 3.3 GREEN: create `ticket-status-facts.handler.ts` (consumer `analytics-ticket-status-facts`, never renamed; zod `safeParse` per event contract from `packages/contracts/src/ticketing-events.ts`).
- [x] 3.4 Register in `analytics.module.ts` (`AnalyticsHandlerRegistration`), import `products` exports if needed; confirm no cyclic import.
- [x] 3.5 Update ADR-0114 `Implementación` to `Parcial (proyección y manejador activos; faltan la carga inicial, las API y el panel)`.
- [x] 3.6 (deferred to final verification by user instruction; not run in this slice) Checks: `pnpm --filter api test`, `pnpm --filter api test:e2e` (boot with the new consumer), typecheck, lint, `pnpm check:boundaries`. Done at final verification: full local run (generate:check, check:boundaries, typecheck, lint, test, test:e2e) and CI run 44009499129 on b2c0eee6 green.

## Slice 4: Backfill migration (PR 4, `feat/ticket-time-in-status-04-backfill`)

Specs: SI-11 (backfill converges with the live handler), SI-8, SI-9.

- [x] 4.1 RED: create `apps/api/src/shared/infrastructure/migrations/scripts/__tests__/ticket-status-facts-backfill.mongo.spec.ts`: running twice yields identical documents; equals the live handler result on the same outbox fixture; imported ticket excluded with `marks = []`; paging across more than 500 tickets; overlap with live handler converges; ticket without status events gets no document.
- [x] 4.2 GREEN: create `scripts/<date>-001-ticket-status-facts-backfill.ts` (date set at implementation; target `organization`): load `status_catalogs` map once, keyset page `tickets` by `_id` (`PAGE = 500`), one outbox query per page using index `{ aggregateType, aggregateId, aggregateVersion }`, `bulkWrite` (`ordered: false`) of guarded `$push`, frozen derived-field pipeline.
- [x] 4.3 Register last in `apps/api/src/shared/infrastructure/migrations/registry.ts`.
- [x] 4.4 Update ADR-0114 `Implementación` to `Parcial (projection, handler and backfill live; APIs, panel pending)`.
- [x] 4.5 Checks: `pnpm --filter api test`, typecheck, lint, `pnpm check:boundaries`. Note in the PR: must ship in the same release as slices 2-3; outbox retention (ADR-0021) must outlive the backfill. (Deferred to final verification by user instruction; the PR note stands.) Done at final verification: full local run (generate:check, check:boundaries, typecheck, lint, test, test:e2e) and CI run 44009499129 on b2c0eee6 green.

## Slice 5: Per-product setting (PR 5, `feat/ticket-time-in-status-05-product-setting`)

Specs: TR-5 (per-product minimum role setting), contracts part of TR-7.

- [x] 5.1 RED: domain spec in `apps/api/src/products/domain/product.spec.ts` (default `PRODUCT_ADMIN` when absent, same lazy default as `product.ts:322-325`); use case specs `configure-time-in-status-report.spec.ts` (only `PRODUCT_ADMIN`, event `products.time-in-status-report-configured { productId }` recorded, 422 on bad role) and `get-time-in-status-report-settings.spec.ts` (any product role reads).
- [x] 5.2 GREEN: create `apps/api/src/shared/kernel/time-in-status-report-settings.ts` (type, default); modify `apps/api/src/products/domain/product.ts` plus the product schema and mapper (field optional in storage, no data migration).
- [x] 5.3 GREEN: create `apps/api/src/products/application/configure-time-in-status-report.ts` and `get-time-in-status-report-settings.ts` (use `ProductConfigurationPolicy`).
- [x] 5.4 Contracts: create `packages/contracts/src/time-in-status.ts` (`timeInStatusReportSettingsSchema`, `updateTimeInStatusReportSettingsRequestSchema`; interval/ticket/metrics schemas are added in slices 6-7), export from `packages/contracts/src/index.ts`, add the event to `packages/contracts/src/products-events.ts`.
- [x] 5.5 RED then GREEN: e2e `apps/api/test/time-in-status-report-settings.e2e-spec.ts` for `GET|PUT /v1/products/:productId/time-in-status-report` (PUT by non-admin forbidden, bad role 422); implement routes in `apps/api/src/products/infrastructure/http/products.controller.ts` beside `satisfaction-survey` with `@ApiOk`/`@ApiProblems`; wire in `products.module.ts`.
- [x] 5.6 Run `pnpm turbo run generate` (regenerates `apps/api/openapi.json`, `packages/sdk/src/generated/*`), then `pnpm turbo run generate:check`; confirm `oasdiff` shows no breaking changes. (generate done, diff is additive only; generate:check and oasdiff deferred to final verification by user instruction.)
- [x] 5.7 (deferred to final verification by user instruction) Checks: `pnpm --filter api test`, `pnpm --filter api test:e2e`, typecheck, lint, `pnpm check:boundaries`. Done at final verification: full local run (generate:check, check:boundaries, typecheck, lint, test, test:e2e) and CI run 44009499129 on b2c0eee6 green.

## Slice 6: Ticket view API (PR 6, `feat/ticket-time-in-status-06-ticket-view-api`)

Delivery: one PR with `size:exception` (~1,020 authored lines, mostly the use-case spec), chosen by the product owner on 2026-11-16; 6.8 stays in PR 6 (no PR 6b).

Specs: TV-1..TV-6, SI-3..SI-8 as seen from the view. Pre-condition: BLOCK-C verified (BLOCK-B resolved: one level).

- [x] 6.1 Verify (read-only) `GetTicket` parity for a triage ticket (`canWorkTriage`) and record the result in the PR description (Open Question 5); confirm `STATUS_CATALOG_REPOSITORY` is exported by `PRODUCT_CONFIGURATION_EXPORTS` or export it (Open Question 6). Findings for the PR description: (a) `GetTicket` answers 404 to EVERY actor for a triage ticket: `TicketAccessPolicy.viewerOf` returns `None` when `productId === null` and `readerOf`/`canRead` need a role in the product, so `canWorkTriage` is never consulted there (triage tickets are read by `GetTriageTicket`). The view uses the same `canRead`, so a triage ticket's view is 404 for all (parity by construction); a ticket that left triage shows its triage interval with `businessSeconds: null`. (b) `STATUS_CATALOG_REPOSITORY` is already in `PRODUCT_CONFIGURATION_EXPORTS` (`product-configuration.providers.ts:261`, spread into `ProductsModule.exports`), and `PRODUCT_SLA_READER` is exported too: no change in `products` was needed.
- [x] 6.2 RED: create `apps/api/src/analytics/application/get-ticket-time-in-status.spec.ts` with fake ports: 404 parity for non-readable ticket, `PENDING` with no fact, `IMPORTED`, intervals with names (archived included) in both units, per-status totals, origin block with only decision 9 fields and visible to an agent with no role in the origin product, one level of origin, triage intervals `businessSeconds: null`.
- [x] 6.3 Create ports `ticket-time-in-status.access.ts`, `status-names.lookup.ts`, `product-calendar.reader.ts` (under `analytics/application/ports/`) and adapters: `analytics/infrastructure/ticketing/repository-ticket-time-in-status.access.ts` (over `TICKET_REPOSITORY` and `TicketAccessPolicy.canRead`), `analytics/infrastructure/products/{status-names,product-calendar}.reader.ts` (over `PRODUCT_SLA_READER`; calendar returned whatever `ProductSla.enabled` says).
- [x] 6.4 GREEN: create `analytics/application/get-ticket-time-in-status.ts`.
- [x] 6.5 Contracts: add `ticketTimeInStatusSchema` and interval schema to `packages/contracts/src/time-in-status.ts`.
- [x] 6.6 Create `analytics/infrastructure/http/ticket-time-in-status.controller.ts` (`GET /v1/tickets/:ticketId/time-in-status`, `AgentAuthGuard`, 401/404/500); wire in `analytics.module.ts` (import `TicketStoreModule`, tokens). (Done: specs live in `__tests__/` folders; the use case builds `TicketAccessPolicy` itself in the factory, it is pure; `businessSecondsBetween` of the metrics is now exported and shared.)
- [x] 6.7 `pnpm turbo run generate`, `generate:check`, `oasdiff` additive. (generate done: openapi.json +253/-0, SDK +149/-0, additive only; `generate:check` and `oasdiff` deferred to final verification by user instruction.)
- [x] 6.8 Split-able last commit (move to its own PR 6b `feat/ticket-time-in-status-06b-ticket-view-e2e` if PR 6 exceeds ~400 authored lines): `apps/api/test/time-in-status.e2e-spec.ts` ticket flow open -> transitions -> view, move -> destination shows origin, imported ticket, 404 parity. (Done: 5 tests green; the imported-ticket case is covered by the use case and handler specs, not the e2e, because importing needs the Zendesk fakes and a mailbox.)
- [x] 6.9 (deferred to final verification by user instruction; only the focused specs and `time-in-status.e2e-spec.ts` were run) Checks: `pnpm --filter api test`, `pnpm --filter api test:e2e -- time-in-status`, typecheck, lint, `pnpm check:boundaries`. Done at final verification: full local run (generate:check, check:boundaries, typecheck, lint, test, test:e2e) and CI run 44009499129 on b2c0eee6 green.

## Slice 7: Report API (PR 7, `feat/ticket-time-in-status-07-report-api`)

Specs: TR-1..TR-4, TR-6 (access policy), TR-7 (contracts, 422 cap).

- [x] 7.1 RED: create `analytics/application/get-time-in-status-metrics.spec.ts`: roles x minimum table (member first, then `check`), org admin without role gets 403, unknown product 404, period over 366 days rejected, more than `MAX_TIME_IN_STATUS_FACTS` documents gives 422 `TIME_IN_STATUS_PERIOD_TOO_LARGE` with field `from`, imported excluded. (Done: the 366-day period is the query schema, covered in the contracts spec and the e2e; the use case spec has 21 tests, with the cap tested through the `maxFacts` constructor argument.)
- [x] 7.2 Create `analytics/application/time-in-status.errors.ts` (`TimeInStatusPeriodTooLargeError`), port `ports/time-in-status-report-access.reader.ts` and adapter `analytics/infrastructure/products/repository-time-in-status-report-access.reader.ts` (reads `Product.timeInStatusReport.minimumRole`, `None` -> 404).
- [x] 7.3 GREEN: create `analytics/application/get-time-in-status-metrics.ts` (reuses `SatisfactionReportPolicy.member/check`, store stream, pure computation, one calendar per request).
- [x] 7.4 Contracts: add `timeInStatusMetricsQuerySchema` (reuse `satisfactionSurveyMetricsQuerySchema`) and `timeInStatusMetricsSchema` to `packages/contracts/src/time-in-status.ts`.
- [x] 7.5 Create `analytics/infrastructure/http/time-in-status-metrics.controller.ts` (`GET /v1/products/:productId/time-in-status-metrics?from&to`, 401/403/404/422/500); wired in `analytics.module.ts`; `TimeInStatusPeriodTooLargeError` mapped to 422 in `shared/infrastructure/http/domain-error-problems.ts`; the four new routes added to `test/cross-tenant-routes.e2e-spec.ts`.
- [x] 7.6 Add a Mongo-backed benchmark spec (`*.mongo.spec.ts`) recording the real cost at the cap and fix the final `MAX_TIME_IN_STATUS_FACTS` (Open Question 6). (Done: `mongo-ticket-status-fact.store.report.mongo.spec.ts`. At 20 000 facts x 6 intervals up to 5 days the report took 16.7 s (read 0.6 s, business-hours computation 16.5 s, about 137 microseconds per interval), not the design's under one second, so the cap is fixed at 4 000: 3.6 s (read 0.14 s, compute 3.3 s). The design's 20 000 is superseded.)
- [x] 7.7 E2E: `apps/api/test/time-in-status.e2e-spec.ts` covers report role gating, period, 422 cap (13/13 pass) and OpenAPI additive. Cap fixed at `MAX_TIME_IN_STATUS_FACTS = 4 000` after the benchmark (3.6 s at the cap).
- [x] 7.8 `pnpm turbo run generate`, `generate:check`, `oasdiff` additive. (generate done: openapi.json +224/-0, SDK +123/-0, additive only; `generate:check` and `oasdiff` deferred to final verification by user instruction.)
- [x] 7.9 Update ADR-0114 `Implementación` to `Parcial (backend complete; panel pending)`.
- [x] 7.10 (deferred to final verification by user instruction; only the focused specs, the benchmark and `time-in-status.e2e-spec.ts` were run) Checks: `pnpm --filter api test`, `pnpm --filter api test:e2e`, typecheck, lint, `pnpm check:boundaries`. Done at final verification: full local run (generate:check, check:boundaries, typecheck, lint, test, test:e2e) and CI run 44009499129 on b2c0eee6 green.

## Slice 8: Admin ticket section (PR 8, `feat/ticket-time-in-status-08-admin-ticket-section`)

Specs: TV-1, TV-2, TV-4, TV-5 as rendered. Admin may import only `@tasuke/sdk` (lint-enforced).

- [x] 8.1 RED: component spec `apps/admin/app/components/tickets/TicketTimeInStatus.spec.ts` (Vitest + Vue test utils, mocked SDK): intervals list, totals, `PENDING` and `IMPORTED` states, terminal intervals without a duration, origin block with link to the origin ticket, both units shown.
- [x] 8.2 RED: spec for `apps/admin/app/utils/durations.ts` formatting (seconds to `Xd Yh Zm`, zero, null).
- [x] 8.3 GREEN: create `apps/admin/app/utils/durations.ts` (create or extend), `apps/admin/app/components/tickets/TicketTimeInStatus.vue`; modify `TicketDetail.vue` to include the section.
- [x] 8.4 i18n: add `tickets.timeInStatus.*` to `apps/admin/i18n/locales/es.json` (neutral Spanish, no voseo) and `en.json`; no hardcoded copy.
- [x] 8.5 Checks: `pnpm --filter admin test`, `pnpm typecheck`, `pnpm lint` (including the SDK-only import rule); manual pass in `pnpm --filter admin dev`. (deferred to final verification) Done at final verification: full local run (generate:check, check:boundaries, typecheck, lint, test, test:e2e) and CI run 44009499129 on b2c0eee6 green. The manual pass in dev was not run; the Playwright ticket specs cover the section.

## Slice 9: Admin report page, setting control, navigation (PR 9, `feat/ticket-time-in-status-09-admin-report-page`)

Specs: TR-1, TR-5, TR-6 as rendered.

- [x] 9.1 RED: specs for `apps/admin/app/components/analytics/TimeInStatusReport.spec.ts` (category table, drill-down by status with names resolved from the catalog, both units, 403/422 states), `TimeInStatusReportSettings.spec.ts` (only `PRODUCT_ADMIN` sees the control), and page gating for `apps/admin/app/pages/product/time-in-status.vue`.
- [x] 9.2 GREEN: create `apps/admin/app/pages/product/time-in-status.vue` (period picker, max 366 days), `apps/admin/app/components/analytics/TimeInStatusReport.vue`, `TimeInStatusReportSettings.vue`.
- [x] 9.3 Modify the product navigation component to show the entry when the actor's role reaches the setting.
- [x] 9.4 i18n: `analytics.timeInStatus.*` and `config.timeInStatusReport.*` in `es.json` and `en.json` (neutral Spanish).
- [x] 9.5 Checks: `pnpm --filter admin test`, typecheck, lint; manual pass with `pnpm --filter admin dev` and `pnpm --filter dev-idp dev`. Playwright not required (design); add one smoke only if the admin suite already covers a report page. (deferred to final verification) Done at final verification: full local run (generate:check, check:boundaries, typecheck, lint, test, test:e2e) and CI run 44009499129 on b2c0eee6 green. The manual pass in dev was not run.

## Slice 10: Docs closure (PR 10, `feat/ticket-time-in-status-10-docs-closure`)

- [x] 10.1 Set ADR-0114 `Implementación: Completa`; list any deferred item explicitly instead.
- [x] 10.2 Update Spanish functional docs `docs/03-modelo-de-dominio.md` (glossary: status-entry mark, interval, business hours), `docs/04-*` (API / read model entries) and `docs/08-roadmap.md` (mark delivered); keep domain terms per glossary.
- [x] 10.3 Checks: `pnpm lint`; read back links. Then the tracker `feat/ticket-time-in-status` merges to main (user decision; release tag runs CI, no per-change dispatch). Done at final verification: full local run (generate:check, check:boundaries, typecheck, lint, test, test:e2e) and CI run 44009499129 on b2c0eee6 green. Tracker PR #23 merged to main.

---

## Review Workload Forecast

| Slice | PR | Est. authored changed lines |
|-------|----|-----------------------------|
| 0 | docs (ADR + openspec) | ~0 code (docs, excluded from budget) |
| 1 | interval rules + report computation | 380 |
| 2 | Mongo store + contract suite | 350 |
| 3 | handler + category adapter + wiring | 280 |
| 4 | backfill migration | 320 |
| 5 | product setting | 380 |
| 6 | ticket view API (e2e splittable to 6b) | 420 |
| 7 | report API | 380 |
| 8 | admin ticket section | 300 |
| 9 | admin report page + setting + nav | 400 |
| 10 | docs closure | 80 |
| **Total** | | **~3,290** |

Chained PRs recommended: Yes
400-line budget risk: Medium (slices 6 and 9 at or above the limit; 6 has a defined split of its e2e into 6b)
Decision needed before apply: Yes. ADR-0114 must be `Aceptada` first (BLOCK-A); the chain strategy (`feature-branch-chain`) and delivery strategy (`ask-on-risk`) are already chosen. BLOCK-B (move chain depth) is needed before slice 6.
