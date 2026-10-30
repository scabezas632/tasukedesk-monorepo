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

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T0 | — | inline | done | b3172d51 (ADR accepted) |
| T1 | S1, S6, S8 (catalog API) | inline | done | (this commit) |
| T2 | S2, S6, S7, S8 (ticket tags API) | inline | pending | |
| T3 | S3, S6, S7, S8 (company tags API) | inline | pending | |
| T4 | S4, S8 (`GET /v1/tickets` filters) | inline | pending | |
| T5 | S5 | inline | pending | |
| T6 | S8 (panel) | inline | pending | |
| T7 | S6 checks, ADR `Implementación` field, docs | inline | pending | |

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
