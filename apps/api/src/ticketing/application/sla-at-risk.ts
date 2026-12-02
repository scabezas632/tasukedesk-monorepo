import { SlaClockState } from '../../shared/kernel/sla-clock.js';
import { liveSlaClockOf, slaBreachAtOf, SlaClockName, SlaNoticeKind, slaNoticeKeyOf } from '../domain/ticket-sla.js';
import type { TicketSlaSnapshot } from '../domain/ticket-sla.js';

/**
 * ADR-0074 §1 (product decision of 2026-10-20), the «SLA at risk» filter of the list: the ticket is breached at `at` (`slaBreachAtOf`, the «Vencidos» rule), or a
 * clock of it RUNS in its last quarter, which the ticket knows from the at-risk notice of that clock handled in its current stretch (ADR-0058 §5, `noticesSent`).
 * The scheduler handles that notice at the instant `atRiskFrom` names with the product's business calendar, which a query cannot evaluate; so the stored mark is
 * what a store filters by, and this is the rule both list readers apply. A paused, met or stopped clock is not at risk, and neither is any clock while the product's
 * SLA is off (`suspended`). Until the scheduler runs the notice (a few seconds), a clock that just entered its last quarter is not listed yet.
 */
export function isSlaAtRiskAsOf(sla: TicketSlaSnapshot | null, at: Date): boolean {
  if (sla === null || sla.suspended) return false;
  const breachAt = slaBreachAtOf(sla);
  if (breachAt !== null && breachAt <= at) return true;
  return Object.values(SlaClockName).some((name) => {
    const clock = liveSlaClockOf(sla, name); // ADR-0135 §4: a missing or suspended first response is not looked at
    return clock !== null && clock.state === SlaClockState.RUNNING && clock.metAt === null && sla.noticesSent.includes(slaNoticeKeyOf({ clock: name, kind: SlaNoticeKind.AT_RISK }));
  });
}
