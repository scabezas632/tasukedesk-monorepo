# Delta Spec: time-in-status-report

Change: `ticket-time-in-status`. Decisions 3, 4, 6, 8, 10, 11, 12 and 13 of the proposal. New capability.

A per-product report of time spent in each status, grouped by `StatusCategory` with drill-down to the product's statuses,
in wall-clock and business hours, plus the per-product minimum-role setting that gates it. Endpoint:
`GET /v1/products/:productId/time-in-status-metrics`.

## Requirements

### Requirement: Aggregation by category with drill-down by status

For a product and a period the report MUST return, per `StatusCategory`, the total time, the number of tickets that spent
time there and the average per ticket; and, inside each category, the same three figures per `statusId`. All figures MUST
be given in both units (wall-clock and business hours). Responses MUST contain ids only, never status names (the panel
resolves names from the catalog).

#### Scenario: Category totals and drill-down
- Given product P with ticket T1 (2 h in status A, 1 h in status B, both category ACTIVE) and T2 (4 h in A)
- When the report is requested for a period covering all of it
- Then category ACTIVE shows total 7 h, 2 tickets, average 3.5 h
- And drill-down shows A with 6 h, 2 tickets, average 3 h, and B with 1 h, 1 ticket, average 1 h

#### Scenario: Ids only
- Given any report response
- Then it contains status ids and categories and no status names, subject, contact or message data

#### Scenario: Archived status
- Given a status archived after tickets spent time in it
- Then its time still appears under its own `statusId` and category

### Requirement: Exclusions from totals

The totals MUST exclude `PENDING_TRIAGE` and `DISCARDED` system intervals, every interval in a `CLOSED`-category status
(decision 11) and every interval of imported tickets. A ticket's measured time ends when it enters `CLOSED` or is
discarded; a reopen (or a restore) starts measuring again from that instant. Only
intervals whose `productId` is the requested product count; a moved ticket's origin time counts in the origin product
only until its `MOVED` discard.

#### Scenario: System intervals excluded
- Given tickets with triage and discarded time in the period
- Then neither appears in any category or status figure

#### Scenario: CLOSED excluded
- Given a ticket that entered a CLOSED status before the period and stayed there
- Then it contributes nothing to any figure of the period, and no CLOSED category row carries time

#### Scenario: Reopen after CLOSED counts from the reopen
- Given a ticket closed on day 1 and reopened into status B on day 5, still in B at now
- When the report covers days 1 to 6
- Then B counts the time from the reopen to now and nothing between day 1 and day 5 is counted

#### Scenario: Imported tickets absent
- Given an imported ticket with later status changes in Tasuke Desk
- Then it contributes nothing to any figure

#### Scenario: Moved ticket
- Given a ticket moved from product P to product Q
- Then P's report counts its time in P up to the discard and Q's report counts only the destination ticket's own time

### Requirement: Period clipping and open intervals

Each interval MUST be clipped to the requested period. An open interval MUST be clipped to the current instant from the
`Clock`. An interval that does not overlap the period MUST NOT count, and a ticket counts in "tickets that spent time" only
with a positive clipped overlap.

#### Scenario: Interval spanning the period start
- Given an interval from day 1 10:00 to day 3 10:00 and a period starting day 2 00:00
- Then it contributes the time from day 2 00:00 to day 3 10:00

