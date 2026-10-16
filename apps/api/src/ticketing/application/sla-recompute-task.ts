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

/** The follow-up of the product task: it never recomputes by itself, it hands over to a fresh product task once the running one is gone. */
export const RECOMPUTE_SLA_DUE_FOLLOW_UP_TASK = 'ticketing.recompute-sla-due-follow-up';

/**
 * Scheduled when the product task is already there. That one may be RUNNING past its last read of the calendar, and a change committed then would be
 * deduplicated against it and lost. The follow-up never runs the recompute itself: while the product task is there it waits (pending), and once that one is
 * gone it schedules a fresh product task, which reads the newest calendar. So while both exist the follow-up has not handed over yet, and a later change
 * deduplicated against both is still covered. At most one per product. Ids only.
 */
export const recomputeSlaDueFollowUpOf = (productId: string, runAt: Date): ScheduleTask => ({
  type: RECOMPUTE_SLA_DUE_FOLLOW_UP_TASK,
  payload: { productId },
  runAt,
  dedupeKey: `${RECOMPUTE_SLA_DUE_TASK}:${productId}:follow-up`,
});
