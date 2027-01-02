---
name: frontend-clients
description: Conventions for Tasuke Desk's client side — the framework-agnostic TypeScript SDK (@tasuke/sdk), the Lit Web Components widget (@tasuke/widget) embedded in company products, and the Nuxt admin panel. Use this skill whenever you work in packages/sdk, packages/widget or apps/admin, add an API endpoint that clients consume, or build any screen or component.
---

# Client side

The ticketing core must not depend on any UI framework. Business logic lives in the API;
clients are thin.

## @tasuke/sdk
- Generated from the API's OpenAPI spec with orval (`client: 'fetch'`, ADR-0013), plus a thin
  hand-written fetch function (orval `mutator`) for auth and errors. No runtime package, no
  framework dependencies, works in browser and Node; never edit `src/generated/` by hand.
- Regenerate it in the same PR that changes an endpoint; CI fails if it is stale.
- Errors are typed and exception-based: the orval mutator parses `application/problem+json`
  (RFC 9457) into `TasukeApiError`, exposing `status`, `code` (the domain error code), `type`,
  `title`, `detail`, `instance`, `traceId` and `errors[]` (`pointer`, `detail`, `code`). A
  non-problem error body becomes `code: 'UNKNOWN'`. A request that yields no usable answer (offline,
  a body that breaks mid-stream, an invalid JSON success body) is a `TasukeNetworkError`. The SDK does not depend on `oxide.ts`. Clients
  localize through `code` and i18n, never by parsing `title` or `detail` (see `errors-and-results`).
- Two auth modes: `bearer` (`getToken` callback; Nuxt BFF, widget, product fronts) and
  `apiKey` (server-to-server only, never bundled for browsers). See `auth-and-identity`.
