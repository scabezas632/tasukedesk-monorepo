# Ticket and company tags (ADR-0091)

Objective: implement ADR-0091 (accepted 2026-10-30). Branch `feat/ticketing-tags` in worktree
`tasukedesk-monorepo-worktrees/adr-0091`. Delivery: `ask-on-risk`. Test runner: Vitest (`pnpm test`, `pnpm test:e2e`).

## Specs

The source of truth is `docs/adr/0091-etiquetas-de-tickets-y-empresas.md`; each spec points at its section and must be
read there verbatim. Out of scope (ADR-0091 "Preguntas abiertas" 1-4): Zendesk tag import, bulk edit, analytics per
tag and a "tags changed" rule trigger.

- S1 — §1 "El catálogo de etiquetas del producto": `Tag` in `products` (id, name, optional color from a fixed palette,
  active/archived); only `PRODUCT_ADMIN` creates, renames, recolors, archives, restores; name unique per product,
  case- and Unicode-form-insensitive, archived included; archive, never delete; every product member reads the catalog.
- S2 — §2 "Etiquetas del ticket": `tagIds` without duplicates, cap 50; `ChangeTicketTags` takes tags to add and to
  remove; any agent with a role in the ticket's product (`readerOf`); add only active tags of the ticket's product,
  remove also accepts archived; works on `CLOSED` and discarded tickets without reopening, status or SLA changes;
  event `ticketing.ticket-tags-changed` (`ticketId`, `productId`, `added`, `removed`).
- S3 — §3 "Etiquetas de la empresa, por empresa y producto": stored in `products`, indexed by company; only that
  product's `PRODUCT_ADMIN` changes them; the ticket does not copy them; event `products.company-tags-changed`
  (`companyId`, `productId`, `tagIds`: the current set).
- S4 — §4 "La bandeja: mostrar y filtrar": rows show ticket tags and, distinguishable, company tags; filters
  `tagIds` and `companyTagIds` in `TicketListCriteria` (OR within, AND across), also in status counts and search;
  filter, never sort; read field `companyTagIds` on the ticket document kept by an idempotent outbox consumer of
  `products.company-tags-changed` (paged by ids, closed and discarded included) and `ticketing.ticket-company-changed`;
  indexes `{tenantId, tagIds}` and `{tenantId, companyTagIds}`.
- S5 — §5 "Automatizaciones": conditions "ticket has / has not tag X" and "ticket's company has / has not tag X"
  (company condition reads current company tags, not the read field); actions add/remove a ticket tag through
  `ChangeTicketTags` with the automation actor; archived tag makes the action not applicable and is logged in rule
  history; no chaining; tag changes count as ticket changes for time-rule re-arming.
- S6 — §6 "Privacidad y reglas de oro": internal only — never in the widget, customer emails, customer API views or
  system-notice template variables; events, logs and audit carry ids, never names; not in Slack or Linear.
- S7 — §7 "Historial y auditoría": ticket tag changes are a history fact (who, added, removed by id, shown with the
  current name); company tag changes go to audit, not ticket history.
- S8 — §8 "API y panel": public API (additive in `/v1`): catalog per product, ticket tags, company tags per product,
  `GET /v1/tickets` filters; panel: catalog in product configuration, selector in ticket detail (admin can create
  from it), tags section in company view, tags and filters in inbox, conditions and actions in rule editor.

## Tasks

