import type { ScheduleTask } from '../../shared/application/scheduler.js';
import { ESCALATION_NOTICE_GRACE_MS } from '../../shared/kernel/escalation-notice-template.js';
import { SystemNoticeKind } from './system-notice.policy.js';

/** The scheduler task that sends one automatic notice (ADR-0050 §5, ADR-0035 §3-4, ADR-0053 §5). Its payload is ids and a kind: never an address or a text (golden rule 7). */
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
 * The escalation notice of one escalation window (ADR-0053 §4-5), scheduled by whoever learns that the ticket went from no open escalation to at least one,
 * `ESCALATION_NOTICE_GRACE_MS` after that instant: an escalation made by mistake and closed within the wait sends nothing. `windowKey` is the id of the
 * escalation that opened the window: one task and one notice per window, whatever runs again. No e-mail id: the notice answers the ticket's thread as a reply does.
 */
export const escalationNoticeTaskOf = (window: { readonly ticketId: string; readonly windowKey: string }, openedAt: Date): ScheduleTask => ({
  type: SEND_SYSTEM_NOTICE_TASK,
  payload: { ticketId: window.ticketId, kind: SystemNoticeKind.ESCALATION_NOTICE, windowKey: window.windowKey },
  runAt: new Date(openedAt.getTime() + ESCALATION_NOTICE_GRACE_MS),
  dedupeKey: `${SEND_SYSTEM_NOTICE_TASK}:${SystemNoticeKind.ESCALATION_NOTICE}:${window.ticketId}:${window.windowKey}`,
});

/**
 * The notice of a rule of the product (ADR-0085 §3), scheduled by the rule's run: due now (the rule decides when, by its trigger). `noticeKey` is the key of
 * that run (one per rule and event), so one task and one notice per run, whatever runs again. Ids only: the template is read when it runs.
 */
export const automationNoticeTaskOf = (notice: { readonly ticketId: string; readonly ruleId: string; readonly noticeKey: string }, runAt: Date): ScheduleTask => ({
  type: SEND_SYSTEM_NOTICE_TASK,
  payload: { ticketId: notice.ticketId, kind: SystemNoticeKind.AUTOMATION_NOTICE, ruleId: notice.ruleId, noticeKey: notice.noticeKey },
  runAt,
  dedupeKey: `${SEND_SYSTEM_NOTICE_TASK}:${SystemNoticeKind.AUTOMATION_NOTICE}:${notice.ticketId}:${notice.noticeKey}`,
});
