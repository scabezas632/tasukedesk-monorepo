---
name: integration-adapters
description: How to build and change Tasuke Desk's inbound and outbound adapters — Slack (agent UI, modals, shortcuts, threads, App Home, notifications), inbound/outbound email, Linear sync, public API, embeddable widget intake and RabbitMQ publishers/consumers. Use this skill whenever code talks to Slack, email providers, Linear, RabbitMQ or receives webhooks, including adding a new intake channel or notification rule.
---

# Integration adapters

Integrations are **adapters**: they translate external input into use-case commands with
an identified actor, and translate domain events into external output. They never
contain business rules and never decide who may talk to the customer.

## Inbound adapters (intake and actions)

All intake sources end in the same `OpenTicket` use case:

```ts
interface OpenTicketCommand {
  productId?: string;      // undefined → PENDING_TRIAGE, only valid for source EMAIL (ADR-0018)
  source: TicketSource;    // WEB | EMAIL | API (Slack is never an intake source)
  externalId?: string;     // email Message-ID, Slack ts, webhook id...
  requester: { email?: string; userId?: string };
  subject: string;
  body: string;
  attachments: AttachmentRef[];
}
```

Rules for every inbound adapter:
- **Identify the actor.** Map the external user (Slack user, email sender, API key) to a
  system user or contact. Unmapped internal actors are rejected (an `Err`, never a thrown
  exception).
- **Translate failures to the channel.** Use cases return `Result`; the adapter maps each `Err`
  to its channel and never forwards `detail`/`message` text: Slack shows an ephemeral message
  from the i18n key `errors.<code>`, email replies use a fixed template, consumers ack/nack per
  `outbox-inbox`. See `errors-and-results`.
- **Be idempotent.** Use `externalId`; the partial unique index `{ productId, source, externalId }` (ADR-0034) turns
  retries into no-ops: the use case answers the ticket the first request opened (200 over HTTP) and writes nothing. A
  customer is never answered the ticket of another customer who used the same id (409).
- **Resolve the product** from the source: widget `productKey`, recipient mailbox,
  Slack channel configuration, API key. Widget and API requests whose product cannot be
  resolved are **rejected** (an `Err`), never triaged. Only the email adapter may leave the
  product empty (see Email below).
- **Never resolve the help desk team in an adapter.** Adapters only resolve the product (and an
  identified actor). `OpenTicket` sets the ticket's `ownerTeamId` from the product's single level-1
  team through the `HelpDeskResolver` port (ADR-0025). Future, not implemented: with several
  help desks, an intake source (widget key, API key, mailbox) could also carry a target level-1
  team; that routing would still be applied in the use case, not in the adapter.
- **Test with recorded fixtures** of real payloads (see `tdd-workflow`).

### Email
- One mailbox per product is the default; the recipient resolves the product.
- **Automatic-mail filter (ADR-0024), first step, before `OpenTicket` and `AddCustomerMessage`.**
  Ignore the message when: `Auto-Submitted` is present with any value other than `no` (RFC 3834;
  no header means human); `Precedence` is `bulk`, `list` or `junk` (non-standard, applied as a
  convention); it is a delivery status report (`multipart/report` with `report-type=delivery-status`);
  or the inbound provider's spam verdict (read through a port) says spam. It also applies to a
  reply in an existing thread: an out-of-office reply must not add a customer message or reopen
  the ticket. Ignored mail is **not stored**: log one line with the reason and technical message id
  only (no sender, subject or body) and increment a counter whose only label is the reason
  (`AUTO_SUBMITTED`, `PRECEDENCE_BULK`, `DELIVERY_STATUS`, `SPAM_VERDICT`). Test each rule and
  that a message without the headers still creates a ticket.
- **Routing to triage (ADR-0018):** evaluate every recipient of the message (`To`, `Cc`, and
  the envelope recipient), not each mailbox delivery on its own. Exactly one product mailbox
  matched → that product. None matched (unmapped address) or several matched (ambiguous) →
  `OpenTicketCommand` without `productId`, which creates a `PENDING_TRIAGE` ticket numbered
  `TRI-n`. Idempotency is by `Message-ID`, so the same message delivered to two mailboxes must
  produce one decision and one ticket, not two.
- The ticket number appears in the subject of replies (`[IBU-1042]`). A triage ticket keeps its
  `TRI-` number after classification, so the subject never changes.
- Phase 2: the acknowledgement to the customer may be sent while the ticket is in triage, with
  the `TRI-` number. It is an automated notice, not a `ReplyToCustomer`, and carries no agent
  content.
- Thread replies via `In-Reply-To` / `References` → `AddCustomerMessage`, not a new ticket.
- Outbound mail uses a ticket-scoped `Reply-To`, never an agent's personal mailbox.
- Inbound mail from an internal sender who is not help desk, inside a customer thread,
  becomes an internal note and is never forwarded.

## Slack — optional agent integration

Slack is an OPTIONAL inbound adapter and outbound notifier (ADR-0037): the panel is the complete workspace and no use case may require Slack. When it is enabled, everything below holds.

- **One Slack thread per ticket.** Store `slackThreadTs` on the ticket; updates go to the
  thread. Escalations post to the target team's channel, also one thread each.