Hashes after the rebase of L14 (T0 to T7) and the two later test commits.

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T0 | — | inline | done | e6a68304 (ADR accepted) |
| — | Windows path and process fixes (L6) | inline | done | 6109688c |
| T1 | S1, S6, S8 (catalog API) | inline | done | 04fb37c9 |
| T2 | S2, S6, S7, S8 (ticket tags API) | delegated (context backstop) | done | a43e86a6 |
| T3 | S3, S6, S7, S8 (company tags API) | delegated (context backstop) | done | e7e58c43 |
| T4 | S4, S8 (`GET /v1/tickets` filters) | delegated (context backstop) | done, verifier PASS (no blockers) | f02b72a4 |
| T5 | S5 | delegated (context backstop) | done, verifier PASS (no blockers) | 184bf723 |
| T6 | S8 (panel) | delegated (context backstop) | done | 85706f36 |
| — | SDK regenerated after the rebase | — | done | 5d955278 |
| T7 | S6 checks, ADR `Implementación` field, docs | inline | done | 2c5980e2 |
| — | Panel tests: the tags entry in the section and ticket field lists | — | done | 3123cb1b |
| — | API and panel suites caught up with the tag filters | — | done | 78760aa7 |

## Log

- L1 (2026-10-30, user): "si, la acepto. dame un prompt para la session paralela y realiza el worktree del otro adr en
  esta sesion para comenzar la implementacion"
- L2: ADR-0087 runs in a parallel session (worktree `adr-0087`). Coordination: merge ADR-0087 first; on rebase,
  regenerate `openapi.json` and the SDK with `pnpm turbo run generate` instead of resolving conflicts by hand.
- L3: next step — map the products catalog pattern (topics ADR-0042, quick replies ADR-0080) for T1.
- L4 (T1): `TagCatalog` aggregate, one document per product in `tag_catalogs` (same shape as `TopicTree`, ADR-0042);
  "vive en `products`" read as the bounded context. Assumptions not fixed by the ADR, chosen to match the repo: name
  up to 50 characters (topics: 100); palette `gray red orange yellow green teal blue purple pink`; at most 500 tags per
  product, archived counted, so the catalog is read whole without paging (like the status catalog). `TagNameTakenError`
  carries the holder in the domain; over HTTP the panel finds an archived holder in the catalog it already read.
  Routes: `POST|GET /v1/products/:productId/tags`, `PUT /v1/tags/:tagId/name|color`, `POST /v1/tags/:tagId/archive|restore`.
  Environment note: run turbo with plain `pnpm`, not `corepack pnpm` (turbo calls the global pnpm v11 otherwise).
- L5 (2026-10-30, user): "dale, acepto las 3 decisiones" — the 50-character name, the palette and the 500-tag cap of L4 are confirmed.
- L6 (2026-10-30): the pre-commit hook (`pnpm run test`, every package at once) failed on Windows. User chose "Arreglar los
  tests primero": commit 654d19fd normalizes path separators in 6 tests, stops a process tree with `taskkill` on Windows
  and gives the 200-claim race test 180 s. The remaining failures were Mongo plan/listing tests timing out at 30 s only
  under the hook's load (they pass when the API suite runs alone); user chose "Commitear con --no-verify" for 654d19fd
  and T1 (4b2b3497). Checks run by hand for T1: typecheck, lint, the API unit suite and e2e suite (load timeouts rerun alone, green).
  Plain `pnpm` rewrites `pnpm-lock.yaml` (adds `@pnpm/exe`): never stage that change.
- L7 (T2): `Ticket.tagIds` (order of entry, cap 50, legacy documents read as `[]`), `ChangeTicketTags` (`readerOf` through
  `canChangeTags` = `canChangeTopic`, automation included for T5), port `TagDirectory.activeTagsOf` with `ProductsTagDirectory`
  over `TagCatalogRepository`, event `ticketing.ticket-tags-changed`, history fact `TAGS_CHANGED` (`addedTagIds`,
  `removedTagIds`), `POST /v1/tickets/:id/tags` `{ add, remove }` → 200 `{ tagIds }`, `tagIds` in `AgentTicketView` only.
  Assumptions not fixed by the ADR: removals never ask the catalog (a tag not on the ticket is a no-op); a tag already on
  the ticket is a no-op even if archived since (as the topic); the same id in `add` and `remove` is 422
  `INVALID_TICKET_DATA`; past 50 is 422 `TICKET_TAG_LIMIT_REACHED`; the audit trail keeps only `ticketId`/`productId` of
  the event (it stores scalar facts only), the ids live in the history. Open: `apps/admin` typecheck breaks on the new
  SDK (`AgentTicketView.tagIds` in a fixture, `TAGS_CHANGED` missing in `app/utils/ticket-activity.ts`): T6 or a small
  follow-up before committing T2.