#### Scenario: Open interval
- Given an open interval entered 5 h before "now" and a period ending after now
- Then it contributes 5 h (to the `Clock`'s now)

#### Scenario: Open interval with a past period
- Given an open interval entered after the period end
- Then it contributes nothing

#### Scenario: Interval outside the period
- Given an interval entirely before the period
- Then it is not counted and its ticket is not counted for it

### Requirement: Wall-clock and business-hours units

Wall-clock time MUST be computed from the stored instants. Business hours MUST be computed at read time with the product's
CURRENT calendar (timezone, weekly schedule and holidays, ADR-0058), using the same arithmetic as the SLA clocks. Every
product has a calendar (`ProductSla.calendar` is required; default Monday to Friday 09:00 to 18:00), so business hours
MUST always be answered, also when the product's SLA is off (decision 13). A calendar change MUST change the
business-hours figures of past periods; wall-clock figures MUST NOT change.

#### Scenario: Business hours with calendar
- Given a calendar of Monday to Friday 09:00 to 17:00 and an interval from Friday 16:00 to Monday 10:00
- Then business hours are 2 h and wall-clock is 66 h

#### Scenario: Business hours with the SLA off
- Given a product whose SLA is disabled and whose calendar is Monday to Friday 09:00 to 18:00
- And an interval from Monday 08:00 to Monday 12:00
- Then business hours are 3 h and wall-clock is 4 h

#### Scenario: Default calendar
- Given a product that never configured its calendar
- Then business hours are computed with Monday to Friday 09:00 to 18:00

#### Scenario: Calendar change recomputes history
- Given a report computed for a past period, then the product's calendar is changed
- When the same report is requested again
- Then business hours reflect the new calendar and wall-clock is identical

### Requirement: Per-product minimum role setting

Each product MUST have a report minimum role setting with values `AGENT`, `SUPERVISOR` and `PRODUCT_ADMIN`, defaulting to
`PRODUCT_ADMIN`. It MUST be a setting of its own (decision 12), independent of the CSAT `reportMinimumRole` of ADR-0089
(unlike the ADR-0110 internal-request metrics, which reuse that value). Only a `PRODUCT_ADMIN` of the product MAY change
it. The setting MUST be additive and not alter other settings.

#### Scenario: Default
- Given a product that never had the setting configured
- Then its effective minimum role is `PRODUCT_ADMIN`

#### Scenario: Independent of the CSAT setting
- Given a product whose CSAT `reportMinimumRole` is `AGENT` and whose time-in-status setting is `PRODUCT_ADMIN`
- When an `AGENT` of the product requests the report
- Then the request is refused; changing either setting never changes the other

#### Scenario: Product admin changes it
- Given a `PRODUCT_ADMIN` of the product
- When they set it to `SUPERVISOR`
- Then the setting reads `SUPERVISOR`

#### Scenario: Others cannot change it
- Given a `SUPERVISOR`, an `AGENT`, or an org admin without a role in the product
- When they try to change the setting
- Then the request is refused and the setting is unchanged

#### Scenario: Invalid value
- Given a value outside `AGENT`, `SUPERVISOR`, `PRODUCT_ADMIN`
- Then the request is rejected as a validation error

### Requirement: Access policy in the use case

The report MUST be authorized in the use-case policy (golden rule 9), never only in a guard, the UI or the panel. The actor
MUST hold a role in the product that is at least the product's minimum role. An organization admin (`PLATFORM_ADMIN`)
without a role in the product MUST be refused, whatever the setting. Authorization MUST use Tasuke Desk roles, not token
claims.

#### Scenario: Role at or above the minimum
- Given minimum role `SUPERVISOR` and a `SUPERVISOR` or a `PRODUCT_ADMIN` of the product
- Then the report is returned

#### Scenario: Role below the minimum
- Given minimum role `SUPERVISOR` and an `AGENT` of the product
- Then the request is refused with an authorization problem (Problem Details) and no data

#### Scenario: Default setting
- Given the default setting and a `SUPERVISOR`
- Then the request is refused; a `PRODUCT_ADMIN` is served

#### Scenario: Org admin without a role
- Given a `PLATFORM_ADMIN` with no membership in the product
- Then the request is refused even if the minimum role is `AGENT`

#### Scenario: Agent of another product
- Given an agent with a role only in another product
- Then the request is refused

#### Scenario: Unauthenticated or unmapped actor
- Given a request without an identified actor
- Then it is rejected before any data is read

### Requirement: Contracts and API compatibility

The two responses and the setting MUST have zod contracts in `packages/contracts`. The endpoint MUST be additive in `/v1`
(OpenAPI regenerated, no breaking change).

#### Scenario: Additive OpenAPI
- Given the regenerated `openapi.json`
- Then a breaking-change check against the previous one reports none

## Open points

1. **Period parameters**: exact request shape (inclusive/exclusive bounds, timezone of date-only values, maximum span) is
   not decided by the product owner. The design must propose it; the spec only requires clipping to the requested period.
2. **Zero-duration intervals**: whether an interval with zero clipped duration counts a ticket in "tickets that spent time"
   is assumed NO (positive overlap required). Confirm.
3. **Average basis**: average per ticket is assumed to be total divided by the number of tickets that spent time in the
   group (not by all tickets of the product). Confirm.
4. **Setting write endpoint** and whether the change is audited: location and audit are design matters (proposal says
   `products` module, location fixed in design); not a product decision, but the audit expectation is unconfirmed.
5. **Sorting and empty groups**: whether categories with no time appear as zero rows is undecided; assumed omitted.
