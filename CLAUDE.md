# Tasuke Desk — Claude Code guide

**Tasuke Desk** (助け, "help") is the product name; `tasuke` is the code name used for
packages (`@tasuke/*`), Web Components (`<tasuke-*>`), exchanges and token audiences.

Internal, multi-product support ticketing system. The help desk owns all customer
communication; other teams (Technology, Onboarding, ...) work on internal escalations.
The Nuxt admin panel is the complete workspace (inbox, tickets, configuration, analytics,
history search); Slack is an optional integration, never a requirement (ADR-0037). The ticketing core is framework-agnostic: any UI
consumes it through the TypeScript SDK or the Web Components widget.

## Language rules (non-negotiable)

- **Everything in the codebase is in English**: identifiers, comments, log messages,
  error messages, test names, commit messages, branch names and PR descriptions.
- Functional documentation in `/docs` is written in Spanish. Use the glossary in
  `docs/03-modelo-de-dominio.md` to translate domain terms (e.g. "derivación" →
  `Escalation`, "mesa de ayuda" → help desk).
- User-facing UI copy goes through i18n keys, never hardcoded strings.

## Stack

| Layer | Technology |
|---|---|
| Monorepo | pnpm workspaces + Turborepo |
| Backend | NestJS 12, hexagonal architecture, DDD, TDD |
| Database | MongoDB as a replica set from day one (transactions); Mongoose only inside infrastructure adapters |
| Tests | Vitest only; `mongodb-memory-server` replica set, supertest, Playwright (ADR-0022) |
| Messaging | Outbox in MongoDB from Phase 1; RabbitMQ relay from Phase 2 (quorum queues, publisher confirms) |
| Scheduling | Mongo-backed scheduler (`scheduled_tasks` collection), NOT broker delays |
| Admin panel | Nuxt 4.5 |
| Client libraries | `@tasuke/sdk` (framework-agnostic TS), `@tasuke/widget` (Lit Web Components) |
| Integrations | Slack (optional integration; the panel is the complete workspace), inbound/outbound email, Linear, public API |
| Auth | Agents: pluggable identity providers (Google Workspace OIDC; product users bridge initially). Customers: product-signed JWT. Services: product API keys |

## Repository layout

```
apps/
  api/          NestJS backend (bounded contexts under src/)
  admin/        Nuxt admin panel (BFF). Treated as an external consumer: it may only
                import @tasuke/sdk (enforced by lint); extractable to its own repo later
packages/
  sdk/          Typed API client generated from OpenAPI, no framework deps
  widget/       Lit Web Components for embedding in any product
  contracts/    Shared schemas (zod) and DTO types
docs/           Functional and architecture documentation (Spanish) + ADRs
.claude/skills/ Skills for working on this repository
```

## Golden rules

These are domain invariants. Never weaken them, and if a task seems to require it,
stop and ask.

