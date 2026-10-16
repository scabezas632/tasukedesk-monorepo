import type { ScheduleTask } from '../../shared/application/scheduler.js';

/** ADR-0059 §3: the scheduler task that moves the due instants of a product's running SLA clocks after a change of its calendar (`RecomputeSlaDueInstants`). */
export const RECOMPUTE_SLA_DUE_TASK = 'ticketing.recompute-sla-due';

/**
 * One task per product pending or running at a time (the dedupe key is the product): another change while it waits is covered by it, since it reads the
 * product's latest calendar when it runs, and one while it runs is caught by the run itself (it starts over when the calendar changed again) or, past its
 * last read of the calendar, by the follow-up (`recomputeSlaDueFollowUpOf`). Ids only.
 */
export const recomputeSlaDueTaskOf = (productId: string, runAt: Date): ScheduleTask => ({
  type: RECOMPUTE_SLA_DUE_TASK,
  payload: { productId },
  runAt,
  dedupeKey: `${RECOMPUTE_SLA_DUE_TASK}:${productId}`,
});

/**
 * The same recompute under a second key, scheduled when the first one is already there. That one may be RUNNING past its last read of the calendar, and a
 * change committed then would be deduplicated against it and lost; the follow-up reads the newest calendar when it runs. At most one of each per product:
 * when both are there, one of them is still pending and covers the change. Idempotent, so an extra run changes nothing.
 */
export const recomputeSlaDueFollowUpOf = (productId: string, runAt: Date): ScheduleTask => ({
  ...recomputeSlaDueTaskOf(productId, runAt),
  dedupeKey: `${RECOMPUTE_SLA_DUE_TASK}:${productId}:follow-up`,
});
