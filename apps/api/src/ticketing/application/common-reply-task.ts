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
