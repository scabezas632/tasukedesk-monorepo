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
