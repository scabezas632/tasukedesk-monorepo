# Invariants checklist

Each invariant must have at least one test. When changing a rule, update this file,
the tests and `docs/` in the same PR.

## Customer communication
- [ ] Only `ReplyToCustomer` can use the outbound customer port.
- [ ] `ReplyToCustomer` requires the actor to belong to the ticket's `ownerTeamId` (the help desk
      team that owns it), never to "the product's help desk" looked up at call time. Specialists get
      `ReplyNotAllowedError` from every channel.
- [ ] `INTERNAL` messages are never sent to customers nor shown in customer-facing queries.
- [ ] Customer-facing queries return only `PUBLIC` messages with `deliveryStatus = SENT`
      (or customer-authored messages).
- [ ] Nothing is posted to Slack channels flagged `external` except public-safe summaries.

## Delayed delivery
- [ ] Replies are created as `SCHEDULED` unless the product window is 0.
- [ ] Only the author may cancel; only while `SCHEDULED`.
- [ ] Cancel and send use the same conditional update; exactly one wins.
- [ ] Status change, SLA first response and notifications happen only on `ReplyDelivered`.
- [ ] Edits/deletes of the source Slack message after sending do not change the sent message.

## Product bootstrap (ADR-0020)
- [ ] `CreateProduct` seeds eight statuses (one per category plus "Pendiente de comunicar" and "Información solicitada" in `OPEN`),
      the default `NEW` status and workflow version 1, in one transaction.
- [ ] The default workflow has exactly the transitions listed in `tasuke-domain`; every move into
      `SOLVED` carries the open-escalations validator.
- [ ] The sync statuses (internal review, pending communication, reopen, information requested) exist and cannot be archived
      while they hold that role.
