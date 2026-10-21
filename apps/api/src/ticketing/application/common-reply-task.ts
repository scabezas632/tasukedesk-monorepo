import type { ScheduleTask } from '../../shared/application/scheduler.js';

/** ADR-0076 §4: the scheduler task that writes the reply of every ticket of a common reply. Its payload is the record's id: never a text or a ticket. */
export const SEND_COMMON_REPLY_TASK = 'ticketing.send-common-reply';

export interface SendCommonReplyPayload {
  readonly commonReplyId: string;
}

/** One fan-out per common reply at a time (dedupe key): the undo cancels it by this key. */
export const commonReplyTaskKeyOf = (commonReplyId: string): string => `${SEND_COMMON_REPLY_TASK}:${commonReplyId}`;

/** The fan-out of `commonReplyId`, due at `runAt` (at once): scheduled in the unit of work that saves the record, so both commit or neither does. */
export const commonReplyTaskOf = (commonReplyId: string, runAt: Date): ScheduleTask => ({
  type: SEND_COMMON_REPLY_TASK,
  payload: { commonReplyId },
  runAt,
  dedupeKey: commonReplyTaskKeyOf(commonReplyId),
});

/**
 * ADR-0076 §5: the scheduler task that withdraws every prepared reply of a common reply that was undone or failed, and records what each withdrawal found.
 * Its payload is the record's id. Correctness never waits for it: a reply whose delivery comes first is withdrawn at its delivery (`CommonReplyHolds`).
 */
export const SETTLE_COMMON_REPLY_TASK = 'ticketing.settle-common-reply';

/** One settling per record at a time: an undo again, or a failure seen by several deliveries, schedules nothing more while it is pending. */
export const settleTaskKeyOf = (commonReplyId: string): string => `${SETTLE_COMMON_REPLY_TASK}:${commonReplyId}`;

export const settleTaskOf = (commonReplyId: string, runAt: Date): ScheduleTask => ({
  type: SETTLE_COMMON_REPLY_TASK,
  payload: { commonReplyId },
  runAt,
  dedupeKey: settleTaskKeyOf(commonReplyId),
});
