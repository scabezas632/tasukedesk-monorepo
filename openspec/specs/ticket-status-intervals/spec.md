# Delta Spec: ticket-status-intervals

Change: `ticket-time-in-status`. Decision record: ADR-0114 (Propuesta). Source of decisions: proposal decisions 1 to 13
(product owner, 2026-11-16). This is a new capability (no existing spec in `openspec/specs/`).

The capability is an `analytics` projection of the status intervals of every product ticket, fed by ticketing events,
plus its backfill migration. It states WHAT must hold; storage layout, class names and wiring belong to the design.

## Terms

- **Entry mark**: the fact that an event put a ticket into a state at a given `aggregateVersion` and instant.
- **Interval**: the span from one entry mark to the next mark of the same ticket; the last one is open.
- **Status interval**: an interval in a product status. It has `productId`, `statusId`, `statusCategory`.
- **System interval**: an interval with no product status and no category: `PENDING_TRIAGE` or `DISCARDED`.
- **Excluded ticket**: a ticket for which `ticket-imported` was seen. It has no intervals, ever.

## Requirements

### Requirement: Status-entering events create entry marks

The projection MUST consume the events `ticket-opened`, `ticket-triaged`, `ticket-status-changed`, `ticket-reopened`,
`ticket-discarded`, `ticket-restored` and `ticket-imported`. Each event that puts the ticket into a state MUST leave one
entry mark keyed by the ticket and the event's `aggregateVersion`, carrying the event's `occurredAt` as the entry
instant. The projection MUST store only instants and ids (`productId`, `statusId`, `statusCategory`), never durations.

#### Scenario: Ticket opened in a product status
- Given a ticket with no marks
- When `ticket-opened` arrives with a `statusId` and an `aggregateVersion` V
- Then one mark exists at V, with that status, the status's category and the event's `occurredAt`
- And the ticket has one open status interval

#### Scenario: Status changed
- Given a ticket with an open status interval in status A
- When `ticket-status-changed` arrives with `toStatusId` B and the event's `to` category
- Then the interval in A is closed with `exitedAt` equal to the event's `occurredAt`
- And a new open interval in B starts at that instant with the category carried by the event

#### Scenario: Ticket reopened
- Given a ticket with an open interval in a status of category SOLVED
- When `ticket-reopened` arrives
- Then it is handled exactly as an ordinary status change, using the category carried by the event

#### Scenario: Triaged
- Given a ticket with an open `PENDING_TRIAGE` system interval
- When `ticket-triaged` arrives with a `statusId`
- Then the system interval is closed at the event's `occurredAt`
- And an open status interval starts in that status for the ticket's product

### Requirement: Category lookup for events that do not carry one

For `ticket-opened`, `ticket-triaged` and `ticket-restored` the projection MUST obtain the status category from the
products read port, and MUST NOT require a new `schemaVersion` of any event. No event contract changes.

#### Scenario: Category resolved for a restored ticket
- Given the status S, archived since, with category WAITING_CUSTOMER
- When `ticket-restored` arrives with `statusId` S
- Then the new interval carries category WAITING_CUSTOMER

#### Scenario: Unknown status
- Given an event whose `statusId` the read port cannot resolve
- When the handler processes it
- Then it writes the mark with a null category and logs a warning with ids only (no permanent handler error, so the
  outbox row never fails)
- And the interval is excluded from every report total but shown, by status, in the ticket view
- And no other ticket is affected

### Requirement: Triage time is a system interval

A `ticket-opened` with a null `statusId` MUST open a `PENDING_TRIAGE` system interval. A system interval MUST NOT carry a
category or a product status, and MUST be readable per ticket but excluded from every product total.

#### Scenario: Opened in triage
- Given `ticket-opened` with `statusId` null
- Then one open system interval of kind `PENDING_TRIAGE` exists and no status interval does

#### Scenario: Triage excluded from product totals
- Given a ticket that spent 2 hours in triage and then 3 hours in status A
- When product totals are computed
- Then only the 3 hours in A are counted

### Requirement: Discard and restore

`ticket-discarded` MUST close the open interval at the event's `occurredAt` and open a `DISCARDED` system interval.
`ticket-restored` MUST close the `DISCARDED` interval and open a new status interval in the restored status. `DISCARDED`
time MUST be excluded from every status and category total.

#### Scenario: Discard closes the open interval
- Given an open interval in status A
- When `ticket-discarded` arrives
- Then the interval in A has `exitedAt` equal to the event's `occurredAt`
- And an open `DISCARDED` system interval starts at that instant

#### Scenario: Restore
- Given an open `DISCARDED` interval
- When `ticket-restored` arrives with `statusId` B
- Then the `DISCARDED` interval is closed and a new open interval in B starts
- And the earlier interval in A is not reopened or extended

#### Scenario: Lifetime accounting
- Given a ticket with intervals in A (1 h), `DISCARDED` (5 h) and B (2 h)
- Then the status totals sum to 3 h, not 8 h

#### Scenario: Restore resumes the measurement
- Given a ticket discarded at instant D and restored at instant R
- Then its measured time ends at D and starts again at R

### Requirement: CLOSED ends the measured time (decision 11)