- [ ] A product without a level-1 team rejects `OpenTicket` and `TriageTicket` with a domain error.
- [ ] The statuses of a product are one aggregate (`StatusCatalog`, its id is the product's): two admins
      archiving the last two statuses of a category cannot both succeed (version conflict).
- [ ] Workflow versions are immutable and insert-only; publishing needs the version it was edited from
      (`basedOnVersion`) and a version number is published once per product (unique index).
- [ ] A transition joins two ACTIVE statuses of the product, and every transition into a `SOLVED`
      category status carries `NO_OPEN_ESCALATIONS` (the workflow refuses to exist without it).
- [ ] Two active statuses of a product never share a name, and two ACTIVE SIBLING topics (same parent in the product's
      `TopicTree`, ADR-0042) never do either, letter case and Unicode form aside; an archived one frees its name. Names never
      appear in events, logs or the audit trail.
- [ ] A topic tree has at most three levels, no cycle, no active topic under an archived parent; a move takes the subtree;
      a topic with active children is not archived; topic ids never change (tickets keep `topicId`).

## One help desk per product (ADR-0025)
- [ ] A product has at most one level-1 team: `CreateTeam` with level 1 and `ChangeTeamLevel` to 1
      return `Err(HelpDeskAlreadyExistsError)` when the product already has one.
- [ ] A level-1 team that owns tickets cannot change level (`TeamOwnsTicketsError`).
- [ ] Every product ticket has `ownerTeamId`, set by `OpenTicket` or `TriageTicket` to a level-1
      team of the ticket's product, and it never changes afterwards; triage tickets have none.
- [ ] `assigneeId` always belongs to `ownerTeamId`.
- [ ] Reply, discard/restore and ticket-read policies check membership of the ticket's `ownerTeamId`;
      none of them queries the product's teams.
- [ ] Priority is one of `LOW`, `NORMAL` (default), `HIGH`, `URGENT`; anything else is rejected.
- [ ] `topicId` is optional on opening, belongs to the ticket's product (any active node of its tree), and a topic in use
      is archived, not deleted. `ChangeTicketTopic` never clears it.

## Tickets and workflow
- [ ] Every status belongs to exactly one `StatusCategory`.
- [ ] Each product has at least one status per category and a default `NEW` status.
- [ ] Statuses in use cannot be deleted, only archived (migration required).
- [ ] Transitions not present in the ticket's workflow version are rejected.
- [ ] A ticket with open escalations cannot move to a `SOLVED` category status.
- [ ] `CLOSED` tickets are immutable (a new customer message opens a follow-up ticket).
- [ ] Only email without a resolvable product (unmapped or multi-product recipients) goes to
      `PENDING_TRIAGE`; widget and API requests without a resolvable product are rejected.

## Ticketing core, slice 7a (ADR-0034)
- [x] The product and the source of a ticket come from the actor (customer: `WEB`, API key with `tickets:create`: `API`),
      never from the body; any other actor cannot open one.
- [x] A product that is inactive or has no level-1 team (or no statuses/workflow) rejects `OpenTicket` with
      `ProductNotAcceptingTicketsError`; nothing is written, no contact is created and no number is spent.
- [x] A ticket is opened in the product's default `NEW` status on its current workflow version, owned by its level-1 team,
      and its first message is the request: `PUBLIC`, written by the contact, announced by `ticket-opened` only.
- [x] A message is `PUBLIC` only when a customer wrote it and `INTERNAL` only when an agent did; no factory makes a public
      agent message (that is `ReplyToCustomer`, golden rule 1).
- [x] A customer-facing read asks the store for `PUBLIC` messages only, and shows no status, assignee, team, counter or time of
      last activity.
- [x] A ticket is seen by the contact who opened it (in the product of their token), by an `AGENT` of its `ownerTeamId` and by
      `SUPERVISOR` or more of its product; a platform admin without a membership, a specialist, a service and an agent of
      another product see nothing and are told "not found". An actor that sees it but may not act gets a 403.
- [x] Members of the owner team take a ticket; assigning another agent, or taking it from one, needs `SUPERVISOR`; the
      assignee always belongs to `ownerTeamId` (checked by the use case, after authorizing the actor).
- [x] A `CLOSED` ticket accepts no message, note or assignment (a customer message on it goes to a follow-up, see below); a `SOLVED` one
      accepts the customer's message and is reopened by it (ADR-0035, below).
- [x] ADR-0035: a customer message reopens a `SOLVED` ticket, in the same transaction, into the catalog's `REOPEN` status (found by role) in
      category `OPEN`, as the `SYSTEM` (no workflow edge, condition or validator); the assignee, the owner team and the workflow version
      stay; `ticket-reopened` names the ids, the categories and the message. A version that does not reference the status still reopens
      and is reported (ids only, after the commit).
- [x] ADR-0035: the `REOPEN` role has exactly one active holder, in category `OPEN`, and cannot be archived; a workflow version cannot be
      published without referencing that status.
- [x] ADR-0035: a customer message on a `CLOSED` ticket goes to the LAST ticket of its follow-up chain: added there when it is open (and
      reopened when `SOLVED`), or a new ticket (`origin.kind = FOLLOW_UP` of that last ticket, same product/contact/source, number of its own,
      the current level-1 team, the message as its first one) when it is `CLOSED` or the ticket has no follow-up; the closed ticket never changes.
- [x] ADR-0035: a ticket has at most one follow-up (a partial unique index): the loser of a race is rolled back and adds its message to the
      winner's; the answer names the ticket that received the message.
- [x] ADR-0035: a customer message on a `DISCARDED` ticket (or a chain that ends in one) is 409 `CONVERSATION_CLOSED`, nothing is stored, and
      nothing says that the ticket was discarded or why.
- [x] ADR-0035: `SplitTicket` (whoever may add an internal note) copies one `PUBLIC` customer message into a new ticket (`origin.kind = SPLIT`,
      same product/contact/source, the current level-1 team); the original is untouched and silent; splitting the same message twice answers
      the first ticket (a partial unique index, also under a race); not for a `DISCARDED` or a triage ticket; an internal note or a message
      that is not the customer's is refused.
- [x] ADR-0035: `GET /v1/me/tickets` (a route of its own, so `GET /v1/tickets` stays the agents' and keeps its contract, ADR-0016) answers a customer
      with their own tickets in the product of their token only (contact and product in the query; a company scope or a cursor do not widen it; the
      filters of the agents are not parameters of the route; discarded tickets are not listed), without messages and without status.
- [ ] ADR-0035: only the system notice for an email to a ticket discarded as `NOT_SUPPORT` reaches the customer outside
      `ReplyToCustomer`: fixed template, no ticket content, at most once per ticket, never for `SPAM` or `AUTOMATED`.
- [x] ADR-0145 §7, ADR-0163 §8: the page of a field request fills empty fields, adds files to a file field that has room, or replaces an
      answer given through that same link that nobody has changed since (`fieldRequestId` of the value; any other change removes it). It never
      empties a field, and never shows a value, a file name or a message.
- [x] The ticket number is reserved before the ticket's transaction, outside any transaction (`session: null`), and is never
      handed out twice; a ticket that is not saved leaves a gap.
- [x] No event, log line, span, audit entry or API error carries a message body, the contact's name or address, the sender's
      `externalId` or a ticket number; the contact snapshot and the body are stored under `pii`.
- [x] A customer reads no internal note, whatever the request sends: the visibility is the route's, and a body that names one is refused.

## Transitions, discard and listings, slice 7b
- [x] A ticket moves only along an edge of ITS workflow version, to a status that is not archived; the version of the ticket never
      changes by a transition (`INVALID_TRANSITION`).
- [x] Every condition of the edge holds (`minimumRole`, `assigneeOnly`, `teamIds`); no role skips one, and a `SUPERVISOR` outside the
      owner team is refused. Whoever does not see the ticket is told "not found".
- [x] A ticket with open escalations does not move to a status of category `SOLVED` (golden rule 6, validator `NO_OPEN_ESCALATIONS`
      through a port; the Phase 1 adapter finds none).
- [x] The product ticket stores the category of its status and a transition updates both together; filters and rules read the
      category, never a status name.
- [x] A `CLOSED`, discarded or triage ticket does not move.
- [x] A ticket is discarded only in a `NEW` category status, without any public agent message (cancelled replies count), with a
      reason of the closed set; the status, the workflow version and the assignee stay as they were.
- [x] A discarded ticket is restored within 30 days (the 30th day counts) to the status it had, or to the product's default `NEW` on
      the current workflow version if that one was archived; it never goes back to a status that no longer exists.
- [x] The discard record is `null` when absent, never missing; the reason is a code, not free text, and no event, log or audit entry
      carries free text.
- [x] A discarded ticket is in no listing and accepts no message, note, assignment or transition.
- [x] The listing applies the visibility scope inside the query (never after reading a page) and answers exactly what `viewerOf`
      answers for the same ticket; pages are keyset pages on `(createdAt, _id)` descending: a tie of instants breaks by id, no row is
      lost or repeated across the page that splits it, and a ticket that is assigned or answered keeps its place.
- [x] A cursor is opaque and carries no authority: a forged or foreign one is refused or only walks the same visible rows.
- [x] Every list query shape is served by an index that ends in the sort order of the page.

## Numbering and triage (ADR-0018)
- [ ] A ticket number is `{PREFIX}-{sequence}` and never changes once assigned, including after triage.
- [ ] Product prefixes are 2-5 uppercase letters, unique and immutable; `TRI` cannot be a product prefix.
- [ ] Number gaps are allowed: an aborted ticket transaction does not roll back the counter.
- [ ] A triage ticket has no product, workflow or product status, and uses `PENDING_TRIAGE` (category `NEW`).
- [x] Triage tickets cannot receive a public reply; internal notes are allowed for whoever works triage.
- [x] Triage (reading the queue, notes, discard, `TriageTicket`) is allowed to any active agent with at least one
      team, of any product (ADR-0051); an agent in no team, the tenant admin included, is denied.
- [ ] Classifying a ticket assigns the product and `ownerTeamId` (its level-1 team), sets the product's default
      `NEW` status and current workflow version, and emits `TicketTriaged`.
- [ ] The product SLA clock runs from the ticket's creation time, including time in triage.
- [ ] A ticket already classified cannot be triaged again.

## Discarding (ADR-0024)
- [ ] `DiscardTicket` requires a reason (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`).
- [ ] Allowed only for `PENDING_TRIAGE` (any agent with a team, ADR-0051) or a product ticket in category `NEW`
      that never had a public agent reply in any delivery state (members of `ownerTeamId`, at least `AGENT`).
- [ ] A ticket with any public agent reply, or outside category `NEW`, cannot be discarded.
- [ ] `PLATFORM_ADMIN` without membership, other teams and other products' agents are denied.
- [ ] A discarded ticket is never deleted, is `DISCARDED` (outside workflows), accepts no reply,
      transition or escalation, and the customer is not notified.
- [ ] Discarded tickets are excluded from SLA and support metrics and counted separately; `TicketDiscarded` is audited.
- [ ] `RestoreDiscardedTicket` works only for the same roles, within 30 days, returning the previous state.
- [ ] The inbound email filter ignores `Auto-Submitted` other than `no`, `Precedence: bulk|list|junk`,
      delivery-status reports and spam verdicts, including replies to an existing thread; ignored mail is
      not stored and its log and metric carry no PII.

## Escalations
- [ ] Created only by help desk members, with target team, reason and summary.
- [ ] Target team belongs to the same product and has level >= 2 (level 1 = help desk).
- [ ] Redirect keeps the same escalation id and full history; its target team also has level >= 2.
- [ ] Redirect to a team of the same level restarts that level's clock; redirect to a team of a
      different level applies the new level's targets from then on.
- [ ] Total elapsed time of the escalation is preserved across redirects, whatever the level.
- [ ] The level clock is paused while the escalation is `AWAITING_INFORMATION`.
- [ ] The escalation snapshots the level it is at; changing a team's level does not alter
      escalations in progress.
- [ ] Internal targets are per product x level x priority, never per team (ADR-0019).
- [ ] Redirects beyond the configured maximum are refused.
- [ ] Resolve requires a resolution note.
- [x] An escalation holds up to 50 tickets, all of its product and of its owner help desk; only an open escalation
      links or unlinks, and only the owner help desk does it (ADR-0066).
- [x] The origin ticket (the first one) is never unlinked (`TICKET_NOT_UNLINKABLE`, `ORIGIN`).
- [x] Each linked ticket follows the escalation window rules (opens or joins a window, one ADR-0053 notice per window)
      and golden rule 6 (no `SOLVED` while the escalation is open).
- [x] The level SLA follows the linked ticket with the strictest resolution target for the current level.
- [x] Only an active member of the team of the current leg, with a role in the product, holds an escalation; assigning
      and releasing are for that team and the product's SUPERVISORs and above, never the help desk for being it (ADR-0071).
- [x] Assigning and releasing stay on the same leg: no redirect, the ticket does not move, the time to take stays met.
- [x] Nobody is notified of their own assignment or release; the system's release notifies nobody (ADR-0065 §2).

## Intake and integrations
- [ ] Every inbound event maps to an identified actor or is rejected.
- [x] Inbound processing is idempotent by `{ productId, source, externalId }` (ADR-0034): a retry answers the same ticket and
      writes nothing, also when it lost a race for the key; a customer is never answered another customer's ticket.
- [ ] Email replies are threaded via `In-Reply-To` / `References`.
- [ ] Internal senders writing into a customer email thread are stored as internal notes.
- [ ] Slack, Linear and internal notifications contain no customer email or phone.

## Authentication
- [ ] Every guard produces an `ActorRef`; no use case runs without one.
- [ ] Agent tokens require a pre-registered, active `Agent` linked to that identity.
- [ ] Roles, memberships and teams come from Tasuke Desk data, never from external token claims.
- [ ] Customer tokens are rejected on agent endpoints and vice versa (audience check, separate issuer
      configuration; golden rule 10).
- [ ] A customer token is verified only with the keys of the product identified by `product-key`, and
      its `iss` must equal that product's configured issuer (ADR-0023).
- [ ] Customer tokens use an asymmetric algorithm from an allow-list (never `none` or HMAC) and are
      short-lived; the contact is resolved from claims, with no user directory lookup.
- [ ] Bridge tokens are short-lived and single-use (`jti` stored until expiry).
- [ ] API keys are stored hashed, scoped, revocable and rejected from browser contexts.

## Authorization (ADR-0017)
- [ ] Product roles are hierarchical (`VIEWER` < `AGENT` < `SUPERVISOR` < `PRODUCT_ADMIN`) and scoped by
      product; a role in product A grants nothing in product B.
- [ ] `PLATFORM_ADMIN` without a product membership cannot read tickets, messages or escalations.
- [ ] `ReplyToCustomer` requires membership of the ticket's `ownerTeamId`; no role (not even
      `PRODUCT_ADMIN` or `PLATFORM_ADMIN`) replaces it.
- [ ] A `VIEWER` reads and never writes (ADR-0121): every write asks at least `AGENT`, and a `VIEWER` is never a team
      member nor an assignee.
- [ ] `AGENT` sees only tickets of their teams; `SUPERVISOR` and above see every team of the product.
- [ ] Configuring a product (teams and team levels, workflow, statuses, SLA and level targets,
      canned responses, notification rules)
      requires `PRODUCT_ADMIN` in that product.
- [ ] Granting/revoking product roles, creating agents, linking identities, identity providers
      and API keys require `PLATFORM_ADMIN`.
- [ ] A team member always has a membership (at least `AGENT`) in the team's product: adding one checks
      the role, and revoking the role (`identity.product-role-revoked`) removes the agent from that
      product's teams (`RemoveAgentFromProductTeams`, as `SYSTEM`; an agent re-granted in the meantime stays).
- [ ] Help desk vs specialist is derived from team membership, never from a role.
- [ ] Role and `platformAdmin` changes produce an audit entry.

## Identity administration, slice 8a
- [x] Listing and reading agents, registering them, linking identities, granting and revoking roles, the platform mark,
      deactivation and the API keys (create, list, revoke) are for `PLATFORM_ADMIN` only; the policy answers before any
      store is read, so "not found" is no oracle for an outsider.
- [x] Nobody grants or revokes a role, sets or unsets the platform mark or deactivates their own account (ADR-0026), whatever
      the spelling of the id; the last active `PLATFORM_ADMIN` is never removed (`LAST_PLATFORM_ADMIN`, defense in depth: over
      HTTP the caller is always another admin).
- [x] A role is granted only for a product that exists.
- [x] No agent list or read ever carries an e-mail, the subject of an identity or a secret: the read ports project them away
      at the store, not after reading.
- [x] The plaintext of an API key is in the 201 of its creation and nowhere else: not in a list, an event, an audit entry or a
      log; only its hash is stored (golden rule 10). A revoked key stops working at once.
- [x] `GET /v1/me` answers from the actor the guard loaded for this request (never from token claims), without an e-mail; an
      API key is a 401 there.
- [x] The token exchange records `identity.token-exchanged` for an active agent, as facts with ids only (no token, subject or claim),
      after the token was issued; an unauthenticated attempt, or a verified identity no active agent holds, records nothing (it is
      logged with a constant reason and the provider slug).
- [x] The exchange is rate limited per verified identity and, as a brake that spends a unit per attempt and gives it back on a success, per client address (429 with
      `Retry-After`), declared in OpenAPI; the limiter tables are bounded.
- [x] Agent and API key lists are keyset pages on `_id` (newest first), served by an index that ends in `_id`; a limit or a
      cursor out of range is a 422 `INVALID_LIST_QUERY`.

## Configuration administration, slice 8b
- [x] Teams, statuses, workflow versions and topics are READ by every agent that holds a role in the product (ADR-0038) and CHANGED by its `PRODUCT_ADMIN` only (the platform mark without a membership is refused both ways);
      the policy answers before any store is read. Companies are kept by `PLATFORM_ADMIN` only and read by it and by any agent with a role in some product; a contact is linked to a company by the `PRODUCT_ADMIN` of a product that knows it.
- [x] No route lists or reads a contact, and none answers an address or a name (personal data, golden rule 7); a team is told by agent ids, never by names.
- [x] The default NEW status, a status that holds a sync role (REOPEN included) and the last active status of a category are never archived; neither is a status the current workflow
      version points at (409). A new status is never a default or a sync status.
- [x] Publishing a workflow version needs the version it edited to be the current one (409 otherwise), points only at active statuses of the product, carries the open-escalations
      validator on every way into SOLVED (golden rule 6), references the REOPEN status and names only teams of the product. Published versions are never rewritten.
- [x] A help desk is level 1 and a product has exactly one (409); moving a help desk that owns tickets is refused (409).
- [x] Every id a caller types (path or body) is accepted in any letter case and a value that is not an id is "not found" without being repeated; the free texts of the configuration
      (names of statuses, topics, companies, teams) are in no event, audit entry or log.

## Auditing and events (ADR-0021)
- [ ] Every status, assignment, team, priority and visibility-relevant change produces an
      immutable audit entry with actor and timestamp.
- [ ] Audit entries are derived from persisted outbox events (append-only) and hold ids and facts,
      never message bodies or customer email/phone.
- [ ] Every aggregate save writes its events to `outbox` in the same transaction, from Phase 1.