- L8 (2026-10-30, user): "--no-verify en toda la feature" — every commit of ADR-0091 skips the pre-commit hook; each one
  records the checks run by hand. T2 checks: api typecheck and lint, admin typecheck, lint and 1596 tests, writer's 1525
  unit + 518 e2e, parent spot check `test/ticket-tags.e2e-spec.ts` 10/10. Parent fixed the admin consumer (`TAGS_CHANGED`
  told by counts until T6, fixture `tagIds: []`).
- L9 (T3): company tags per (company, product). The event `products.company-tags-changed` (`companyId`, `productId`, `tagIds`:
  the current set) is recorded on the `TagCatalog` aggregate, not on `Product`: the "only active tags of this product" rule lives
  in the catalog, and saving it moves the catalog's version, so a set never races the archiving of one of its tags (a conflict is
  retried with `retryOnTreeConflict`, deciding again on the newer catalog), exactly as the SLA assignment never races a policy
  deletion. The rows live in `company_tags` (one per product and company with tags; an empty set deletes the row; unique
  `{tenantId, productId, companyId}` and by-company `{tenantId, companyId, productId}`), port `CompanyTagAssignments` with Mongo
  and in-memory adapters and a shared contract test; the row is written in the same unit of work, after the catalog is saved.
  `SetCompanyTags` (`ProductConfigurationPolicy`), `ListCompanyTagAssignments` (`ProductMemberReadPolicy`, like the catalog:
  the tenant mark alone reads nothing) and `GetCompanyTags` (products where the caller holds a role, like `GetCompanySlaPolicies`);
  the company is checked through the existing `SlaCompanyDirectory` and answers the existing `COMPANY_NOT_FOUND`. Routes:
  `PUT /v1/products/:productId/company-tags/:companyId` `{ tagIds }` → 200 `{ tagIds }`, `GET /v1/products/:productId/company-tags`
  (page `{ companyId, companyName, tagIds }`), `GET /v1/companies/:companyId/tags` (`{ productId, productName, tagIds }` per product,
  empty where none). Assumptions not fixed by the ADR: cap 50 per company and product (as the ticket); repeated ids count once (no
  error); the same set in any order is a no-op; a tag the company already has may stay though archived; a new or unknown tag is 422
  `COMPANY_TAG_NOT_AVAILABLE`, past 50 is 422 `COMPANY_TAG_LIMIT_REACHED`. The audit keeps `companyId`/`productId` (it stores
  scalar facts only); the set lives in the outbox. Open: `apps/api/src/audit/__tests__/audit-contract-keys.spec.ts` does not
  register `productsTagEventSchemas` (since T1), outside T3's edit surface.
