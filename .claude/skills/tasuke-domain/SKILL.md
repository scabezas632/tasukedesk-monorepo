---
name: tasuke-domain
description: Domain model, invariants and state machines of Tasuke Desk (tickets, messages, escalations, statuses, workflows, delayed replies, contacts, products and teams). Use this skill whenever you touch domain or application code in apps/api, write tests for business rules, name a new concept, or need to know what a term like escalation, status category, delivery status or help desk means — consult it before changing any business rule.
---

# Tasuke Desk domain

Read `references/invariants.md` before changing any rule; it is the checklist of
things that must stay true. Functional detail (in Spanish) is in `docs/`.

## Core concepts

- **Product**: a company product with its own teams, workflow, topics, SLA
  policies (customer SLA plus per-level internal targets), canned responses, intake sources and Slack notification rules.
- **Team**: a concrete group of people; belongs to a product and has a `level` (ADR-0019).
  Level 1 = help desk (`isHelpDesk` is `level === 1`); level 2+ = specialist teams
  (Onboarding, Billing, Technical support at N2; Development at N3). Several teams can share a
  level, except level 1: **each product has exactly one level-1 team** (ADR-0025, see below).
- **Agent**: a person who works tickets. Lives in the `identity` context with linked
  identities, product memberships and the `platformAdmin` flag. Team membership lives on `Team`.
