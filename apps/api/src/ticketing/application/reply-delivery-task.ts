import type { ScheduleTask } from '../../shared/application/scheduler.js';

/** The scheduler task that delivers one reply to the customer (ADR-0006, ADR-0008). Its payload is the message id: never a body or an address (golden rule 7). */
export const DELIVER_REPLY_TASK = 'ticketing.deliver-reply';

export interface DeliverReplyPayload {
  readonly messageId: string;
}

/** One delivery task per reply pending or running at a time (`Scheduler` dedupe key): a resend never runs beside a delivery still in flight. */
export const deliveryKeyOf = (messageId: string): string => `${DELIVER_REPLY_TASK}:${messageId}`;

/** The task that delivers `messageId` at `runAt`: scheduled inside the unit of work that wrote the reply (or the resend), so both commit or neither does. */
export const deliveryTaskOf = (messageId: string, runAt: Date): ScheduleTask => ({ type: DELIVER_REPLY_TASK, payload: { messageId }, runAt, dedupeKey: deliveryKeyOf(messageId) });
