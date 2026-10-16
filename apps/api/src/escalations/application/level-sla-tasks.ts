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

/** The follow-up of the product task: it never recomputes by itself, it hands over to a fresh product task once the running one is gone. */
export const RECOMPUTE_LEVEL_SLA_DUE_FOLLOW_UP_TASK = 'escalations.recompute-level-sla-due-follow-up';

/**
 * R3 review: scheduled when the product task is already there. That one may be RUNNING past its last read of the calendar, and a change committed then would be
 * deduplicated against it and lost. The follow-up never runs the recompute itself: while the product task is there it waits (pending), and once that one is
 * gone it schedules a fresh product task, which reads the newest calendar. So while both exist the follow-up has not handed over yet, and a later change
 * deduplicated against both is still covered (B4). At most one per product. Ids only.
 */
export const recomputeLevelSlaDueFollowUpOf = (productId: string, runAt: Date): ScheduleTask => ({
  type: RECOMPUTE_LEVEL_SLA_DUE_FOLLOW_UP_TASK,
  payload: { productId },
  runAt,
  dedupeKey: `${RECOMPUTE_LEVEL_SLA_DUE_TASK}:${productId}:follow-up`,
});
