import type { ScheduleTask } from '../../shared/application/scheduler.js';

/** ADR-0059 §3: the scheduler task that rebases the running level clocks of a product's escalations after a change of its calendar. */
export const RECOMPUTE_LEVEL_SLA_DUE_TASK = 'escalations.recompute-level-sla-due';

/**
 * One task per product pending or running at a time (the dedupe key is the product), like ticketing's own recompute: another change while it waits is covered
 * by it (it reads the latest calendar when it runs), and one while it runs is caught by the run itself. Ids only.
 */
export const recomputeLevelSlaDueTaskOf = (productId: string, runAt: Date): ScheduleTask => ({
  type: RECOMPUTE_LEVEL_SLA_DUE_TASK,
  payload: { productId },
  runAt,
  dedupeKey: `${RECOMPUTE_LEVEL_SLA_DUE_TASK}:${productId}`,
});

/**
 * R3 review: the same recompute under a second key, scheduled when the first one is already there. That one may be RUNNING past its last read of the calendar,
 * and a change committed then would be deduplicated against it and lost; the follow-up reads the newest calendar when it runs. At most one of each per product:
 * when both are there, one of them is still pending and covers the change. Idempotent, so an extra run changes nothing.
 */
export const recomputeLevelSlaDueFollowUpOf = (productId: string, runAt: Date): ScheduleTask => ({
  ...recomputeLevelSlaDueTaskOf(productId, runAt),
  dedupeKey: `${RECOMPUTE_LEVEL_SLA_DUE_TASK}:${productId}:follow-up`,
});