Entering a `CLOSED`-category status MUST end the ticket's measured time at that event's `occurredAt`, as a discard does.
The `CLOSED` interval MUST be kept and readable per ticket, with no duration, and MUST be excluded from every status and
category total. If a later mark takes the ticket out of `CLOSED` (a reopen), measuring MUST start again from that mark's
instant; the `CLOSED` interval still MUST NOT count.

#### Scenario: CLOSED ends the measurement
- Given a ticket with 2 h in status A, then entering status C of category CLOSED
- When totals are computed any time later
- Then only the 2 h in A count, the interval in C has no duration and the ticket's measured time ends at C's entry

#### Scenario: Reopen after CLOSED
- Given a ticket with 2 h in A, then 10 h in a CLOSED status, then reopened into B where it stays 1 h
- When totals are computed
- Then A counts 2 h and B counts 1 h, the CLOSED interval counts nothing, and measuring resumed at the reopen instant

### Requirement: MOVED discard is final

A `ticket-discarded` with reason `MOVED` MUST close the origin ticket's open interval, and the origin MUST keep an open
`DISCARDED` system interval that no restore ends. Time MUST NOT carry to the destination ticket, which is a different
ticket whose intervals start at its own `ticket-opened`.

#### Scenario: Origin of a move
- Given an origin ticket with an open interval in status A
- When `ticket-discarded` with reason `MOVED` arrives
- Then the interval in A is closed at that instant
- And the origin's time in the origin product is not modified afterwards

#### Scenario: Destination starts at zero
- Given the destination ticket created by the move
- When its `ticket-opened` arrives
- Then its first interval starts at that event's instant and no interval of the origin is copied into its rows

### Requirement: Imported tickets are excluded forever

`ticket-imported` MUST mark the ticket as excluded. The projection MUST keep no intervals for an excluded ticket,
including intervals produced by status changes, discards or restores made in Tasuke Desk after the import.
`Ticket.statusChangedAt` MUST NOT be used as a source.

#### Scenario: Import
- Given `ticket-imported` for a ticket
- Then no interval exists for it

#### Scenario: Later changes of an imported ticket
- Given an excluded ticket
- When `ticket-status-changed` or `ticket-discarded` arrives for it afterwards
- Then no interval is created

#### Scenario: Exclusion seen after other events
- Given marks already stored for a ticket (events delivered out of order)
- When `ticket-imported` for that ticket arrives
- Then all its intervals are removed and it stays excluded

### Requirement: Idempotency and ordering by aggregateVersion

Intervals MUST be ordered by `aggregateVersion`, never by `occurredAt` or arrival order. A mark already present for
(ticket, `aggregateVersion`) MUST be a no-op. An event arriving late MUST add its mark and the ticket's intervals MUST be
recomputed. Any delivery order and any number of redeliveries MUST converge on the same intervals.

#### Scenario: Redelivery
- Given a processed `ticket-status-changed` at version 4
- When the same event is delivered again, including concurrently
- Then the stored marks and intervals are identical

#### Scenario: Out of order
- Given events at versions 1, 2 and 3
- When they are delivered as 1, 3, 2
- Then the final intervals equal those of delivery 1, 2, 3
- And the interval of version 2 ends at the instant of version 3's mark

#### Scenario: Version beats timestamp
- Given two events whose `occurredAt` values are in the reverse order of their `aggregateVersion`
- Then the interval order follows `aggregateVersion`

#### Scenario: Gap in versions
- Given events at versions 1 and 4 only (the others are not status-bearing)
- Then the projection does not treat the gap as missing data

### Requirement: Identified, tenant-scoped, id-only storage

The projection MUST be tenant-scoped (one collection set per organization, ADR-0030). It MUST store only ids and facts:
no status names, subject, contact data, message content or any personal data (golden rule 7). Inbox consumption MUST use
a fixed consumer name so redelivery is deduplicated.

#### Scenario: No personal data
- Given any stored interval document
- Then its fields are limited to ticket id, product id, status id, category, kind, version and instants

#### Scenario: Tenant isolation
- Given two organizations with tickets
- Then an interval written for one is never visible through the other organization's scope

### Requirement: Backfill converges with the live handler

A forward, idempotent migration MUST read the outbox per organization in `(aggregateId, aggregateVersion)` order, in
batches and resumable, and MUST write the same marks as the live handler through the same rules (including exclusion of
imported tickets and category lookup). Repeating it MUST NOT change the result, and running it concurrently with live
events MUST converge on the same rows.

#### Scenario: Run twice
- Given a populated outbox
- When the migration runs twice
- Then the rows after the second run equal those after the first

#### Scenario: Backfill equals live
- Given the same event stream processed once by the migration and once by the live handler into an empty projection
- Then both produce identical marks and intervals

#### Scenario: Overlap with live delivery
- Given an event processed by the live handler before the migration reaches it
- When the migration reads that event
- Then no mark is duplicated and no interval changes

#### Scenario: Resume
- Given a run interrupted after some batches
- When it is started again
- Then it completes with the same result as an uninterrupted run

#### Scenario: Imported tickets in the backfill
- Given an outbox stream containing `ticket-imported` for a ticket
- Then the migration leaves no intervals for it, whatever the order of its events

## Open points

- Whether the migration records per-organization completion state (and where) is a design choice, not a product one.
- Behavior when the category lookup fails transiently versus permanently (retry vs permanent error) is left to the
  design under the inbox retry rules.
