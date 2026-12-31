# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Tasuke Desk (助け, "help") is a support ticketing system for a company with several products.
Its users split by role, and each role has a primary surface.

- **Help desk agent** (role `AGENT`, member of the product's level-1 team). Owns all customer
  communication: answers customers, writes internal notes, escalates to other teams. Works the
  inbox, history and cases in the admin panel, and from Slack when the installation uses it.
- **Specialist agent** (Technology, Onboarding and similar teams, level 2 or higher). Works on
  escalations, never replies to the customer. Works in the panel, and in Slack team channels and
  Linear when those integrations are enabled.
- **Supervisor**. Sees every team of their products, reassigns work, receives escalations and
  reads statistics.
- **Product admin** (`PRODUCT_ADMIN`). Configures one product: teams and members, statuses,
  workflow versions, topics, customer identity, and later SLA, notification rules and intake
  sources. The main configuration user of the admin panel.
- **Platform admin** (`PLATFORM_ADMIN`, a flag on the agent, not a product role). Creates
  products, agents, roles, identity links, API keys, companies and their domains. Has no ticket
  access without a team membership.
- **Customer**. A person at a client company who opens tickets and reads replies through the
  embeddable widget, email or a product's own UI via the API. Never uses the admin panel.
- **External service**. Opens tickets through the API with a product API key.

Surfaces: the Nuxt admin panel is the complete workspace (inbox and cases first, then
configuration, history search and analytics); Slack is an optional integration that mirrors the
agent workflow for teams that live there, never a requirement; the Lit widget is the customer
surface inside each product.

Scale: the first installation starts small (fewer than 5 products, under 100 open tickets, under
20 agents), but every surface is built for much larger volumes.

## Product Purpose

Give every product of the company its own support operation (teams, statuses, workflows, intake
channels, notifications) on one shared core, fully operable from its own panel, with Slack and
other integrations as optional ways in, and the help desk as the single owner of what the
customer hears. Getting the basics right
(threading, statuses, notifications, permissions, reports, handoff to engineering) matters more
than feature count. No product success metrics are defined yet.

## Positioning

Stated in `docs/10-analisis-competitivo.md`, `docs/11-oportunidades-y-paridad.md` and
`docs/12-modelo-de-producto.md`:

- Open source and self-hostable, with a paid managed service (ADR-0028, accepted). Core and front
  are complete and free; basics such as SLA or round-robin are not paywalled; pricing is not per
  seat. The license itself is still undecided (ADR-0029, proposal).
- Works without Slack; when Slack is enabled, its threads are internal by default and replying to
  the customer is an explicit action (decided 2026-10-07; ADR-0037 amends ADR-0005, which made
  Slack the primary interface).
- The product is a first-class dimension of permissions (no multibrand bolt-on).
- API-first: everything a UI does is available through the versioned public API (`/v1`).
- Fixed status categories under custom statuses, so SLA, analytics and automations never depend
  on status names.
- A reply to a closed ticket opens a linked follow-up instead of making the customer re-explain.
- Linear comments flow into internal notes only; there is no path from Linear to the customer.

## Operating Context

- **Ticket lifecycle.** Six fixed status categories: `NEW`, `OPEN`, `WAITING_CUSTOMER`,
  `ON_HOLD`, `SOLVED`, `CLOSED`; product admins define custom statuses inside them (seeded in
  Spanish: Nuevo, En progreso, Pendiente de comunicar, Esperando cliente, En revisión interna,
  Resuelto, Cerrado). Priorities `LOW`, `NORMAL`, `HIGH`, `URGENT`. Ticket numbers look like
  `IBU-1042`; triage tickets `TRI-n`.
- **Workflows.** Versioned and immutable; publishing sends the complete graph plus the version it
  is based on, and a concurrent publish by another admin is rejected (409). Edge conditions bind
  every role. A ticket cannot reach a `SOLVED` status while it has open escalations.
- **Discard and restore.** Discard with a reason (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`), restorable
  for 30 days. A customer message reopens a `SOLVED` ticket; a message to a `CLOSED` ticket opens
  a follow-up. A message can be split into a new ticket.
- **Replies with undo.** A customer reply is scheduled with a per-product undo window; the panel
  shows a countdown with Undo and Send now. Side effects happen only when the reply is delivered.
- **Escalations.** Help desk escalates to other teams; specialists take, ask for information
  through the help desk, resolve, redirect or return.
- **Tools around it.** The admin panel; optional integrations: Slack (thread per ticket, App Home
  inbox), one inbound mailbox per product, Linear for escalations; the public API and the widget.
  Without Slack, agents learn about new and assigned tickets inside the panel (or by email).
- **Phase.** Phase 1 is an internal milestone with no real customers and no deployed environment
  yet. SLA, analytics dashboards and the command palette arrive in later phases (`docs/08-roadmap.md`).

## Capabilities and Constraints

- **Who sees what.** The API decides; the UI hides what the API forbids. Product configuration is
  `PRODUCT_ADMIN` only. The product list shows everything to platform admins and administered
  products to others; only platform admins create products. Agents are listed and read by platform
  admins, or by a product admin filtered to their own product (ADR-0036); every agent write
  (register, identities, roles, platform flag, deactivation) and every API key action is platform
  admin only. Companies are readable by platform admins and any product admin; creating them and
  adding domains is platform admin only. A product admin links a contact to a company.
- **No self-administration.** Nobody changes their own roles, platform flag or active state, and
  the last platform admin cannot be removed.
- **Data the UI must not show.** Internal messages never reach a customer channel or an external
  Slack channel. No customer email or phone in integrations or notifications. There is no contact
  list or contact read for admins. Agent emails and identity subjects are never returned. An API
  key's secret is shown once at creation and never again. Customer identity config shows the JWKS
  host only. Team members come back as agent ids; names come from the agents read.
- **Errors.** API errors are RFC 9457 Problem Details; UI copy is chosen by the error `code`,
  never by `title` or `detail`.
- **Language.** Spanish is the default locale and English is available from the start; every UI
  string is an i18n key, Spanish written first. Panel wording matches Slack wording. Code is in
  English; functional docs are in Spanish.
- **Technical boundaries.** The admin panel is a Nuxt 4.5 SPA (`ssr: false`) with a BFF that holds
  the agent session in an `httpOnly` cookie; it may import only `@tasuke/sdk`. The widget is Lit
  Web Components in Shadow DOM. Its appearance (colours, logo, font, variant, theme, Tasu and seal)
  is set per organization and per product in the panel and read by the widget from the API; the
  host page can still override it through attributes, CSS custom properties and `::part`
  (ADR-0107). The company backoffice (iBuilder) is a separate application and not part of this panel.
- **Glossary** (Spanish docs → product term): mesa de ayuda → help desk; derivación →
  escalation; estado → status; categoría de estado → status category; tema → topic; flujo →
  workflow; descartar → discard; administrador de plataforma → platform admin.
- **Undecided.** License (ADR-0029), multi-tenancy by workspace and whether "workspace" becomes a
  visible concept (ADR-0030), install profiles (ADR-0031), creating tickets from Slack with
  `/tasuke` (ADR-0033), UI language of seeded status names (C9), a pending-closure step (C13), a
  customer-visible status label (C14), AI versus data minimization (C15). None of these may be
  designed in as decided.

## Brand Commitments

- Name: Tasuke Desk (助け means "help"); `tasuke` is the code name used for packages, Web
  Components and token audiences.
- Tagline: "Help, without the hassle". Concept board, logos and mascot live in `docs/brand/`
  (`brand-concept-board.png`, `logo-*.png`, `app-icon.png`, `tasu-*.png`); the panel ships web
  copies of them in `apps/admin/public/brand/` with their provenance.
- Logo: the torii mark (an indigo lintel over two blue legs holding a coral speech bubble) and the
  "tasuke desk" lockup; the lockup goes on light backgrounds only, the on-dark mark on the indigo
  rail.
- Mascot: Tasu, a friendly tech tanuki in an indigo hoodie. It appears only at key moments (login,
  inbox at zero, no results or ticket not found, errors, the first use of a product, a session that
  ended) and never in working rows. A brand may dress it for its category of company (ADR-0185:
  General and Construction so far): the same Tasu, hoodie and poses, with the clothes and the tools of
  the trade. In the panel it also speaks as that category (ADR-0190): a line beside the message, which
  always says everything by itself, and never on an error or where a customer reads it.
- Palette: indigo `#1E3A8A` (rail and action), blue `#3B82F6`, coral `#FF7D61`, amber `#FBBF24`,
  gray `#E5E7EB`, slate `#111827` (ink). The panel adds graph-paper ground `#FBFBFD` with `#EEF0F5`
  lines and the hanko vermilion `#D9483B`, used only for the solved seal. Colors are tokens.
- Type: heavy rounded titles (M PLUS Rounded 1c), a calm Japanese-designed sans for the interface
  (Zen Kaku Gothic New), and a handwritten face only for the planner date and the kanji of a seal
  (Klee One).
- Customer widget: its own brand with the rhythm of a case (ADR-0107, `packages/widget/DESIGN.md`).
  It writes in a bundled Plus Jakarta Sans (registered as Tasuke Sans, never fetched from a CDN),
  heads every request with a case card, and shows the product's logo, or the Tasuke mark, only in
  its header. Each product chooses the `case` or `chat` variant; neither shows agent names,
  presence or typing.
- Japanese inspiration is subtle and felt, not costumed: washi tape for priority, hanko seals for
  status, graph paper, a few kanji. No Fuji, sakura or torii as decoration.
- Tone: a serious tool with warmth. Plain, direct copy; friendly at the key moments, never
  childish and never in the way of the ticket.

## Evidence on Hand

- Real product facts live in `docs/` (Spanish) and `docs/adr/`.
- No brand assets, screenshots, customers, testimonials, usage data or metrics exist. Future work
  must not invent any of them.

## Product Principles

1. The help desk owns the customer's voice: every surface makes the difference between internal
   and public content impossible to miss.
2. The panel stands on its own: every agent and admin job can be done there, and integrations such
   as Slack are optional doors into the same use cases, never a dependency.
3. Permissions are real, not cosmetic: a screen reflects what the API allows the current actor,
   and no one administers themselves.
4. Basics before breadth: reliable statuses, workflows and escalations beat extra features.
5. Everything is reachable through the public API; the panel is one consumer among others.

## Accessibility & Inclusion

- WCAG 2.2 AA across the admin panel, fully operable by keyboard.
- Responsive web from day one (AA reflow at 320 CSS px): the inbox and ticket detail are designed
  for phones as well as desktop; heavy configuration screens such as the workflow editor must be
  usable on a phone but are optimized for desktop.
- An installable PWA with push notifications comes later; no native app is planned.
- Bilingual from day one (Spanish default, English available).