- `createClient({ productKey })` sends the `product-key` header of a customer client in every call, next to the bearer token (the
  widget's way to name the product that verifies the token, ADR-0023). Bearer auth only: with an API key, or a blank key, it throws a
  `TypeError` at construction. A call that sets its own `product-key` header keeps it. The header name is written in the SDK and in
  the API; a test of the API reads the SDK file and fails when the two drift (as for `X-API-Key`).
- Ticket endpoints an agent client uses: `GET /v1/tickets` (cursor pages: pass the `nextCursor` of the last page, never build one, and never to another `sort`; `sort=newest|oldest|priority|triage` (the panel's inbox opens by `triage`: priority, then who has waited longest; `priority` and `triage` pages are not a snapshot, so show a ticket once by its id), filters `number` (exact, `IBU-1042`), `priority`, `topicId` (with `topicScope=subtree` it also takes the tickets of its subtopics, ADR-0042), `companyId` and `contactId` (the history of a company, from the snapshot of each ticket, and of a customer: an id taken from a ticket's `contact.contactId`, never looked up by name or address), `discarded=true` for the discarded list whose items carry `discard`),
  `PUT /v1/tickets/:id/assignee`, `PUT /v1/tickets/:id/priority` (body: `{ priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' }`, 204; owner team only, internal), `PUT /v1/tickets/:id/topic` (`ticketsChangeTopic`, ADR-0042: body `{ topicId }`, any active topic of the tree, 204; owner team only; `null` is 422: a ticket may open without a topic but a change never clears it; 422 `TOPIC_NOT_AVAILABLE` for an archived one), `PUT /v1/tickets/:id/subject` (body: `{ subject: string | null }`; ADR-0039: the list and the agent view carry `subject` and `excerpt`, the customer's never), `POST /v1/tickets/:id/transitions` (body: target status id), `POST /v1/tickets/:id/discard`
  (body: a reason code), `POST /v1/tickets/:id/restore`, `PUT /v1/tickets/:id/customer-company` (`ticketsLinkCompany`, ADR-0041: body `{ companyId: id | null, includeOtherOpenTickets?: boolean }`, 204; `PRODUCT_ADMIN` of the product links the ticket's customer from the ticket, whose company snapshot follows, and with the flag the customer's other OPEN tickets too, never solved, closed or discarded ones; unlinking changes that ticket only; the body never names a contact) and `GET /v1/tickets/:id/customer-open-tickets` (`ticketsCustomerOpenTickets`: `{ count }` of the others, to ask before the flag). Branch on the Problem `code` (`TRANSITION_NOT_ALLOWED`,
  `INVALID_TRANSITION`, `TICKET_NOT_RESTORABLE`, ...), never on the text.
- Ticket text search (ADR-0082, agents only): `ticketsSearch` (`POST /v1/tickets/search`): the text `q` (3 to 200 code points, trimmed, NFC) travels in the JSON
  body with the list's filters as JSON values (arrays, booleans; no `sort`, `number` or `zendeskNumber`), `pageSize` 1–50 and the `cursor` it answered; it returns
  `{ items, nextCursor?, degraded, truncated }` (list rows by relevance, at most 200 matches, no total). Show a notice on `degraded` (the text indexes answered: whole
  words only) and on `truncated`. The panel's BFF route is `POST /api/tickets/search`. **The search text never enters a URL, the panel route, the browser history, a
  log or the document title**: the inbox keeps it in page state only (lost on reload), the route keeps the filters; number-shaped input (`IBU-1042`, `zendesk 12345`)
  keeps the exact `?q=` path of `ticketsList`, and a text search shows the table, never the Kanban. The engine setting, for the organization's administrator
  (`TENANT_ADMIN`, `platformAdmin`; page `/platform/search` in both install modes): `ticketSearchEngineRead` / `ticketSearchEngineChoose` (`GET|PUT
  /v1/ticket-search/engine`, `{ engine: 'text' | 'atlas' }`) answer `{ engine, atlas: { available, status } }`; disable the Atlas option ONLY on `available === false`
  (`null` means not known: keep it on offer with a notice); `status` is `missing | building | ready | failed | unknown`; a 409 `SEARCH_ENGINE_UNAVAILABLE` means the
  store has no Atlas Search, and on `failed` choosing Atlas again (Retry) repairs the index.
- A customer client lists its own tickets with `GET /v1/me/tickets` (`myTicketsList`: the same cursor pages, no filters, no status), never with
  `GET /v1/tickets`, which is the agents' (ADR-0035 section 6, ADR-0016).
- What the admin panel's BFF (an agent client, bearer mode) calls first (slice 8a): `meGet` (`GET /v1/me`: `{ kind: 'AGENT' | 'CONTACT', ... }`, branch on `kind`; for an
  agent it is the platform mark, the role per product and the team ids to decide what to show; the API stays the authority) and the identity administration, all for
  `PLATFORM_ADMIN` (a 403 `INSUFFICIENT_ROLE` for anyone else): `agentsList` / `agentsGet` (pages by `nextCursor`, filter `productId`), `agentsRegister`, `agentsLinkIdentity`,
  `agentsGrantRole` / `agentsRevokeRole` (path: agent id and product id), `agentsMarkPlatformAdmin` / `agentsUnmarkPlatformAdmin`, `agentsDeactivate`, and `apiKeysList`,
  `apiKeysCreate`, `apiKeysRevoke`. Commands answer 204 (the SDK function returns `Promise<void>`: refetch the agent); `apiKeysCreate` returns the plaintext `key` ONCE:
  show it to the admin and keep it nowhere (it is never listed again). Branch on the Problem `code` (`SELF_ADMINISTRATION_NOT_ALLOWED`, `IDENTITY_ALREADY_LINKED`,
  `INVALID_AGENT_DATA`, `MEMBERSHIP_NOT_FOUND`, `INVALID_LIST_QUERY`...), never on the text. `authExchange` (servers only) may answer 429 `RATE_LIMITED` with a
  `Retry-After` header (whole seconds): wait that long. Agents and keys never show an e-mail or a secret: do not ask for them.
- The configuration the panel edits (slice 8b): the READS are open to every agent with a role in the product (ADR-0038: a 403 `PRODUCT_ADMINISTRATION_NOT_ALLOWED` for anyone else, the platform admin
  without a membership included; `GET /v1/products/:productId/agents` (`productAgentsList`) gives the colleagues' names: `{ id, displayName, active }`), the WRITES are the `PRODUCT_ADMIN`'s unless said: `productsList` / `productsGet` (platform admins and the members of the product; `customerIdentity` is `null` unless you administer it) / `productsCreate` (platform admin) / `productsConfigureIdentity`; `teamsList` / `teamsGet` /
  `teamsCreate` / `teamsAddMember` / `teamsRemoveMember` / `teamsChangeLevel` (members are agent ids: names come from `productAgentsList`); `statusesRead` (the whole catalog and
  `defaultNewStatusId`) / `statusesAdd` / `statusesRename` / `statusesArchive` / `statusesSetDefault`; `workflowsList` (summaries) / `workflowsRead` (one version in full, by number) /
  `workflowsPublish` (the COMPLETE graph and `basedOnVersion`: 409 `CONCURRENT_MODIFICATION` means refetch) / `workflowsCheckAutomations` (ADR-0144: the rules a draft would stop, asked
  before publishing; like `automationRulesCheckStatus` before saving or enabling a rule, it only warns: a failed check never blocks); `topicsList` (archived ones flagged; each topic has `parentTopicId` and `depth`:
  the topics of a product are a tree of up to three levels, two recommended, ADR-0042) / `topicsAdd` (optional `parentTopicId`) / `topicsRename` / `topicsMove` (`{ parentTopicId }`, `null`
  for a root; 422 `TOPIC_MOVE_CYCLE`, `TOPIC_DEPTH_EXCEEDED`) / `topicsArchive` (409 `TOPIC_HAS_ACTIVE_CHILDREN`) / `topicsRestore` (409 `TOPIC_PARENT_ARCHIVED`); names are unique among
  active siblings (409 `TOPIC_NAME_TAKEN`); `companiesList` / `companiesRead` (any agent with a role) / `companiesCreate` / `companiesRename` (`PUT /v1/companies/:id/name`: same name rules, 409 `COMPANY_NAME_TAKEN`, the same name is a 204 no-op) / `companiesAddDomain` / `companiesRemoveDomain` (`DELETE /v1/companies/:id/domains/:domain`: a domain the company lacks is a 204 no-op, linked contacts stay linked) (platform admins). Adding a domain links the contacts of it WITHOUT a company and their non-closed tickets without company (ADR-0092 §1, §2): the panel says so in the add-domain dialog. Company suggestions (ADR-0092 §3, §6; platform admins only, the panel shows them on `/companies` to `platformAdmin` and never to a `PRODUCT_ADMIN`): `companySuggestionsList` (`GET /v1/company-suggestions`, `includeDismissed` (`'true'` adds the dismissed ones, flagged), `limit`, `cursor`: `{ items: [{ domain, contactCount, dismissed }], nextCursor }`; a page may be short, even empty, while `nextCursor` is set, so follow the cursor, never the page size) / `companySuggestionsDismiss(domain)` / `companySuggestionsRestore(domain)` (204; 404 `COMPANY_SUGGESTION_NOT_FOUND`). A suggestion shows only the domain and the count. Creating from one is `companiesCreate` + `companiesAddDomain` (name proposed from the first label of the domain, editable; the two calls are not atomic, so the panel retries only the domain on the company it already created, `utils/company-suggestions.ts`). `contactsLinkCompany` (`PRODUCT_ADMIN` of a product that knows the contact: a token of the product identified them, or they have a ticket in it)
  links a contact by id (the panel links from a ticket instead, `ticketsLinkCompany`); contacts are read through the directory of ADR-0057 (agents only, members of a product that knows the contact; whoever opened an article of the product is in it too, ADR-0170 §10): `contactDirectoryList` (`GET /v1/contacts`: `productId`, `companyId`, `limit`, `cursor`, never a text), `contactDirectorySearch` (`POST /v1/contacts/search`: the text `q` goes in the JSON body, never in a URL; the panel's BFF route is a POST too) and `contactDirectoryRead` (`GET /v1/contacts/:id`, 404 `CONTACT_NOT_FOUND`); each `Contact` carries `companyId` and `companyName`, and `email` ONLY for members of the help desk team of a product that knows the contact: for specialists, and for a `SUPERVISOR` or `PRODUCT_ADMIN` outside that team, the key is absent (not empty), an address-shaped search answers an empty page, and the UI shows no label or placeholder for the missing e-mail. The history of a contact is `GET /v1/tickets?contactId=`. Never put a search text or an address in a URL, a route, a log or the document title. Commands answer 204 (refetch); branch on the
  Problem `code` (`STATUS_ARCHIVE_NOT_ALLOWED`, `STATUS_REFERENCED_BY_WORKFLOW`, `HELP_DESK_ALREADY_EXISTS`, `TEAM_OWNS_TICKETS`, `SOLVED_TRANSITION_REQUIRES_VALIDATOR`, `REOPEN_STATUS_NOT_REFERENCED`...), never on the text.
- Consumers include product backends in Node, not only frontends (e.g. the iBuilder
  backoffice, ADR-0016). Published to a private package registry with semver; its major
  version follows breaking API changes. The API is versioned in the path (`/v1`), only
  additive changes within a major; clients must tolerate unknown fields and enum values.

## @tasuke/widget (Lit Web Components)
- Customer-facing: create ticket, list my tickets, view thread (PUBLIC + SENT only, enforced
  by the API anyway), reply, attach files.
- Embedded in any product (Vue, React, Angular, plain HTML) as custom elements:
  `<tasuke-new-ticket product-key="...">`.
- Two served files (ADR-0113, ADR-0170 §8): `tasuke-widget.js` (`src/index.ts`) and `tasuke-academy.js` (`src/academy.ts`, only
  `<tasuke-academy>`), so the help button weighs no more on every page. `scripts/bundle.mjs` lists both, and a test fails when the widget's
  carries the academy or the academy's defines another element: the academy's copy lives in `src/i18n/academy-messages.ts`. What both show
  (the article, its reader, the states) is shared from `src/elements/`.
- Configured by `product-key` and a JWT supplied by the host app, signed by its product with
  audience `tasuke-contact` (ADR-0023); the widget asks the host for a fresh one when it expires
  (SDK `getToken`). The API maps the claims to a contact; there is no user directory lookup.
- Styling via CSS custom properties and `::part`; no global CSS leakage (Shadow DOM).
- The customer chooses the size of the text (ADR-0175): write every font size in `rem` (`scaledText` multiplies it when the element is defined) and a
  container query about how much text fits in `em`. Pictures of every view with large text: `WIDGET_SHOTS_TEXT=150` with `E2E_SCREENSHOTS=1`.
- i18n: Spanish default, English available; strings via keys.
- Emits DOM events (`tasuke:ticket-created`) so hosts can react without coupling.
- A file the antivirus could not look into (`UNSCANNABLE`, or `unscannable` in a field) is downloaded only after a question (ADR-0195): `UnscannedDownload` in the
  widget, `UnscannableDownloadDialog` in the panel, where it is a button and never a link. A new place that downloads an attachment goes through them.

## Public pages of the API (survey, field request, certificate, status)
- Plain HTML the API renders (`renderPublicPage`, `apps/api/src/shared/infrastructure/http/public-page.ts`), in the look of ADR-0163. They work
  whole without JavaScript, never show a ticket value or message, and their copy lives beside each page in es and en.
- One script exists (`field-request-page.script.ts`, ADR-0163 §9), only on the form and only when it takes files. The policy allows it by
  its hash, so its text never changes with the page: words and limits travel in `data-settings`. The survey stays without `script-src`.
- The panel draws them in `PublicPagePreview.vue` with `utils/public-page-sample.ts`: change both when a page changes. The page of a
  certificate (ADR-0170 §7, `certificate-page.ts`) is not drawn there, though it takes the same look; it collects nothing.
- A status page (ADR-0173 §8, `status-page.ts` in `apps/api/src/bulletins/infrastructure/http/`) collects nothing either and takes the look of the
  organization. Only the API draws it: «Ver cómo queda» opens that same HTML (`GET /v1/status-pages/:page/preview`), so the panel has no copy to change.
  It may answer at a domain of the installation (`STATUS_PUBLIC_URLS`), where the middleware below turns `/` and `/<ending>` into its route: whatever it
  loads from its own origin needs a way through there too, as its logo has.
- The portal of the academy (ADR-0176, `academy-portal-page*.ts` in `apps/api/src/knowledge/infrastructure/http/`) is a page too: the welcome without
  a script, and `<tasuke-academy layout="cover">` with one, allowed by its hash, once the customer has a session. Only the API draws the welcome: the
  preview in Dojo opens that same HTML (`POST /v1/knowledge/products/:productId/portal/preview`), so the panel has no copy to change. It answers only at the
  domains of the portals, where `customer-address.middleware.ts` gives it its short addresses and lets through what the academy asks for: a new route of
  the academy joins `ACADEMY` there. What the product has to sign, with a page to copy, is in `docs/06-integraciones.md`; `apps/admin/test/dojo-portal.spec.ts`
  runs that very example, so change both when the sign-in changes.
- Every page of the academy has an address (ADR-0188): the element says where the customer is (`place`, `tasuke:place-changed`) and never writes the address,
  which is of the page: the portal's script, or the recipe in the README of the widget. A new page of the menu joins `PAGES` in `academy-place.ts` and
  `MENU_PAGES` in `academy-portal-place.ts`; `test/knowledge-contract-limits.spec.ts` ties the names. What they search for never goes there.
- The sheet of a certificate is drawn three times, and the three change together: by the API (`certificate-sheet.ts` in
  `apps/api/src/knowledge/infrastructure/http/`), by the academy (`packages/widget/src/elements/certificate-sheet.ts`) and by the preview
  of the panel (`components/dojo/CertificatePreview.vue`, with the words of `utils/certificate-sample.ts`).
- A page that has to answer at the address for the customers (`CUSTOMER_PUBLIC_URL`, ADR-0170 §8) joins `PUBLIC` in
  `customer-address.middleware.ts`: anything else is a 404 there. What another site keeps of a link (`og:` tags) never holds personal data.

## apps/admin (Nuxt)
- Lives in the monorepo for now but is an **external consumer**: it may only import
  `@tasuke/sdk` (lint rule), so it can be extracted to its own repo later.
- Acts as a **BFF**: the Nuxt server handles login and an encrypted `httpOnly` session;
  pages call Nuxt server routes, which call the API through the SDK. No tokens in the browser.
- Runs as an SPA (`ssr: false`, ADR-0012): Nitro stays only as the BFF (server routes,
  session, auth middleware); no server-side rendering.
- Scope: the complete agent and admin workspace (ADR-0037): the inbox and tickets, product
  configuration (teams, workflow editor, statuses, topics, SLA, business hours,
  notification rules, delayed-send window, intake sources), canned responses, ticket
  search and history, analytics dashboards, complex cases. No use case may require Slack.
- Tasuke-only (ADR-0015): no company backoffice features (maintenance scripts, sales or
  success KPIs, product data). Those live in a separate app that consumes `@tasuke/sdk` like
  any other client; Tasuke roles and permissions never model them.
- Slack is an optional integration (ADR-0037): keep panel flows consistent with Slack
  actions where Slack is enabled (same use cases, same wording), and never make a flow
  depend on it (new or assigned tickets must also be visible in the panel or by email).
- Permissions come from the API (the user's products/teams/roles); the UI hides what is
  not allowed, but the API is the authority.
- Delayed send in the panel: toast with countdown, Undo and Send now.
- Ticket detail activity (ADR-0067): `TicketActivity` replaces the conversation area with «Conversación»
  (`TicketMessages`), «Historial» (one `ActivityFact` line per entry of `GET /v1/tickets/:id/activity` through the BFF:
  newest first, `{ items, nextCursor }`) and «Todo» (`mergeTimeline` in `utils/ticket-activity.ts`). The selector
  (`ActivityViewSwitch`) sits directly on the activity in `TicketDetail`, after the header, its notices and the escalations (ADR-0098); the view is kept per agent in this browser
  (`tasuke.ticket.activity-view.<agentId>`); copy under `tickets.activity.<TYPE>.summary|detail`. A change of the ticket
  or of an escalation bumps `revision`, which reads the first page again.
- Wide ticket view (ADR-0068): on a wide screen (≥ 80rem) the detail bar offers «Ampliar»/«Reducir» (`canExpand`,
  `expanded`, emits `expand`); the page hides the list (still loaded for previous/next) and `TicketDetail` lays out two
  columns (`.detail__main`: activity switch, activity, composers; `.detail__side`: header, notices, escalations), wrappers
  that are `display: contents` otherwise, so the side panel and the phone keep one column. `utils/ticket-full-view.ts`:
  `full=1` in the address wins, then the agent's choice (`tasuke.ticket.full-view.<agentId>`), then the side panel;
  `queryOf`, previous/next and close keep `full`. A new part of the detail must pick its column.
- Resizable side panels (ADR-0146): a panel that opens beside content gets a `UiResizeHandle` (`name`, `controls`, `min` in rem) inside its
  frame, a grid whose last column is `var(--panel-width, <first width>)`. The handle draws `--panel-width` on that frame, keeps 30rem for the
  content and stores the width per browser (`tasuke.panel-width.<name>`, `utils/panel-width.ts`). Place the content, the handle and the panel
  in their columns explicitly, and show the handle only where the panel is beside the content.
- Queues load as the agent scrolls (ADR-0171): the inbox, the escalations, triage and each kanban column end in `QueueMore` (`list`, the paging state of
  `createTicketListStore`; `scroller` when an element scrolls instead of the window), never in a button. A store's `fetchPage(cursor, rows)` passes `rows` on as
  the `limit`: the 30-second refresh reads every row on screen again. Specs move the scroll with `reach` (`app/test-support/intersection.ts`).
- Three applications (ADR-0170 §8, §9; ADR-0173 §1): Desk, Dojo (`/dojo`) and Shirase (`/shirase`). `utils/applications.ts` says which ones an agent has
  (`applicationsOf`: any Desk role gives the three, only Dojo gives Dojo alone, only Publicador gives Shirase alone) and where each address belongs;
  `usePanelApplication` keeps the open one, and its `detour` takes back who types an address of an application they do not have. A page of Dojo lives
  under `pages/dojo/`, takes its product from `useDojo()` and its menu entry from
  `DOJO_ENTRIES`. Never read `useWorkspace()`'s products there: who only has Dojo has none. The API stays the authority. The configuration that Dojo or
  Shirase uses too is a page of Desk listed for it in `SHARED_SECTIONS` (`utils/navigation.ts`): both menus have it for the same people, and it is read in
  the application that was open (the tab keeps it, and a cookie for the next one). A page that serves only the tickets never goes there.
- Shirase (ADR-0173) is of the organization, not of a product: its pages live under `pages/shirase/`, take their menu entry from `shiraseEntries` (the person decides it: «Monitoreo» is only for who publishes), show no
  product switcher and never read a product in use. Components, groups and who sees them come from `useServiceCatalog` (`utils/service-catalog.ts`).
- Incidents and maintenances of Shirase (ADR-0173 §2): `utils/bulletins.ts` holds the form, the states and who may do what, and `utils/maintenance.ts` the words
  for the hours, always in the zone of whoever reads; `useBulletin` sends each change with the `expectedVersion` it read and reads the bulletin again. On
  `CONCURRENT_MODIFICATION` what was typed stays, and the screen says what saving would lose. `CustomerPreview.vue` draws a bulletin as the widget does, whose
  code the panel cannot import: when `bulletin-view.ts` of the widget changes, change it too.
- In the widget, `bulletin-feed.ts` reads `GET /v1/me/bulletins` (on opening and every minute in sight; a failure is silent) and `bulletin-view.ts` draws it on
  the home, over the request form and in its detail. The API decides what each widget and each company sees, and in what order: never filter nor sort there.
  «Me pasa lo mismo» goes through the feed too (`sayAffected`), so that a list read before it was said never takes it back. What a request is about is the
  `bulletinId` of the form (attribute `bulletin-id`): the box changes it, and only what is ticked on screen is sent. In the panel, how many said it is
  for everybody who reads the bulletin, and who they are only when the API says `canSeeAffected`.
- Connections with a monitoring tool (ADR-0173 §6): the key of one is shown once and lives only in the state of the component that made it, never in an
  address, storage, a log or a title; `utils/monitoring.ts` holds what each tool is told to paste, the same steps as `docs/06-integraciones.md`. The word and
  the services of a signal are somebody else's text. Which components each service affects (§7) comes from `useMonitoredServices`, which reads the table and
  the catalog again after every change, also a refused one.
- The public status pages (ADR-0173 §8) are read and changed with `useStatusPages`; `utils/status-pages.ts` holds their words and checks. Everybody in Shirase
  reads that screen and copies a link, and only the administrator of the organization changes it. Before one is turned on, `TurnOnDialog.vue` names every component
  that becomes public. `zoneWords` says the zone as the page does (`status-page-times.ts` in the API): change both. The domains come from the installation, never
  from the panel: `AddressDialog.vue` only chooses among them, and the API is the one that says whether an address is free.
  Whatever says who sees a bulletin or a component names the page too, so the widgets alone never answer «nobody sees it»: a saved bulletin brings it in
  `statusPages` (`shown`), and what is still being written or changed asks the catalog (`onStatusPage` in `utils/bulletins.ts`, `onPublicPage` in
  `utils/service-catalog.ts`).
- A page of Shirase reads with `useKept` (`composables/useBulletins.ts`) and takes its state from `useKeptPage`: a refresh that fails keeps what was on
  screen and says that it is old, where `useAsyncData` alone would empty it.
- The draft that an alert left (ADR-0173 §6): `utils/bulletin-alerts.ts` says what the tools told, and `utils/prepared-draft.ts` writes a title and a message with
  the same Spanish words as the API's `bulletins/domain/prepared-draft.ts`: change both. Until a person saves it, the API keeps it up to date with each alert, so the
  editor reads it every 30 seconds, takes what changed while nothing was typed and always sends the version of what is on screen, never of the last reading.
  On a phone the same `BulletinEditor` draws it `brief`: each question is an `EditorBlock` whose `look` changes, so a new field says where it goes in both.
- Drafts that are joined (ADR-0173 §6) are discarded with the one that stays in `discarded.into`: they are in no list, and the page of one leads to it, so the
  links of the bell, of Slack and of a signal keep working. Once a person saved or published an incident, what an alert brings to it is only a suggestion.
- Tickets linked to a bulletin (ADR-0173 §5): `utils/bulletin-tickets.ts` holds what the panel asks for of them and `useBulletinTickets` who reads them (a role
  in Desk) and who links them (a help desk); the API decides which ones each agent sees, so the number and the rows may differ, and the difference is said.
  `AffectedCard.vue` is a side card on a wide screen and one folded line above the updates on a narrow one: its dialogs belong to `BulletinView.vue`, because
  the card is drawn again when the width changes and would lose them. They are answered with the one `CommonReplyDialog` (its `bulletin`), a reply for each
  product: `answeredBy` says if the agent is in its help desk. An action of the bulletin never touches a ticket.
- The portal of the academy (ADR-0176) is set up in `PortalPanel.vue` (`components/dojo/portal/`), the same for a product (`/dojo/settings/portal`) and for a
  group (its tab in `/platform/product-groups`). `utils/academy-portal.ts` holds the form, its checks and what is missing to turn it on; the API is the one
  that says so in the end (`ACADEMY_PORTAL_NOT_READY`, `missing`). A form with its preview beside it takes the frame from `BesidePreview.vue`.
  Its look is of its owner, except the background of its header (`headerColor`, ADR-0183): the page hands that one to the academy as `--tasuke-header-bg`, never the widget.
- Articles of Dojo (ADR-0170 §1): `utils/articles.ts` holds the form, its checks and the calls (`articleActions`); `components/dojo/ArticleEditor.vue` owns
  the article from the moment it opens. Every change sends the `version` it read; on `CONCURRENT_MODIFICATION` it reads the latest and keeps what was typed
  beside it, never over it. Who else is editing is a notice renewed every 20 s, never a lock. Topics come from `useDojoTopics`, not from the Desk directory.
- Report dashboards (ADR-0192, `/product/dashboards`): `utils/report-results.ts` turns the result of a card into figures and rows, and `utils/report-draft.ts`
  holds what the editor offers and refuses; `DashboardCard.vue` draws a card in a page and, with `preview`, in the editor. A measure, a grouping or a shape
  that is added goes through both files and the words of both locales. The API decides who sees a card: never hide one here. Where the cards are is only in
  `utils/report-layout.ts` (the cells, what makes room, the sizes) and `assets/css/dashboard-grid.css`, which share their numbers, and the limits are the contract's
  (`REPORT_GRID_COLUMNS`…). `useCardArranging` holds a card by a pointer; `DashboardCanvas.vue` gives the same by the keyboard and by buttons: change the three ways
  together. A place never changes the figures, so nothing is asked again for it (`computedBy`).
- Report dashboards of several products (ADR-0192 §8, `/platform/reports`) are the same components with another address (`useOrganizationReports`, `useStoredDashboard`)
  and other sources: `DraftSources` says what a card may measure and group by in each of the two, so a dimension is offered by its scope, never by an `if` in a page.
  Who sees or builds one depends on a role in every product of its list, and the API says so; administering the organization gives none.
- Reports: a page with a period takes it from `useReportPeriod` (with `UiDateRange`, `open-end="today"`) and its headline figures from
  `components/reports/ReportTiles.vue`, where `null` is «no data», never 0. What needs tickets and articles at once (ADR-0170 §4, «Temas sin
  artículo», `uncoveredTopics`) is joined in the panel from two reads: `knowledge` and `ticketing` never import each other.
- The text of an article is a message's markdown plus tables and callouts (`parseArticleMarkdown` of the SDK). `ArticleText.vue` writes it with the one
  `RichTextEditor`, which takes a surface's own schema, markdown and tools as a `RichTextDialect` (`utils/rich-text-dialect.ts`); `ArticleBody.vue` reads it.
  Both share `assets/css/article-blocks.css`. A new block goes into all of them, never into the editor of the messages.
- «Hazlo ahora» (ADR-0189) is a field of each language of an article (`form.screen`, `ArticleScreenFields.vue`), like its title. The widget draws it only in the portal
  (`academy-screen.ts`), and «Como lo ve el cliente» leaves it out.
- The one video of an article (ADR-0179) is a field of it (`form.video`), never part of its text: `ArticleVideoCard.vue` adds, replaces and removes it on the
  sheet, and `ArticleVideo.vue` shows it wherever an article is read, both between the summary and the text (ADR-0181). The browser converts and sends, the API only signs addresses. `utils/article-video-converter.ts` is the only file that
  names `mediabunny`, and it is imported dynamically once a file is picked; `utils/article-videos.ts` holds the plan of versions, the sending and the states.
  Who plays one is the SDK's `ArticleVideoPlayer` (quality, audio, subtitles, expired addresses, a freeze), which the panel and the widget draw each in its own way: never write
  that logic again. Its bar (`player.controls`: when it is seen, the keys, the whole screen) and the lists of its gear (`player.choices`) are of the SDK too. They are drawn
  twice, alike: `video-controls.ts` in the widget and `ArticleVideoControls.vue` in the panel. Change both. In the browser tests the store is the API's `FakeS3Server` on a port of its own (`test/support/ports.ts`), with real MP4 fixtures.
- What a language has of its own under that video (ADR-0179 §5 to §7): its audio is another video with the same picture (`pictureOf`), which `utils/article-videos.ts`
  sends too; its subtitles are read, checked and corrected with `utils/article-captions.ts`. Subtitles that are kept never change: a correction is other subtitles,
  that the draft names. «Generar» shows only when `captionGenerator` of `GET /v1/knowledge/products` is true, and `useCaptionGeneration` asks for them and waits.
- The image of a course (ADR-0182 §2, ADR-0184): the drawings, their categories and what a course shows (`pictureOfCourse`) are the SDK's `course-drawings`,
  which `CoursePicture.vue` and the widget's `course-picture.ts` each draw. A drawing added later never joins the automatic ones, so no course changes its own.
  A new one is an entry of its category in `packages/sdk/src/course-gallery/`, written with the colours of its family (a fixed one only for what has it in life, as a traffic light), so that both
  variants come from it; its name joins the domain, the contract and the words of the panel (tests tie the four), and never changes once released.
  A route that answers a file joins `BINARY_OPERATIONS` of the SDK, or it is read as text.
- The highlight (ADR-0182 §1) is a colour only of the brand and only for the portal: `AcademyCoverPreview.vue` draws the page of a course of the widget (`academy-course-page.ts`):
  change both.
- Images of an article that move (ADR-0179 §9): the SDK's `isAnimatedWebp` says which ones do; the panel (`ArticleImage.vue`) and the widget
  (`elements/animated-image.ts`) each draw the first frame and the button that pauses it. A button inside a node of the editor needs the `stopEvent` of
  `utils/article-extensions.ts`: without it, a press on its icon selects the node, and the next key takes it away.
- Brand (ADR-0163): `/product/brand` and `/platform/brand` edit the logo, colours and radius that the widget and the public pages share; the
  «Widget» pages edit what only the widget has, plus its overrides of the brand, and the «Páginas públicas» ones (`/product/public-pages`,
  `/platform/public-pages`, beside «Marca») do the same for the satisfaction survey and the missing-fields form. All are `WidgetAppearancePanel`
  (`kind`), framed by `ProductAppearance` / `OrganizationAppearance`, over one draft (`utils/widget-appearance.ts`). Previews resolve with the SDK's
  `resolveWidgetAppearance` and `resolvePublicPages` and their brand levels, never by hand. The API draws the real public pages, with no script:
  when their HTML or fixed words change, change `PublicPagePreview.vue` and `utils/public-page-sample.ts` too.
- «Privacidad» (ADR-0191; `/platform/privacy`, `components/privacy/`) is for who attends the requests about personal data (`privacyOfficer` of `GET /v1/me`), whoever
  administers the organization excluded. Somebody with that permission alone lands there and sees no product switcher nor ticket link. What they search for goes in the body of a
  POST, never in an address, a title or storage. A request to see or take the data (§3) has `DisclosureCard`, `InternalTextsCard` (the internal texts, read one
  ticket at a time, and the extract) and `DataFileCard` in place of the cards of an erasure. What is typed in the extract stays while the page reads again,
  except when somebody marked is not the person after all: then it goes, as the API does with the one that was kept.
- The copies outside (ADR-0191 §7): `utils/external-copies.ts` holds the words of each reason and which ones are tried again, for `ExternalCard.vue` (of a request) and
  `ExpiredCopiesCard.vue` (of the expired tickets, in «Retención de datos», only for the privacy officer). While the count is not known, never say that there is none.
- A ticket whose personal data was erased has `erasedAt`: `ticketTitle` and `ticketCustomer` (`utils/ticket-people.ts`) say its words and `capabilitiesOf` offers nothing. Use them
  wherever a ticket shows its subject or its customer, and never link to its contact: all the erased tickets share it.
- Frozen data (ADR-0191 §5): what the API answers with `contentWithheld` is of nobody, so never draw it: `ticketTitle`, `ticketSubject`, `ticketCustomer` and `contactName`
  (`utils/frozen-data.ts`) say the words, `FrozenNotice.vue` says since when, and a part that would read as empty (the conversation, the fields) is left out or says why.
  With `frozenAt` nothing that changes it is offered, to the privacy officer either, who reads the rest as always.
- Tasu (ADR-0185): a page names the pose of `UiTasu` and never its category, which is the organization's (`usePanelTasu`); a preview of a brand passes `category`. In the
  widget and the academy, `tasuImage` of `state-view.ts` draws it: General is embedded, the others come from the API, and General shows when one does not arrive. A new
  category follows the steps in ADR-0185: its images, `tools/brand/tasu-copies.py`, its name in the contract, the API and the panel.
- What Tasu says (ADR-0190), only in the panel: `utils/tasu-words.ts` and `tasu.<category>` in both locales. A page names the `moment` of `UiState`, never the
  words. No line on an error, a screen the agent may not use, a deadline or an incident.
- «Cambios recientes» (`/changelog`, opened by the version at the foot of the rail): the releases live in
  `app/changelog/releases.ts` (`{ version, date, changes: [{ area, title: { es, en }, text: { es, en } }] }`, newest first), baked into
  the image. `ChangelogChanges` groups the changes of a release by `area`: `desk` (the tickets and all they need: widget, survey, integrations), `dojo`, `shirase`, or
  `general` (the whole panel, or more than one application: brand, people, profile), and shows `general` first, then the applications in that order. Every release adds its entry in plain words (no API, migrations or configuration), with the day of its heading in
  docs/17; `app/changelog/__tests__/releases.spec.ts` fails while a version of docs/17 is missing. `useChangelogNotice` keeps the newest
  release each agent has seen (`tasuke.changelog.seen.<agentId>`): «Nuevo» at the rail's version while the newest one is unseen, and the
  layout's `ChangelogAnnouncement` dialog for the newest release marked `announce: true` (once per agent; an agent who has seen none gets it
  only when it is the newest release; never over `/changelog`). Reserve `announce` for big changes.
- «Retención de datos» (ADR-0191 §6) is one card per decision: `DataRetentionPanel.vue` (every period, hosted or not) and, only in an installation of their own,
  `AttachmentRetentionPanel.vue`. A save sends the whole list of products with a period of their own, so the page waits for the products before it offers the form.
- Code (components, composables, comments) in English; UI copy through i18n keys,
  Spanish first.
- Target **Nuxt ~4.5.1** (`app/` source dir, `server/` for the BFF, `shared/`). Feature
  folder layout, BFF route and session patterns, data-fetching rules, container/presentational
  components, i18n and tests are in
  [references/nuxt-admin.md](references/nuxt-admin.md). The frontend has no business "domain"
  layer: types come from `@tasuke/sdk` and rules stay in the API.
- Tooling and the `@tasuke/sdk`-only import boundary: `monorepo`. Browser flows: `playwright`.
- **Component catalog (development only).** `corepack pnpm --filter admin dev`, sign in, open `/_design` (`pages/_design.vue`, parts in
  `app/components/design/`). It shows the token scales (read from the loaded `assets/css/tokens.css`, so a new token appears by itself; a new
  family needs its prefix in `components/design/tokens.ts`), every `Ui*` component with its variants and states, and the domain pieces
  (triage band, discard stamp, internal note, blocked/conflict). `nuxt.config.ts` (`catalogGate`) removes the page from the routes of every
  mode but `dev`, so `/_design` does not exist in production; `test/design.spec.ts` proves it on the build (no route, no trace in `.output/public`).
  Its copy lives under the `design` namespace of both locales. **Rule: every new Ui component gets a catalog section**: add its id to
  `components/design/sections.ts` and to `SECTIONS` in `test/design.spec.ts`, its `design.sections.<id>.title|text` in es and en, and its specimens
  (every variant and state) in `components/design/DesignUi.vue`. `UiChip` and `UiMenu` have placeholder sections (`DesignPending`) to replace when
  they are built. Pictures: `E2E_SCREENSHOTS=1` writes `design.png` and `design-mobile.png` (`test/screenshots-design.spec.ts`).

## Testing
- SDK: unit tests against a mocked HTTP layer + a contract check against the OpenAPI spec.
- Widget: component tests and Playwright for the create/reply flow (Shadow DOM, events and
  `::part` details in the `playwright` skill).
- Admin: Playwright for critical flows (workflow editor, escalation from panel, reply with undo).
