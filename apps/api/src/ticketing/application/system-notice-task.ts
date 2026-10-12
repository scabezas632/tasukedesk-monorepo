import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { SystemNoticeKind } from './system-notice.policy.js';

/** The scheduler task that sends one automatic notice (ADR-0050 §5, ADR-0035 §3-4). Its payload is ids and a kind: never an address or a text (golden rule 7). */
export const SEND_SYSTEM_NOTICE_TASK = 'ticketing.send-system-notice';

export interface SendSystemNoticePayload {
  readonly ticketId: string;
  /** The e-mail that caused it, whose `Message-ID` the notice answers. */
  readonly messageId: string;
  readonly kind: SystemNoticeKind;
}

/** At most one task of a kind per ticket pending or running; the record of the notice makes it leave once even when another is scheduled later. */
export const systemNoticeTaskOf = (payload: SendSystemNoticePayload, runAt: Date): ScheduleTask => ({
  type: SEND_SYSTEM_NOTICE_TASK,
  payload: { ticketId: payload.ticketId, messageId: payload.messageId, kind: payload.kind },
  runAt,
  dedupeKey: `${SEND_SYSTEM_NOTICE_TASK}:${payload.kind}:${payload.ticketId}`,
});