- **Ticket**: the customer-facing case. Owned by the help desk. Has `id`, `number`, `productId`,
  `ownerTeamId`, `assigneeId`, `statusId`, `priority`, `topicId` (optional), `source`,
  a contact snapshot (its company follows a link made from a ticket while the ticket is open, ADR-0041), a workflow version, an optional `subject` (the creator's, rewritable by the owner team through `PUT /v1/tickets/:id/subject`; the `priority` is set the same way through `PUT /v1/tickets/:id/priority`) and an `excerpt` of the first customer
  message (ADR-0039; both personal data under `pii`, never in events or audit, never in a customer view). A ticket in triage has no `productId`/`ownerTeamId`.
  `ownerTeamId` is the level-1 team that owns the customer relationship (ADR-0025); `assigneeId`
  belongs to it. Specialists are not a team of the ticket: they work on escalations.
- **Message**: belongs to a ticket. `visibility: PUBLIC | INTERNAL`.
  Public agent replies have a `deliveryStatus`. An agent's body is `MARKDOWN` of a closed subset (ADR-0087); writing an
  inline image without alt is refused (`IMAGE_ALT_REQUIRED`), but a stored body is never re-checked on read.
- **Escalation** ("derivación"): an internal request from the help desk to a specialist
  team. Separate aggregate, linked to one or more tickets. Specialists never talk to
  the customer.
- **Contact / Company**: resolved by the `ContactResolver` chain. The ticket stores a
  snapshot so history does not change when the contact changes.
- **Workflow**: per product (later per ticket type), versioned; a graph of
  **Statuses** and **Transitions**.
- **ScheduledTask**: time-based work claimed by the scheduler.

## Roles and permissions (ADR-0017)

Tasuke roles cover ticketing only; backoffice roles are never modeled here (ADR-0015).

- **Membership** `{ productId, role }` per agent and product. `ProductRole` is hierarchical:
  `VIEWER` < `AGENT` < `SUPERVISOR` < `PRODUCT_ADMIN`.
  - `VIEWER` («Lector», ADR-0121): reads every ticket of the product, internal notes included,
    and writes nothing: every ticket, escalation or configuration write needs at least `AGENT`.
    Never a team member, never assignable, never sees the contact's e-mail or phone.
  - `AGENT`: see and operate the tickets of their teams, internal notes, transitions allowed
    by workflow conditions, take escalations of their team.
  - `SUPERVISOR`: `AGENT` + see all teams of the product, reassign, receive escalations,
    product analytics.
  - `PRODUCT_ADMIN`: `SUPERVISOR` + configure the product (teams and members, workflow,
    statuses, SLA, canned responses, notification rules).
- **`PLATFORM_ADMIN`**: a flag on the agent, not a product role. Creates products, creates and
  deactivates agents, links identities, grants/revokes product roles, manages identity
  providers and API keys. Without a product membership it cannot read tickets; it works triage only as an agent with a team (ADR-0051).
- **Replying to the customer** requires membership of the ticket's `ownerTeamId` help desk team
  (golden rule 1), whatever the role. Help desk agent vs specialist is decided by team
  membership, never by a role.
- A team member must have a membership (at least `AGENT`) in the team's product.
- Role grants/revokes and `platformAdmin` changes are audited.

Policies, helpers (`roleIn`, `hasAtLeast`) and the role x action test table are in
`auth-and-identity`.

## Ticket identifiers (ADR-0018)

- `id`: UUIDv7 from `IdGenerator`, stored as BSON UUID; used in API paths, references between
  aggregates and events. Never shown to people.
- `number`: `{PREFIX}-{sequence}` (e.g. `IBU-1042`, value object `TicketNumber`), immutable once
  assigned; used by people (search, email subject, Slack thread). The API can look a ticket up by
  number. Never use it as a reference between aggregates.
- Product prefix: 2-5 uppercase letters, set at product creation, unique, immutable. `TRI` is
  reserved for triage and cannot be a product prefix.
- Sequence gaps are expected (the counter is not rolled back when the ticket transaction aborts).
  They are not a bug: never add compensation logic or tests that assert gapless numbers.

## Triage (ADR-0018, ADR-0051)

Normal intake always resolves the product (widget `product-key`, API key, one mailbox per
product). Triage only catches edge cases: email to an address mapped to no product, or addressed
to several product mailboxes (ambiguous). Widget/API requests without a resolvable product are
**rejected**, never triaged.

- A triage ticket has no product, workflow or product status. It uses the fixed system state
  `PENDING_TRIAGE` (category `NEW`, outside any workflow). Its number uses the reserved prefix
  `TRI` (`TRI-57`) and **keeps it forever** after classification.
- `TriageTicket` receives the product and sets `ownerTeamId` to its level-1 team (ADR-0025). The ticket then gets the
  product's default `NEW` status and its current workflow version, and emits `TicketTriaged`.
- The product SLA runs from the ticket's creation time; time in triage counts.
- Who triages (ADR-0051, replacing the `triageTeamId` team of ADR-0018): any active agent of the
  organization who belongs to at least one team, of any product (`TicketAccessPolicy.canWorkTriage`).
  An agent in no team sees no ticket (ADR-0017); the tenant admin works triage only as such an agent.
  They list and read the queue (`/v1/triage`), add internal notes, discard (ADR-0024) and classify
  into any product that takes tickets (`POST /v1/triage/tickets/:id/classification`: idempotent for
  the same product, 409 `TICKET_NOT_IN_TRIAGE` for another, 409 `CONCURRENT_MODIFICATION` for a
  stale `expectedVersion`). Restoring a ticket discarded from triage is not built yet.
- No public reply while in triage (`ReplyToCustomer` needs the ticket's `ownerTeamId`, which a
  triage ticket does not have yet; golden rule 1). Internal notes are allowed for whoever works triage.
- Phase 2: triage channel in Slack (platform setting) and email acknowledgement with the `TRI-`
  number.

## Product bootstrap, priority and topics (ADR-0020)

`CreateProduct` (`PLATFORM_ADMIN`) takes a unique, immutable prefix (2-5 uppercase letters, `TRI`
reserved) and seeds, in one transaction, eight statuses (names are editable, categories are not)
and workflow version 1:

| Category | Seeded status | Role |
|---|---|---|
| `NEW` | Nuevo | Default `NEW` status |
| `OPEN` | En progreso | Sync status `REOPEN`: where a customer message puts a `SOLVED` ticket back (ADR-0035) |
| `OPEN` | Pendiente de comunicar | Sync status when an escalation is resolved (help desk must act, SLA runs) |
| `WAITING_CUSTOMER` | Esperando cliente | |
| `ON_HOLD` | En revisión interna | Sync status when an escalation opens |
| `SOLVED` | Resuelto | |
| `CLOSED` | Cerrado | |
| `OPEN` | Información solicitada | Sync status `INFORMATION_REQUESTED` (ADR-0125): the other side of the window waits for the help desk (SLA runs). Seeded last |

Default transitions: Nuevo → En progreso; En progreso ⇄ Esperando cliente; En progreso ⇄ En
revisión interna; En revisión interna → Pendiente de comunicar; Pendiente de comunicar → En
progreso | Resuelto; En progreso → Resuelto; Resuelto → En progreso (manual reopen; the customer's reopening
is a system transition that uses no edge, ADR-0035); Resuelto → Cerrado (manual in Phase 1; automatic close needs the scheduler and
automations); Información solicitada → En progreso | Resuelto (ADR-0125 §4: an agent takes it out by hand; the system
enters and leaves it without edges). Every move into a `SOLVED` category status carries the "no open escalations"
validator (golden rule 6). The four sync statuses (`INTERNAL_REVIEW`, `PENDING_COMMUNICATION`, `REOPEN`, `INFORMATION_REQUESTED`) are identified by role, not by name, and cannot
be archived while they hold it. A catalog that does not have exactly one active holder of each role, with the `REOPEN` one in category
`OPEN`, does not load (no backfill of catalogs from before ADR-0035: Phase 1 has no data; catalogs from before ADR-0125 get the
`INFORMATION_REQUESTED` holder from migration `2026-11-30-001-information-requested-status`, and the post-rollout task
`products.finish-information-requested-rollout` an hour later fills the ones a previous-release process seeded meanwhile).

How it is modeled (ADR-0027), all in `products`:

- **`StatusCatalog`**: ONE aggregate per product holding all its statuses (its id is the product's), so the rules
  that span statuses hold under one version. Statuses are archived, never deleted; the default `NEW`, a sync-role
  holder and the last active status of a category cannot be archived (`StatusArchiveNotAllowedError.reason`).
  Use cases: `AddStatus`, `RenameStatus`, `ArchiveStatus`, `SetDefaultNewStatus` (`PRODUCT_ADMIN` of the product,
  `ProductConfigurationPolicy`). `ArchiveStatus` also refuses a status the CURRENT workflow version points at
  (`StatusReferencedByWorkflowError`): publish a version without it first (ADR-0027). `StatusCategory` lives in the shared kernel.
- **`Workflow`**: one immutable, insert-only document per published version (`number`, unique per product).
  `PublishWorkflowVersion` takes the whole graph and `basedOnVersion`; transitions join active statuses only, carry
  conditions (`minimumRole`, `assigneeOnly`, `teamIds`) and validators as data, and every way into `SOLVED` must carry
  `NO_OPEN_ESCALATIONS`. Ticketing evaluates them later.
- **`TopicTree`** (ADR-0042, replacing the per-topic aggregate of ADR-0027): ONE aggregate per product holding all its topics
  (its id is the product's, one `topic_trees` document, an index on `topics.id` finds the tree of a topic), so the rules that span
  topics hold under one version: at most `MAX_TOPIC_DEPTH = 3` levels (two recommended: service and problem), a name unique
  among the ACTIVE siblings (same parent; letter case and Unicode form aside; no unique index any more), a move takes its subtree
  and is refused for a cycle or a fourth level (archived descendants count), a topic with active children is not archived
  (`TOPIC_HAS_ACTIVE_CHILDREN`), a restore needs an active parent (`TOPIC_PARENT_ARCHIVED`), an archived topic is not renamed nor
  moved. Topic ids never change. Use cases: `AddTopic` (optional `parentTopicId`), `RenameTopic`, `MoveTopic`, `ArchiveTopic`,
  `RestoreTopic`; each retries its load-decide-save up to three times on a `ConcurrencyError`. Reads answer `parentTopicId` and
  `depth`; a stored tree that is not a tree fails loudly (500), never shown as roots.
- Events carry ids, categories and version numbers, never names.

- **Priority**: fixed const map `LOW`, `NORMAL` (default), `HIGH`, `URGENT`; not configurable per
  product (SLA targets are per priority, ADR-0019).
- **Topic** (`Topic`, `topicId`): a node of the product's topic tree ("Aplicación Mobile › Problema de Login"), optional on
  ticket creation, managed by `PRODUCT_ADMIN`, archived (not deleted) when in use. Any node is a valid topic of a ticket, not
  only a leaf. `ChangeTicketTopic` (`PUT /v1/tickets/:id/topic`, owner-team members like the priority) changes it to another
  ACTIVE topic and never clears it (`null` is 422: a ticket may OPEN without a topic, a change never removes it); the state
  (`CLOSED`/discarded: 409) and the no-op (the same topic, even archived since) come before the availability check; event
  `ticketing.ticket-topic-changed` with ids (`from` null when it had none, `to` always a topic).
  It is **not** a `StatusCategory`; the word "category" is reserved for `StatusCategory`.
- A product accepts tickets only once it has its level-1 team. Until then `OpenTicket` and
  `TriageTicket` into it return a domain error.

## One help desk per product (ADR-0025)

- Each product has **exactly one** level-1 team. `products` enforces it in `CreateTeam` and
  `ChangeTeamLevel`: a second level-1 team returns `Err(HelpDeskAlreadyExistsError)`
  (`HELP_DESK_ALREADY_EXISTS`, 409); a level-1 team that owns tickets cannot change level
  (`TeamOwnsTicketsError`, `TEAM_OWNS_TICKETS`, 409). Both are typed `DomainError`s in a `Result`.
- Every product ticket stores `ownerTeamId` explicitly. `OpenTicket` and `TriageTicket` set it from
  the product's level-1 team through a single application port (`HelpDeskResolver`); it never
  changes afterwards (transferring between help desks is a future use case).
- Policies (`CanReplyToCustomerPolicy`, discard/restore, ticket reads) check membership of the
  ticket's `ownerTeamId`. They never look up "the product's help desk".
- Future, **not implemented**: several level-1 teams per product (country, language, segment).
  It would only mean relaxing the `products` invariant and routing per intake source (widget key,
  API key, mailbox could carry a target level-1 team). Do not build any of it now.

## Discarding tickets (ADR-0024)

`DiscardTicket` (any channel) needs a reason `SPAM | AUTOMATED | NOT_SUPPORT` and is allowed only
for (a) a `PENDING_TRIAGE` ticket, by any agent with a team (ADR-0051), or (b) a product
ticket whose status category is `NEW` and that never had a public agent reply in any delivery state
(cancelled ones count), by members of the ticket's `ownerTeamId` with at least `AGENT` in the product.

- The ticket moves to the terminal system state `DISCARDED` (outside workflows, like
  `PENDING_TRIAGE`; it has no `StatusCategory`, so SLA, analytics and automations skip it
  explicitly). No replies, transitions or escalations while discarded.
- Never deleted; the customer is **not** notified; excluded from SLA and support metrics (counted
  separately by reason); emits `TicketDiscarded` (actor, reason, previous state), which is audited.
- `RestoreDiscardedTicket`: same roles, within 30 days (from the `Clock`), back to the previous
  state (`PENDING_TRIAGE`, or the `NEW` status it had; the product default if that was archived).
  Emits `TicketRestored`. The SLA still counts from creation.
- A discarded ticket loses its personal data after 90 days (`DataRetention`, ADR-0191 §6). Sender
  blocklists are out of scope. A customer message on a `DISCARDED` ticket: widget and API get 409 `CONVERSATION_CLOSED` and nothing is
  stored (ADR-0035 section 3); the email variant (stored, no reopening, one system notice for `NOT_SUPPORT`) is Phase 2.

## Erasing a person (ADR-0191)

- **Who**: only the «Responsable de privacidad» (`Agent.privacyOfficer`, `PrivacyPolicy`), a permission of the organization that no role includes, that nobody
  gives themselves and that a personal access token never carries. It opens no inbox and no ticket.
- **What**: what is personal goes and what is statistical stays. The contact is deleted. A ticket they opened loses every text, file, field and its company, and keeps number,
  product, topic, status, priority, dates, team, agent, SLA times and the survey rating. `Ticket.erasedAt` closes it for good, whatever its status: every command on a ticket
  refuses it (`TICKET_NOT_MODIFIABLE`, `ERASED`). All of them point to the one `ERASED_PERSON`: never group, link or search by that contact.
- **When**: an open ticket of theirs blocks it. It is confirmed by typing the number of the request, starts 24 hours later, and until then it can be cancelled.
- **Copies**: a split, a follow-up, a move and an internal request repeat texts: a new way of copying a ticket must leave a link the erasure can follow. A copy with another contact (the follow-up that somebody in copy opened) is that person's: it is never erased, only cleaned (`continuedByOthers`).
- **Outside** (§7): when the erasure ends, Slack, Linear and Gmail are cleaned by a task for each copy (`ExternalRemoval`), which a failure never undoes. Who confirms
  chooses whether the issues of Linear are emptied or deleted (`issues`); the tickets that expire are emptied. What cannot be removed is for a person, with a reason
  (`RemovalStop`), and the request is not closed until then. Who erased it there says so only of what they saw: never while another is on its way. What is left of an expired ticket has no request: `ListExpiredCopies`.
- **Coming back**: whatever brings old data in (a restored backup, the Zendesk import, an e-mail read again) asks the register of erasures first.

## Giving a person their data (ADR-0191 §3)

- **Who**: the «Responsable de privacidad» alone, for a request of kind `ACCESS` or `PORTABILITY`, once the identity is checked and the person is marked.
- **What goes**: a ZIP (a page, a JSON, the attachments) with what the person already reads of the tickets they opened, only what they wrote in the tickets of
  others (never what they quoted or forwarded), and what each context keeps of them. A ticket they were only in copy of is not told.
- **What never goes**: an internal text (golden rule 2): notes, escalations, the team's subject, hidden fields, tags and internal requests, which are counted with the
  ticket they were born from. The officer reads them and writes the extract, and the file says how many were left out.
- **Other people** are replaced in the texts, ticket by ticket, with the names and addresses of who took part in that one. Attachments are not read.
- **Life of the file**: a task prepares it; a task may come twice, even at once, so each one that begins
  (`fileAttempted`) has a content of its own in the store, and the file is the one of who ends first. It fails when nobody ended it in
  6 hours, and goes after 7 days, when another takes its place or when the request closes. Changing the marks or the extract discards it; taking somebody out of the
  marks also erases the extract.

## Freezing and correcting the data of a person (ADR-0191 §5)

- **Frozen** (`frozenAt` on `Contact` and on every `Ticket` they opened, with the internal requests born from it): the data are kept and nobody uses them. Every command
  refuses the ticket, whatever its status (`TICKET_NOT_MODIFIABLE`, `FROZEN`), and what the person writes to it opens a follow-up, as for a `CLOSED` one.
- **Who reads it**: only the «Responsable de privacidad», and only where their role already let them (`isWithheldFrom`, `shared/kernel/frozen-data.ts`). Erasing empties the
  data and freezing keeps them, so **every new read of a ticket, an escalation or a contact asks it** and answers `frozenAt` and `contentWithheld`, and no filter finds a
  frozen ticket by what it withholds. The person still reads their own.
- **Every new exit or use asks it too**: Slack, Linear, an assistant, automations and their trial, notices, surveys, reports, periods. The officer is one in the panel
  alone: whoever builds an actor for Slack, an assistant or a task passes it through `outsideThePanel`.
- **What changes something of the ticket without calling the `Ticket`** (a reply, an attachment, the company of its contact) asks `frozen` by itself.
- **Open tickets** go on only when the person accepts it. Those, and the ones opened later, carry `freezesAtEnd` and are frozen in the same change that ends them.
- **Correcting** changes the name or the address of a contact and the copy in each ticket, ended and frozen ones too, never the messages. A new copy of either joins
  `TicketCorrector`. Nobody is merged: the address of another contact is refused.

## Ticketing core, slice 7a (ADR-0034)

Implemented in `ticketing` (no outbound customer reply: `ReplyToCustomer` is Phase 2):

- **`Ticket`** (`ticketing/domain/ticket.ts`): product tickets only in this slice. `TicketState` is `PRODUCT { statusId,
  workflowVersion }`, `PENDING_TRIAGE` or `DISCARDED`; the two system states are modelled and nothing reaches them yet. It stores
  `contact` = `{ companyId, pii: { displayName, email } }` (docs/03 snapshot; personal data, never in an event, a log, the audit trail
  or an API response) and counts messages of both visibilities. It does not know status categories: the use case reads the category
  of its status (`StatusDirectory`) and hands it to `acceptMessage` / `assign`, which refuse `CLOSED` and `DISCARDED`.
- **`Message`**: its own aggregate (`messages` collection), three factories only (customer message, opening message, internal note),
  body under `pii.body`, at most 20000 characters. Never edited.
- **Use cases**: `OpenTicket` (customer = `WEB`, API key with `tickets:create` = `API`; idempotent by
  `{ productId, source, externalId }`; contact resolved and number reserved BEFORE the transaction), `AddCustomerMessage`,
  `AddInternalNote`, `AssignTicket`, query `GetTicket` (customer view: PUBLIC messages only; agent view: everything, no address).
- **`TicketAccessPolicy`**: who sees a ticket (owning contact in the token's product, `AGENT` of `ownerTeamId`, `SUPERVISOR`+ of the
  product) and who may assign. Not visible = `TicketNotFoundError` (404); visible but not allowed = 403.
- **Ports to other contexts** (`ticketing/application/ports`), implemented by the provider context and bound in its module:
  `ProductIntakeDirectory`, `TopicDirectory`, `StatusDirectory`, `TeamDirectory` (products), `ContactDirectory` (contacts). Products
  asks ticketing `TeamTicketOwnershipReader` back (`TicketStoreModule`, like `AgentStoreModule`, avoids a module cycle).
- **HTTP**: `POST /v1/tickets`, `GET /v1/tickets/:id`, `POST /v1/tickets/:id/messages`, `POST /v1/tickets/:id/notes`. Where two kinds
  of caller share a route the header that is present picks the guard (`intake-guards.ts`): `X-API-Key`, `product-key`, else an agent token.
- Built in slice 7c (ADR-0035, see below): reopening a `SOLVED` ticket, the follow-up of a `CLOSED` one, `CONVERSATION_CLOSED` on a
  `DISCARDED` one, `SplitTicket` and the customer's own ticket list.
- Left for later slices: `companyScope`, text search and the Slack inbox (triage: SP-9, ADR-0051).

## Transitions, discard and listings, slice 7b

- **`Ticket.transitionTo(move, ctx)`** changes status inside the ticket's own workflow version (a ticket keeps its version) and
  records `ticketing.ticket-status-changed`. The product ticket stores the **category** of its status (`statusCategory`,
  denormalized) next to `statusId`: listings and rules read the category, never a status name (golden rule 5).
- **`TransitionTicket`**: sees the ticket (404 otherwise), loads the workflow version of the ticket (`WorkflowDirectory`), finds the
  edge (`INVALID_TRANSITION`: `NOT_IN_WORKFLOW`, `STATUS_ARCHIVED`), checks the conditions with `TicketAccessPolicy.canTransition`
  (`TRANSITION_NOT_ALLOWED`; `minimumRole`, `assigneeOnly` and `teamIds` ALL hold, no role skips one) and runs the validators
  (`NO_OPEN_ESCALATIONS` through `OpenEscalationsReader`, `TRANSITION_VALIDATION_FAILED`; golden rule 6). A `CLOSED`, discarded or
  triage ticket does not move (`TICKET_NOT_MODIFIABLE`). Post-actions do not exist yet.
- **`DiscardTicket` / `RestoreDiscardedTicket`** (ADR-0024) for product tickets: reason `SPAM | AUTOMATED | NOT_SUPPORT`; only in a
  `NEW` category status with no public agent message (`TICKET_NOT_DISCARDABLE`: `NOT_NEW`, `HAS_PUBLIC_REPLY`, `ALREADY_DISCARDED`,
  `PENDING_TRIAGE`); members of the ticket's `ownerTeamId` (`TICKET_DISCARD_NOT_ALLOWED` for the ones who see it and may not). The
  ticket keeps a `discard` record (`reason`, `discardedAt`, previous place; `null`, never absent). Restore is allowed up to 30 days
  after the discard (the 30th day counts, `TICKET_NOT_RESTORABLE`: `NOT_DISCARDED`, `WINDOW_EXPIRED`), back to the status it had, or
  the product's default `NEW` on the current workflow version when that status was archived meanwhile (ADR-0027).
- **`ListTickets`** (`GET /v1/tickets`): the visibility of `GetTicket` expressed as data (`TicketVisibilityScope`), applied inside
  the query and checked against `TicketAccessPolicy.viewerOf` by a parity test; discarded tickets are left out. Filters: product,
  owner team, status category (never a status name), assignee (`me`, `unassigned` or an id). Keyset pagination (sort `newest` by default, `oldest`, `priority` = URGENT first via the stored `priorityRank`, `triage` = the same rank and then the OLDEST last activity first (the longest wait; the inbox of the panel opens by it; its cursor carries the last activity, which a message moves, so `priority` and `triage` pages are not a snapshot); one cursor per sort, a cursor of another sort is a 422; filters also by exact `number`, `priority`, `topicId` (with `topicScope=subtree` also its subtopics, on the current tree; without it only that topic), `companyId` (the company in each ticket's snapshot) and `contactId` (the customer's history; ADR-0032 updated); `discarded=true` lists discarded tickets with `discard {reason, discardedAt}`) on `(createdAt, _id)` with an opaque unsigned cursor, 25 per page (1 to 100), one row
  more than asked to know if there is a next page. Whoever has no scope gets `TICKET_LIST_NOT_ALLOWED`; a bad filter, size or cursor
  is `INVALID_TICKET_QUERY` naming the field only.
- **HTTP**: `GET /v1/tickets`, `PUT /v1/tickets/:id/assignee`, `POST /v1/tickets/:id/transitions`, `POST /v1/tickets/:id/discard`,
  `POST /v1/tickets/:id/restore`. Events carry ids and codes only (no reason text, no contact, no ticket number).

## Reopen, follow-up, split and my tickets, slice 7c (ADR-0035)

- **Sync role `REOPEN`** (`products`): the seed gives it to "En progreso". `StatusCatalog.reopenStatusId()` finds it; `StatusDirectory.reopenStatusOf`
  and `WorkflowDirectory.referencesStatus` are the ports ticketing asks. `Workflow.publish` refuses a version that does not reference that status as
  the origin or the target of a transition (`REOPEN_STATUS_NOT_REFERENCED`, 422); a version published before the rule still reopens, and is reported.
- **`Ticket.reopen`** (`SOLVED` to `OPEN`, system transition: no edge, condition or validator; assignee, owner team and workflow version stay) records
  `ticketing.ticket-reopened` with actor `SYSTEM` (reason `customer-message`) and the id of the message that caused it. Only a `SOLVED` ticket reopens.
- **`AddCustomerMessage`**: `SOLVED` adds the message and reopens in the same transaction; `CLOSED` goes to the LAST ticket of the follow-up chain (open:
  add there, `SOLVED` there: reopen; `CLOSED` or none: a new ticket, `origin: FOLLOW_UP`, number of its own, the CURRENT level-1 team, the default `NEW` status
  on the current workflow version, the message as its first one; a product that takes no tickets refuses it before a number is spent); `DISCARDED` (or a chain
  ending in one) is `ConversationClosedError` (409 `CONVERSATION_CLOSED`, a fixed text, nothing stored, nothing said of the discard). It answers the ticket that
  received the message (`CustomerMessageCreated { id, ticketId }`). The follow-up of a ticket is unique (partial unique index on `origin`): the loser of a
  race is rolled back and reads the winner in a new transaction (3 attempts).
- **`Ticket.origin`**: `null`, `{ kind: FOLLOW_UP, ticketId }` or `{ kind: SPLIT, ticketId, messageId }`; `ticket-opened` carries `originKind`,
  `originTicketId` and `originMessageId` (flat, null when none; `originKind` is in the audit allowlist as a closed set).
- **`SplitTicket`** (`POST /v1/tickets/:id/messages/:messageId/split`): whoever may add an internal note; one PUBLIC customer message becomes a new ticket
  (`origin: SPLIT`, copy of the body, the original untouched and silent); idempotent per (ticket, message) by a partial unique index (201 then 200). Errors:
  `SPLIT_NOT_ALLOWED` 403 (the customer), `MESSAGE_NOT_FOUND` 404, `MESSAGE_NOT_SPLITTABLE` 422 (internal note, not the customer's), a discarded ticket 409.
- **`ListMyTickets`** (`GET /v1/me/tickets`, "mis tickets"): a route of its own so that `GET /v1/tickets` keeps the agents' `TicketList` (ADR-0016: no `oneOf`, no
  `viewer`). Customers only (`ContactAuthGuard`; an agent token, a key or nothing is 401; the use case also refuses anyone else). Own tickets in the token's
  product, scope in the query (index `{ contactId, productId, createdAt, _id }`), rows of `id`, `number`, `createdAt`, `origin` (kind and ticket) as
  `CustomerTicketList`; no status (C14), no messages; no filters (the query is strict, so one is a 422); discarded tickets are not listed. The page size and the
  cursor are validated by the same `pageOf` as the agents' list. SDK: `myTicketsList`.

## Status categories

Custom statuses always map to one fixed category:

| Category | Meaning | SLA clock |
|---|---|---|
| `NEW` | Created, untouched | Running |
| `OPEN` | Being worked on | Running |
| `WAITING_CUSTOMER` | Waiting for the customer | Paused |
| `ON_HOLD` | Waiting for third parties / internal | Paused (configurable) |
| `SOLVED` | Solved, can be reopened | Stopped |
| `CLOSED` | Terminal, immutable | Stopped |

Transitions have **conditions** (who may run them), **validators** (what must be true)
and **post-actions** (what happens after). Implement conditions and validators as
composable Specifications. The ticket stores the workflow version it runs on.

## Escalation state machine

```
PENDING ──take──▶ IN_PROGRESS ──resolve(note)──▶ RESOLVED
   │                 │    ▲
   │                 │    └──information provided──┐
   │                 └──request information──▶ AWAITING_INFORMATION
   ├──redirect(team, reason)──▶ PENDING (new team; same level: level clock restarts,
   │                              other level: that level's targets apply; total time kept)
   └──return(reason)──▶ RETURNED (back to help desk, destination unknown)
```

Redirect and return are also allowed from `IN_PROGRESS`.

ADR-0071: who holds the current leg can be **assigned** (`AssignEscalation`, also a reassignment) and **released**
(`ReleaseEscalation`), always on the same leg. Assign from `PENDING` → `IN_PROGRESS` (meets the time to take; assigning it
to oneself is taking it, event `escalation-taken`); from `IN_PROGRESS`/`AWAITING_INFORMATION` it changes the holder only
(event `escalation-assigned` with `agentId` and `previousAgentId`; `takenAt` and the clocks unchanged). Release: held
`IN_PROGRESS` → `PENDING`, held `AWAITING_INFORMATION` stays without holder (the answer then gives `PENDING`); event
`escalation-released` with `releasedBy` (`null` for the system's release of ADR-0065). Who: any active member of the
target team or a `SUPERVISOR`+ of the product (`EscalationPolicy.canAssign`/`canRelease`), never the help desk for being
it. The assignee is always an active member of the current team with a role in the product (`ASSIGNEE_NOT_IN_TEAM`).
Slack only takes («Tomar»); assigning and releasing are the panel's.

- Redirect is a change **within the same escalation**; history is preserved.
- After the max redirects (2 per escalation in the pilot, ADR-0055 §3), a further redirect is
  refused and the escalation can only be resolved or returned. There is no "escalate to a
  supervisor" path in the pilot.
- Actors (ADR-0055 §1): any active member of the target team may take, request information,
  redirect or return; only the agent who took it, or a target-team member with `SUPERVISOR` or
  higher, may resolve. The ticket's help desk (`ownerTeamId`) escalates and answers information
  requests (`ProvideEscalationInformation`).
- Resolving requires a resolution note (validator).
- Linked tickets (ADR-0066): the owner help desk links tickets of the same product and help desk to an
  open escalation (up to 50) and unlinks any but the origin ticket. Each linked ticket behaves as
  escalated (window, `INTERNAL_REVIEW` sync, ADR-0053 notice, golden rule 6); unlinking is like the
  escalation closing unresolved for that ticket. Level targets follow the linked ticket with the
  strictest resolution target. The target team gets 404 on link/unlink (the ticket lookup uses the
  escalate "sees" rule).
- Escalations (create and redirect) can only target teams of level >= 2; the escalation
  snapshots the level it is at.

## SLA targets by level (ADR-0019, implemented in Phase 4)

- **N1**: the ticket's customer SLA (first response, resolution), counted from ticket creation
  (ADR-0018), paused by status category (`WAITING_CUSTOMER`; `ON_HOLD` configurable).
- **N2+**: per product x level x priority, two internal `LevelTarget`s on the escalation: time to
  take (`PENDING -> IN_PROGRESS`) and time to resolve (-> `RESOLVED`). They run from the moment the
  escalation reaches that level; the clock is paused in `AWAITING_INFORMATION`.
- Redirect to a team of the same level restarts that level's clock; redirect to another level
  applies the new level's targets from then on. Total elapsed time is always kept for reporting.
- All clocks use the product's business hours and holidays. Reports show compliance per level and
  the customer SLA.
- No per-team targets. Possible future: optional per-team override on top of the level target.
  Do not add it until a team really needs it.
- `PRODUCT_ADMIN` sets team levels and level targets.

Ticket synchronization (via events, eventual consistency):

| Escalation event | Effect on linked tickets |
|---|---|
| `EscalationOpened` | First open escalation of the ticket: move to the `INTERNAL_REVIEW` role status; otherwise no move |
| `InformationRequested` | Alert the help desk owner; turn (ADR-0125 §3): `INTERNAL_REVIEW` → `INFORMATION_REQUESTED` role status |
| `InformationProvided` | Turn: back to `INTERNAL_REVIEW` when no item of the window waits for the help desk any more |
| `EscalationResolved` | If it was the last open one: move to the `PENDING_COMMUNICATION` role status |
| `EscalationReturned` | Terminal `RETURNED`, with reason. If it was the last open one: move to the `PENDING_COMMUNICATION` role status when any escalation of that window was resolved, else to the `REOPEN` role status |

Per ADR-0055 §5 and ADR-0125 §2, the ticket's **window** counts its open escalations (`PENDING`, `IN_PROGRESS`,
`AWAITING_INFORMATION`) and its open dependencies (internal requests, ADR-0110: dependent ticket not `SOLVED`, `CLOSED` or
`DISCARDED`), computed once in `EscalationWindow` for `SyncTicketWithEscalations` and `TrackTicketDependency`. The first open
item moves the ticket to the `INTERNAL_REVIEW` role status; the last one closing moves it to `PENDING_COMMUNICATION` when an
escalation of the window was resolved or a dependent ticket ended `SOLVED`/`CLOSED`, else to `REOPEN`; closing one that is
not the last does not move it. While the window is open the **turn** (ADR-0125 §3) is recomputed over the whole window: any
escalation in `AWAITING_INFORMATION` or dependent ticket in `WAITING_CUSTOMER` → `INFORMATION_REQUESTED`, none → back to
`INTERNAL_REVIEW`, each move only from the other role's status (an agent's move is never overridden); a new window whose first
item already waits opens straight in `INFORMATION_REQUESTED`. The ADR-0053 customer notice («Aviso al derivar»,
`ticketing.escalation-window-opened`) fires for escalations only, never for dependencies. No move from `SOLVED`, `CLOSED`
or `DISCARDED`, never into `SOLVED`. These are `SYSTEM` transitions (like the ADR-0035 reopen): no workflow edges,
conditions or validators; if the ticket's workflow version lacks the transition, move anyway and
log a warning with ids only. Statuses are looked up by role, never by name. The customer keeps
seeing "In progress" (ADR-0053 §7, ADR-0043).

## Customer reply delivery

```
SCHEDULED ──(window elapses, scheduler claims)──▶ SENDING ──▶ SENT
    │                                                 └─────▶ FAILED
    └──(author cancels)──▶ CANCELLED
```

- `ReplyToCustomer` creates the message as `SCHEDULED` with `sendAt = now + window`
  (window per product, `0` disables it).
- Only the author can cancel, only while `SCHEDULED`.
- Cancel and send race on the same atomic conditional update; the loser does nothing.
- All side effects run on `ReplyDelivered`. Customer views show only `SENT` messages.

## Contact resolution chain

1. System user identified by the product-signed customer token (`iss` + `sub` mapped from the
   claims, ADR-0023). There is no user directory lookup.
2. Known contact by email.
3. Email domain → company (free providers like gmail/hotmail/outlook are excluded).
4. Fallback: contact without company, linkable later by an agent.

Implemented in `contacts` (ADR-0032): `ResolveContact` runs the chain and answers `{ contactId, companyId, created }`.
`Company` and `Contact` are global (not per product); a contact is unique by normalized e-mail and by `(productId,
externalUserId)`, a company by name and by domain (partial unique indexes; the loser of a race is re-resolved). Only token
claims update a contact, a token never takes another contact's address, and a `company` claim only names an existing
company. Events carry ids only; personal data lives under `pii` and the external user ids so that an erasure finds
it (ADR-0191). `CreateCompany`/`RenameCompany`/`AddCompanyDomain`/`RemoveCompanyDomain`: `PLATFORM_ADMIN` (renaming and removing are idempotent: the same name or a domain the company lacks writes nothing; a removed domain frees it and leaves linked contacts linked); `LinkContactToCompany`: `PRODUCT_ADMIN` of a
product that knows the contact (a token of the product identified them, or they have a ticket in it; an article they opened puts them only in the directory of contacts, ADR-0170 §10). From a ticket, `LinkTicketCustomerToCompany` (ADR-0041, ticketing, through the `ContactCompanyLinker` port) links the customer and updates the company in that ticket's snapshot and, on request, in the customer's other open tickets, in one transaction (event `ticketing.ticket-company-changed`, ids only). A product's customer identity (issuer, key set URL, algorithms) is set by
`ConfigureCustomerIdentity` (`PRODUCT_ADMIN`).

## Glossary (ES → code)

| Spanish (docs) | Code |
|---|---|
| Ticket | `Ticket` |
| Etiqueta | `Tag` (per-product `TagCatalog`, archived never deleted; `Ticket.tagIds`; company tags per company and product; internal only, ADR-0091) |
| Mensaje / respuesta / nota interna | `Message` (`PUBLIC` / `INTERNAL`) |
| Mesa de ayuda | help desk (`Team.level === 1`, `Team.isHelpDesk`; one per product, ADR-0025) |
| Equipo dueño del ticket | `Ticket.ownerTeamId` (level-1 team, ADR-0025) |
| Equipo especialista | specialist team (`Team.level >= 2`) |
| Nivel (de equipo) | `Team.level` |
| Meta interna por nivel (antes "SLA interno de equipo", OLA) | `LevelTarget` |
| Rol de producto | `ProductRole` (`VIEWER`, `AGENT`, `SUPERVISOR`, `PRODUCT_ADMIN`) |
| Membresía (de producto) | `Membership` (`{ productId, role }`) |
| Administrador de plataforma | `PLATFORM_ADMIN` (`Agent.platformAdmin`) |
| Derivación | `Escalation` |
| Derivar | `EscalateTicket` |
| Redirigir derivación | `RedirectEscalation` |
| Asignar derivación (y reasignar) | `AssignEscalation` |
| Soltar derivación | `ReleaseEscalation` |
| Devolver a mesa de ayuda | `ReturnEscalation` |
| Solicitar información | `RequestInformation` |
| Respuesta rápida | `CannedResponse` |
| Estado / categoría de estado | `Status` / `StatusCategory` |
| Categoría (tema) de ticket | `Topic` (`topicId`), a node of the `TopicTree` of the product (ADR-0042) |
| Prioridad | `priority` (`LOW`, `NORMAL`, `HIGH`, `URGENT`) |
| Transición | `Transition` |
| Fuente de ingreso | `TicketSource` (`WEB`, `EMAIL`, `API`) |
| Envío diferido | delayed delivery (`DeliveryStatus`) |
| Tarea programada | `ScheduledTask` |
| Cola de triage | `PENDING_TRIAGE` (system state, ticket without product) |
| Clasificar ticket de triage | `TriageTicket` (event `TicketTriaged`) |
| Descartar ticket / restaurar | `DiscardTicket` (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`; event `TicketDiscarded`) / `RestoreDiscardedTicket` (`TicketRestored`) |
| Ticket descartado | `DISCARDED` (terminal system state) |
| Solicitud sobre datos personales / responsable de privacidad | `PersonalDataRequest` (`PRI-12`) / `Agent.privacyOfficer` |
| Eliminar los datos de una persona / registro de eliminaciones | erasure (`ErasureRun`) / `ErasureRegister` |
| Quién atiende triage | any agent with a team (`TicketAccessPolicy.canWorkTriage`, ADR-0051) |
| Número de ticket | `TicketNumber` (`{PREFIX}-{sequence}`, `TRI` reserved) |
