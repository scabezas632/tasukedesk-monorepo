import type { ScheduleTask } from '../../shared/application/scheduler.js';

/** ADR-0059 §3: the scheduler task that moves the due instants of a product's running SLA clocks after a change of its calendar (`RecomputeSlaDueInstants`). */
export const RECOMPUTE_SLA_DUE_TASK = 'ticketing.recompute-sla-due';

/**
 * One task per product pending or running at a time (the dedupe key is the product): another change while it waits is covered by it, since it reads the
 * product's latest calendar when it runs, and one while it runs is caught by the run itself (it starts over when the calendar changed again). Ids only.
 */
export const recomputeSlaDueTaskOf = (productId: string, runAt: Date): ScheduleTask => ({
  type: RECOMPUTE_SLA_DUE_TASK,
  payload: { productId },
  runAt,
  dedupeKey: `${RECOMPUTE_SLA_DUE_TASK}:${productId}`,
});
