# Delta Spec: ticket-time-in-status-view

Change: `ticket-time-in-status`. Decisions 2, 3, 5, 6, 8, 9, 11 and 13 of the proposal. New capability.

The per-ticket view of time spent in each status. Endpoint: `GET /v1/tickets/:ticketId/time-in-status`.

## Requirements

### Requirement: Time per status with ordered intervals

The view MUST return, per status, the wall-clock time and the business hours, and the intervals in `aggregateVersion`
order, each with status id, category, `enteredAt`, `exitedAt` (null when open) and duration. An open interval MUST be
measured up to now from the `Clock`. System intervals (`PENDING_TRIAGE`, `DISCARDED`) MUST be included, marked as system
intervals with no status or category, and MUST NOT be added to any status total. Each status interval carries its
status id and the status's current name (a reader of a moved ticket's origin cannot read the origin product's catalog);
no contact data or message content.

#### Scenario: Ticket with several statuses
- Given a ticket with intervals A (1 h), B (2 h), A (3 h), the last one open
- Then the view shows A with 4 h and B with 2 h, and three ordered intervals, the last with `exitedAt` null

#### Scenario: Triage and discard shown
- Given a ticket that was in triage, then in A, then `DISCARDED`, then restored in B
- Then the intervals list includes the triage and discarded intervals marked as system
- And the per-status totals include only A and B

#### Scenario: Reopened ticket
- Given a ticket that left a SOLVED status through `ticket-reopened`
- Then the reopening appears as an ordinary interval entry

#### Scenario: CLOSED ends the measurement
- Given a ticket with 2 h in A, then in a CLOSED status ever since
- Then the view shows A with 2 h, and the CLOSED interval listed without a duration and absent from the totals

#### Scenario: Reopen after CLOSED
- Given a ticket with 2 h in A, then 10 h in a CLOSED status, then reopened into B (1 h, open)
- Then the totals show A with 2 h and B with 1 h, and the CLOSED interval has its `exitedAt` and no duration

#### Scenario: Imported ticket
- Given an imported ticket the actor can read
- Then the view returns no intervals and no time per status

### Requirement: Wall-clock and business hours at read time

Business hours MUST be computed at read time with the product's current calendar (ADR-0058). Every product has a calendar
(decision 13), so business hours MUST be answered for every interval in a product, also when the product's SLA is off.
Only intervals with no product (triage) MUST have `null` business hours. Wall-clock MUST come from the stored instants and
never change with the calendar.

#### Scenario: Calendar change
- Given a view requested before and after a calendar change
- Then wall-clock is identical and business hours differ according to the new calendar

#### Scenario: SLA off
- Given a product whose SLA is disabled
- Then business hours are computed with its calendar for every status and product interval

#### Scenario: Triage interval
- Given a ticket that spent time in triage
- Then the triage interval has `null` business hours

### Requirement: Access follows the ticket read rule

The view MUST be authorized in the use-case policy with the ADR-0063 read rule of the ticket: any agent who may read the
ticket may read its view, whatever their role level. No per-product minimum role (the report's setting) applies to it. An
organization admin without a role in the product MUST be refused as for reading the ticket.

#### Scenario: Agent who can read the ticket
- Given an `AGENT` who may read the ticket under ADR-0063
- Then the view is returned

#### Scenario: Agent who cannot read the ticket
- Given an agent with no role in the ticket's product, or an `AGENT` outside the ticket's teams where ADR-0063 refuses
- Then the request is refused with the same problem as reading the ticket

#### Scenario: Report setting does not apply
- Given a product whose report minimum role is `PRODUCT_ADMIN`
- When an `AGENT` who may read the ticket requests its view
- Then the view is returned

#### Scenario: Unknown ticket
- Given an id that does not exist in the organization
- Then the response is not found, as when reading a ticket

### Requirement: Moved ticket links to the origin history

For a destination ticket created by a move (`origin.kind = MOVE`), the view MUST carry the origin ticket's id, its number
and its product, and the origin's intervals. The destination's own intervals start at its own `ticket-opened` and MUST NOT
include any origin time. Time MUST NOT be summed across the two tickets.

#### Scenario: Destination view
- Given a destination ticket created by moving ticket O
- Then the view shows the destination's own time per status, and a separate origin section with O's id, number, product
  and intervals

#### Scenario: Origin intervals closed
- Given O was discarded with reason `MOVED`
- Then the origin section's last interval is the `DISCARDED` system interval

#### Scenario: Ticket not created by a move
- Given a ticket with no `MOVE` origin
- Then the view has no origin section

### Requirement: Origin section restricted fields (decision 9)

The origin section MUST be visible to anyone who may read the destination ticket, even without a role in the origin's
product. It MUST be limited to the origin's number and product and, per interval, status id, status name, category,
entered, exited and duration. It MUST NOT include messages, subject, contact data, excerpt, assignee, team or any other ticket field. Reading
the origin ticket itself MUST still follow ADR-0063.

#### Scenario: Reader without a role in the origin product
- Given an agent with a role only in the destination product who may read the destination
- Then the origin section is returned with the restricted fields only

#### Scenario: Only listed fields
- Given any origin section
- Then its payload contains no message, subject, contact, email, phone or attachment data (golden rule 7)

#### Scenario: Opening the origin ticket
- Given the same agent requests the origin ticket or its own `time-in-status` view
- Then the normal ADR-0063 rule applies and the request is refused if they cannot read it

#### Scenario: Destination not readable
- Given an actor who cannot read the destination
- Then no origin section is exposed

### Requirement: Contracts and compatibility

The response MUST have a zod contract in `packages/contracts`; the endpoint MUST be additive in `/v1` (OpenAPI and SDK
regenerated, no breaking change). The panel renders it through i18n keys only.

#### Scenario: Additive change
- Given the regenerated OpenAPI
- Then no breaking change against the previous version is reported

## Open points

1. **Moved more than once** (A to B to C): resolved 2026-11-16 (decision 14): C's view carries only B's intervals; A's are seen from B's view.
   Assumed: only the direct origin (B); B's own origin is reached by opening B under ADR-0063. Confirm.
2. **Imported ticket response shape**: decision 7 excludes the ticket; whether the view answers an empty result, an
   explicit "excluded" indicator, or not found is not decided. Assumed: an empty successful result. Confirm.
3. **Triage tickets**: whether the view is available for a ticket still in triage (no product, ADR-0051 triage access) is
   not decided; the ADR-0063 rule applies as written for triage tickets, to be confirmed in the design.
4. **Business hours of system intervals**: resolved. Triage intervals have `null` business hours (no product); every
   interval of a ticket in a product uses that product's calendar (decision 13). System intervals are never summed.