- **Thread messages are INTERNAL by default.** Sending to the customer requires an
  explicit action:
  - "Reply to customer" button → modal (text, canned response picker, optional status
    change, preview) → `ReplyToCustomer`.
  - "Send to customer" message shortcut on an existing thread message → same use case.
- **Delayed delivery UX:** after submit, post
  `⏳ Sending to <contact name> (<company>) in 30 s · [Undo] [Send now]`; on delivery
  `chat.update` it to `📤 Sent`. Undo reopens the modal with the text prefilled.
  Show "Customer just replied" if a customer message arrives during the window.
- **Never show customer email or phone** in what Tasuke Desk composes for Slack. Use name, company and a panel link. Text people
  wrote is a different matter (ADR-0070): `StoreTicketDigests` replaces the EXACT e-mail of the ticket's contact (as the ticket kept
  it and as the contact has it now) by a mark in every such text before it reaches the Slack context, whatever the configuration;
  never a generic pattern.
- **Message content in integrations** (ADR-0070): one setting per organization (`integration_settings`, installation context, off
  without a document), read through the `IntegrationContent` port when each post is composed, never when its event happened, and
  never editing what was already posted. On, escalation steps in internal threads carry their text (escaped, quoted, cut between
  characters with the mark and the ticket link; a step with buttons fits one section block). Off, everything is a fact as before.
  An `external` channel gets nothing of an escalation either way, and attachments are never uploaded.
- Other actions: take, change status/priority, escalate (modal: team, reason, summary),
  redirect/return escalation, request information, close.
- **App Home**: personal queue (my open tickets, pending communication, SLA at risk).
- Ack interactions within 3 seconds; do the work asynchronously.
- Convert Slack mrkdwn to HTML for email; download files with the bot token and store
  them before sending.
- Respect rate limits (~1 message/second per channel): send through a RabbitMQ consumer
  with retries and backoff.
- Channels flagged `external` (Slack Connect) never receive INTERNAL content.
- Verify Slack request signatures on every endpoint.

### Notification routing
`NotificationPolicy` reads the product's rules (event → channel, with overrides by
priority/topic) and emits `ChatNotification`s; `SlackNotifier` implements the
`ChatNotifier` port.

## Linear (escalation mirror)

- An escalation may create a linked Linear issue; status syncs both ways for the
  escalation only.
- Linear comments become **internal notes of the escalation**. There is no mapping from
  Linear to the customer thread.
- The issue contains the summary and a panel link, no customer personal data.
- Verify webhook signatures.

## Monitoring tools (ADR-0173 §6)

- One route for every tool, `POST /v1/monitoring/signals`, with the key of its connection (see `auth-and-identity`). Never an adapter per tool: there are two
  formats, our own and the one Alertmanager and Grafana send, told apart by their shape (`JsonMonitoringSignalReader`), and one vocabulary for all.
- Any message that comes with a good key is a 202, also one that is ignored: its reason is kept with it for who publishes. Only the pace (429) and the size (413)
  refuse one. A new word goes in `monitoring-signal.ts`; a new shape, in the reader, with a real message of the tool as its fixture.
- What arrives is somebody else's text: bounded (`plainText`), shown as plain text to the team, never in an event, a log, Slack or anything a customer reads.
- The format, the limits and the steps of each tool are in `docs/06-integraciones.md`, not in the OpenAPI document. The panel writes the same steps.

## RabbitMQ

- Quorum queues, publisher confirms, manual acks, dead-letter queue per consumer.
- Consumers are idempotent: deduplicate by event/message id.
- Exchange naming: `tasuke.<context>.events` (topic); routing key = event name in
  kebab case, e.g. `ticketing.reply-delivered`.
- **Never use RabbitMQ for delays** (no delayed-message plugin, no TTL tricks): time-based
  work goes through `scheduled_tasks` (see `tasuke-architecture`).

## What is copied outside can be removed (ADR-0191 §7)

Everything an adapter writes outside about a ticket goes away with it, so **write down where it landed** (ids only) when it is written.

- **The port** is `ExternalCopySource` (`privacy/application/ports/external-copies.ts`). Each integration implements it in its own context and registers it with
  `externalCopyRegistration`; `privacy` imports no integration. What lands in a new place (another message, another collection) joins the `copiesOf` of its source.
- **`copiesOf` runs before the erasure and asks nothing outside; `remove` runs after it**, when the ticket, its messages and its addresses are gone: the `trace` carries all
  it needs, only ids.
- **`REMOVED` is a claim to the person.** Never answer it for what only cannot be seen (a channel out of reach, an issue Linear hides): that is `STOPPED/NOT_ALLOWED`.
- **Erase only what is surely ours and of that ticket.** What people wrote stays. An id that came from outside (the `Message-ID` of a mail) is written by whoever sent
  it: never put it raw in a search whose results are erased.
- **Repeat safely**: `remove` is bounded per run and answers `LATER` to go on. What it throws never carries the answer of the service.

## Adding a new channel — checklist

1. Define the payload fixture(s) and write the adapter test first.
2. Map actor and product; decide `externalId`.
3. Translate to existing commands; add a use case only if a genuinely new behavior exists.
4. If it is outbound, subscribe to domain events and add it to `NotificationPolicy`
   or a dedicated port; apply PII minimization.
5. Document the channel in `docs/06-integraciones.md`.
