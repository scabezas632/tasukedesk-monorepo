import type { ScheduleTask } from '../../shared/application/scheduler.js';
import { SystemNoticeKind } from './system-notice.policy.js';

/**
 * The scheduler task that sends one automatic notice (ADR-0050 §5, ADR-0035 §3-4, ADR-0053 §5, ADR-0085 §3). The acknowledgement and the escalation notice are no
 * longer scheduled (their pre-created rules send them, ADR-0085 §9), but one scheduled before that release still runs with its own payload. Its payload is
 * ids and a kind: never an address or a text (golden rule 7).
 */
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

/**
 * The notice of a rule of the product (ADR-0085 §3), scheduled by the rule's run: due at `runAt` (now; the grace wait of ADR-0053 for a rule on «escalation
 * created», ADR-0085 §9). `noticeKey` is the key of that run (one per rule and event), so one task and one notice per run, whatever runs again. Ids only:
 * the template is read when it runs. The payload keeps the shape the previous release reads, so either one may run a task the other scheduled.
 */
export const automationNoticeTaskOf = (notice: { readonly ticketId: string; readonly ruleId: string; readonly noticeKey: string }, runAt: Date): ScheduleTask => ({
  type: SEND_SYSTEM_NOTICE_TASK,
  payload: { ticketId: notice.ticketId, kind: SystemNoticeKind.AUTOMATION_NOTICE, ruleId: notice.ruleId, noticeKey: notice.noticeKey },
  runAt,
  dedupeKey: `${SEND_SYSTEM_NOTICE_TASK}:${SystemNoticeKind.AUTOMATION_NOTICE}:${notice.ticketId}:${notice.noticeKey}`,
});