1. Only the `ReplyToCustomer` use case can reach the customer-facing outbound port.
   Authorization is enforced in the use case (actor must belong to the help desk team
   that owns the ticket), never only in a UI or adapter. The only exceptions are system
   notices, sent through their own system-notice port and never carrying ticket message
   content or internal data (an escalation's team or reason, internal notes): the ADR-0035
   notice (a fixed template, only for an email to a ticket discarded as `NOT_SUPPORT`),
   the customer notices of ADR-0085 automation rules (an admin-authored template limited
   to its allowed placeholders) and the ADR-0086 satisfaction survey (an admin-authored
   template limited to its allowed placeholders plus the survey link). Only two public
   pages collect customer input: that survey's, and the ADR-0145 page, whose link travels
   in an ADR-0085 rule notice or in a reply; that page only fills empty form fields of the
   ticket, adds files to a file field that has room, or replaces an answer given through that
   same link that nobody has changed since, and never shows a ticket value or message. The ADR-0050
   acknowledgement of a new email ticket, the ADR-0053 escalation notice and the ADR-0095
   notices of a ticket moved, or split, to another product («Aviso al mover», «Aviso al dividir», which may
   also name the previous ticket number) are such notices; ADR-0085 turns
   them into pre-created rules. A quick reply in a rule is only
   ever an internal note.
2. Messages have `visibility: PUBLIC | INTERNAL`. Internal content never leaves through
   a customer channel or an `external` Slack channel. The one exception is an MCP client
   enabled for the organization that the organization allows to receive internal notes
   (and, when it also allows attachments, their attachments: ADR-0157), escalation
   dialogue or ticket data (tags and custom field values): it may receive that
   content, only for products where it is turned on, even though Tasuke Desk cannot know
   whether the client's answer lands in an `external` Slack channel (ADR-0104).
3. Every adapter (Slack, email, Linear, API) only translates input into use-case
   commands with an identified actor. Unmapped actors are rejected.
4. Customer replies are scheduled with an undo window. All side effects (status change,
   SLA first response, notifications) happen on `ReplyDelivered`, never on scheduling.
5. Custom statuses always belong to a fixed `StatusCategory`; SLA, analytics and
   automations work on categories, not status names.
6. A ticket cannot move to a `SOLVED` category status while it has open escalations.
7. Integrations receive minimal personal data. The customer's email and phone never appear
   in what Tasuke Desk composes for Slack messages, Linear issues or internal notifications,
   whatever the configuration. Text written by people reaches only internal Slack channels:
   ticket messages as today, and escalation dialogue only when the organization turns on
   message content in integrations (ADR-0070). The one other destination is an MCP client
   enabled for the organization: for each kind of content the organization allows that
   client to receive (the public messages of a ticket's conversation, internal notes,
   escalation dialogue, and ticket data: tags and custom field values), and only for
   products where that kind is turned on, it may receive that content, with the customer's
   exact email replaced (ADR-0104). A Linear team linked to a product may also receive, as
   issue comments, the public messages and the internal notes of that product's tickets,
   each only when the product turns that kind on (ADR-0124). Attachments are never uploaded
   to an integration; at most their file names, linking to the ticket in the panel. The
   one exception is an MCP client that the organization allows to receive attachments: for
   products where that kind is turned on, it may receive the content of the attachments of
   the messages it may already read, inline or through a single-use download link, with the
   customer's exact email replaced in text files only (ADR-0157).
8. The domain layer imports nothing from NestJS, Mongoose, RabbitMQ or Slack SDKs.
9. Guards only authenticate and produce an `ActorRef`; authorization lives in use-case
   policies. Roles and team memberships always come from Tasuke Desk, never from claims
   in an external token.
10. API keys are server-only and stored hashed. Customer and agent tokens are never
    interchangeable (distinct audience and issuer configuration).

## How to work here

- Follow TDD: write the failing test first. See `.claude/skills/tdd-workflow`.
- Before adding a feature, read the relevant skill:
  - `tasuke-architecture` — layers, folders, naming, Nest wiring, persistence, events
  - `tasuke-domain` — aggregates, invariants, state machines, glossary
  - `tdd-workflow` — test levels and patterns
  - `errors-and-results` — Result/Option, domain errors, Problem Details (RFC 9457)
  - `integration-adapters` — Slack, email, Linear, RabbitMQ, idempotency
  - `frontend-clients` — Nuxt admin, SDK, widget
  - `auth-and-identity` — identity providers, roles and permissions, guards, tokens, API keys, ActorRef
  - `commit-and-pr` — commit format and PR description
  - `nestjs` — NestJS 12 usage in `apps/api`: modules, guards, pipes, filters, config, tests
  - `typescript` — strict TS baseline, branded ids, discriminated unions, TS 6/7 version policy
  - `zod-4` — Zod 4 schemas in `packages/contracts` and at the HTTP/message/env boundaries
  - `playwright` — browser tests for the Shadow DOM widget and critical admin flows
  - `observability-logging` — Pino + OpenTelemetry for the API, with the no-PII logging rules
  - `outbox-inbox` — transactional outbox, relay, idempotent RabbitMQ consumers, DLQ
  - `monorepo` — pnpm/Turborepo setup, allowed dependencies, admin-only-imports-the-SDK lint
- Architectural decisions live in `docs/adr/`. If you make a decision that changes one,
  write a new ADR instead of silently diverging.
- Every ADR header has an `Implementación` field (`Completa`, `Parcial (what is missing)` or
  `Pendiente (reason)`). Update it in the same change that implements, or partly implements, the ADR.
- Product-direction documents (Spanish, in `docs/`) are context, not a spec; none of them overrides an ADR or a golden rule:
  - `docs/10-analisis-competitivo.md` — competitor research. Read it when prioritising features or judging a UX proposal.
  - `docs/11-oportunidades-y-paridad.md` — parity gaps, market pain points, anti-patterns and pending conflicts, each marked Cubierto / Backlog / Parcial / Nuevo. Read it before proposing a feature or editing `docs/08-roadmap.md`.
  - `docs/12-modelo-de-producto.md` — open-source, self-hosted and managed-service model, install requirements, public API contract. Read it before touching licensing, packaging, deployment, tenancy or the public SDK/API surface.
- An ADR whose status is `Propuesta` is a proposal, not a decision. Do not implement it, or code that depends on it, without the user's explicit confirmation. Only `Aceptada` ADRs are binding.

## Commands

One-time setup per developer machine: `corepack enable` (the pnpm version comes from
`packageManager` in `package.json`) and one env file per app, each copied from the template that
sits next to the app: `cp apps/api/.env.template apps/api/.env` and
`cp apps/admin/.env.template apps/admin/.env` (and `tools/dev-idp/.env` from its template for
`corepack pnpm --filter dev-idp dev`). The API reads `apps/api/.env` and the panel reads
`apps/admin/.env`; there is no root `.env` or template, and a `.env` at the repository root is
ignored silently. Never read or write `.env*` files from agents (real values stay out of git), except
`.env.template` files, which hold placeholders only: agents may read and edit them, never with real values.

```bash
corepack enable                      # once; then plain `pnpm` works
pnpm install
corepack pnpm dev                    # mongo + dev-idp + API + panel, in order (Ctrl+C stops all but mongo)
docker compose up -d mongo           # single-node replica set on localhost:27017
pnpm test                            # all unit + integration tests (turbo)
pnpm test:e2e                        # API end-to-end tests
pnpm lint
pnpm typecheck
pnpm build
pnpm check:boundaries                # oxide.ts only in the kernel (also run in CI)
pnpm --filter api dev                # builds and starts the API on PORT (default 3000)
pnpm turbo run generate              # api#openapi writes apps/api/openapi.json, then the SDK is regenerated
pnpm turbo run generate:check        # fails when openapi.json / the SDK differ from the committed ones (CI)
pnpm --filter admin dev              # Nuxt panel on port 3001 (login locally with tools/dev-idp: docs/09)
pnpm --filter dev-idp dev            # development identity provider, dev and CI only (port 4010)
```