- L10 (T4): S4 and the `GET /v1/tickets` filters of S8. `TicketListCriteria.tagIds` / `companyTagIds` (any of the values, AND across, `$in` on the
  arrays; empty or not an id → nothing), shared by the list, the status counts (ADR-0064) and the search rows/engines (ADR-0082) through `ticketListFilter`
  and `TicketListFilters` (refusals name `tagId` / `companyTagId`). Each `TicketListRow` carries `tagIds` and `companyTagIds`; `ticketListItemSchema`
  requires both (agent list and search only; the customer schemas declare neither). Wire params follow the repeated-parameter convention: `tagId`,
  `companyTagId` (search body: arrays). Indexes `{tenantId, tagIds}` and `{tenantId, companyTagIds}` (multikey, no sort suffix: they filter, never order).
  Read field `companyTagIds` (+ `companyTagsRevision`) on the ticket document, outside the aggregate: the repository `$set` never names it (Mongo test
  pins that a save keeps it). Consumer `ticketing-company-tags` (`TicketCompanyTagsHandler` → `RefreshTicketCompanyTags`): `products.company-tags-changed`
  walks the company's tickets in the product (all states) by keyset `(createdAt, _id)` desc on the existing `{tenantId, contact.companyId, createdAt, _id}`
  index (no SORT stage; paging by `_id` alone would sort the company's tickets on every page); `ticket-company-changed` recomputes one ticket.
  Decisions not fixed by the ADR: (1) every refresh reads the company's CURRENT tags through `CompanyTagDirectory` (products adapter over
  `company_tags`), never the event's `tagIds`: an older event handled last would otherwise overwrite a newer set; (2) besides the two events of the ADR,
  `ticket-opened` (with a product), `ticket-imported` and `ticket-triaged` also refresh the ticket, or a new ticket of a tagged company would show none
  until the company's tags changed again; (3) convergence of the interleaving: each refresh reads the tags and writes in ONE snapshot transaction (the
  inbox's), the write is conditional on the product and company it read, and every write `$inc`s `companyTagsRevision` so it modifies the document even
  with the same set (a no-op `$set` is not a write for MongoDB and would not make a stale concurrent writer conflict; a Mongo test fails without it). A
  stale run therefore conflicts with the later one and is re-run by the driver on the newer state; the run of the last change of a ticket's inputs starts
  after that change committed. Mongo tests reproduce both interleavings (a ticket refresh holding stale tags while the company refresh commits; a
  company refresh that listed a ticket before it moved company). (4) A ticket without company or product is written only if its field is non-empty.
  (5) No backfill: the feature is unreleased, so no ticket predates `company_tags`. Open: `apps/api/src/slack/application/__tests__/compose-slack-home.spec.ts`
  builds a `TicketListItem` without the two new fields and breaks `api typecheck`; it is outside T4's edit surface. The whole company fan-out runs in the
  inbox transaction (as ADR-0092 §2's walk does): a very large company that is written concurrently may retry it.
- L11 (T5): S5. Conditions `TICKET_TAG` / `COMPANY_TAG` (`value`: a tag id) reuse the operators `IS` = "has" and `IS_NOT` = "has not"; a ticket without
  company has no company tag. `AutomationTicketFacts` gains `tagIds` and `companyTagIds`; the ticketing gateway reads the latter through ticketing's
  `CompanyTagDirectory` (the current `company_tags` row of the ticket's product), never the read field. Actions `ADD_TICKET_TAG` / `REMOVE_TICKET_TAG`
  (`tagId`) go through `ChangeTicketTags` with the rule's actor and chain, and count toward the 100-change limit. Decisions not fixed by the ADR: (1) «solo
  etiquetas activas» applies to removing too: saving a rule needs an active tag for both actions (422 `AUTOMATION_RULE_TAG_UNAVAILABLE`, `field: actions`;
  a condition may name an archived tag), and at run time the gateway refuses a tag that is no longer active with `TAG_NOT_AVAILABLE` before calling the use
  case, for add and remove alike (by hand an archived tag can still be removed); (2) a rule names each tag once across its tag actions (adding and removing
  one tag in one rule is 422 `INVALID_AUTOMATION_RULE` `DUPLICATE`), several different tags are allowed; (3) no chaining needs no new code: there is no
  «tags changed» trigger, and the e2e pins that a tag added by a rule starts no pass; (4) re-arming: `ticket-tags-changed` joins the per-ticket re-arm list,
  and `products.company-tags-changed` (ADR §5 says «del ticket o de su empresa») re-arms through `RearmTimeRules.executeForCompany`: only the time rules of
  that product whose conditions read `COMPANY_TAG`, walking what each remembers (`AutomationTimeRuleApplications.ofRule`, keyset by ticket id on the
  existing unique index) and forgetting those of tickets of that company whose condition no longer holds. Admin: only run-history labels for the two
  actions (en/es); the editor is T6. Also fixed six inbox test fixtures that lacked T4's `tagIds`/`companyTagIds` (admin typecheck failed on a fresh SDK
  build).
- L12 (T6): S8, panel part. The product directory (`GET /api/products/:id/directory`) now carries the tag catalog (`tags`, archived included), so every
  screen names tags from the data it already shares; `createLookup` gains `tag`, `tags`, `activeTags`. Decisions not fixed by S8 or the ADR: (1) the catalog is
  its own page, Producto › Etiquetas (`/product/tags`, section «Tickets», admin only like topics), with one edit dialog for name and color; (2) a tag is a
  chip with a dot of its palette color (tokens `--color-tag-*`, DESIGN.md «Tag marks»), the name always as text; an archived tag is a hollow dot, muted,
  with «(archivada)»; (3) the ticket detail shows a «Etiquetas» row under the topic: chips that remove at once (one request) and «Editar etiquetas»,
  a dialog of checkboxes that sends only `{add, remove}`; it is offered to every agent who sees the ticket, closed and discarded included
  (`capabilitiesOf().tags`), and its search box creates a tag for the product admin (`createTag`), with the reminder about personal data; on a typed
  name held by an archived tag, or on `TAG_NAME_TAKEN` (the holder looked for in the catalog on screen, then in the catalog read again), it offers
  «Restaurar y elegir»; the catalog page offers the same restore from its create dialog; (4) the company page gets a fifth tab «Etiquetas» (members
  read, the product admin of each product changes its whole set in a dialog); (5) inbox rows and board cards show the ticket's tags, then the
  company's after the word «Empresa»; the bar gets two multi-selects («Etiqueta», «Etiqueta de empresa», shown once the product has tags, archived
  tags marked), in the address as `tag` / `companyTag`, sent to the list, the counts and the search; (6) the rule editor reads tag operators as
  «tiene» / «no tiene», defaults to the first active tag, keeps an archived one it names (marked), and refuses one tag in two tag actions before
  sending (`tagRepeated`, the API's DUPLICATE); (7) `TAGS_CHANGED` in the history lists names (`, `), an archived one marked, an unknown id as «—»,
  «ninguna» for an empty side.
- L13 (2026-10-30): user: "dale, cuanto termine t6, haz el commit y rebase". Rebased onto origin/main 90c17cb6 (ADR-0087); hashes after rebase: T0 7912cfe2, Windows fixes b1f08689 (duplicated fixes dropped for main's), T1 6e636af8, T2 a26e4c82, T3 ecfda605, T4 3ad8c793, T5 212d6a57, T6 c7aac5cf, SDK regenerated 4a886b59; backup branch backup/ticketing-tags-pre-rebase. Known failures from main, not this branch (reported to the ADR-0087 session): admin typecheck on CommonReply `bodyFormat` (3 places), e2e cross-tenant-routes and tenant-index-audit missing signature-attachment rows. T7 S6 evidence: `git grep` finds no tag field in packages/widget, apps/api/src/slack, notifications, email, satisfaction, escalations; `tagIds` only in agentTicketViewSchema and ticketListItemSchema; test/ticket-tags.e2e-spec.ts asserts the customer view and list carry no tags and events/audit/history hold ids only.
- L14 (2026-10-31): user: "Rebasea". Rebased onto origin/main 86301994 (ADR-0087 follow-up, hook now runs typecheck and e2e); conflicts resolved by union (products-http.module, products.module, two-tenant-world, tenant-index-audit). Hashes: T0 e6a68304, Windows fixes 6109688c, T1 04fb37c9, T2 a43e86a6, T3 e7e58c43, T4 f02b72a4, T5 184bf723, T6 85706f36, SDK 5d955278, T7 2c5980e2; backup branch backup/ticketing-tags-pre-rebase-2. `pnpm turbo run generate` produced no content change. Checks: api and admin typecheck pass; e2e tags, ticket-tags, company-tags, ticket-tag-filters, automation-tags, cross-tenant-routes, tenant-index-audit: 7 files, 547 tests passed. The main failures noted in L13 are fixed on main.
