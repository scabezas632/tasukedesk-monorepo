import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { SEND_SYSTEM_NOTICE_RETRY_POLICY } from '../../application/send-system-notice.js';
import type { SendSystemNotice } from '../../application/send-system-notice.js';
import { SEND_SYSTEM_NOTICE_TASK } from '../../application/system-notice-task.js';
import { SYSTEM_NOTICE_KINDS, SystemNoticeKind } from '../../application/system-notice.policy.js';

/**
 * The scheduler's handler of `ticketing.send-system-notice` (ADR-0050 §5, ADR-0035 §3-4, ADR-0053 §5): it reads the ids and the kind of the task and runs
 * `SendSystemNotice` with the attempt the scheduler counts. The acknowledgement and the NOT_SUPPORT notice carry the e-mail that caused them; the escalation
 * notice carries its window's key instead, and a rule's notice its rule and the key of its run (ADR-0085 §3). A payload that is not exactly those is a task this code never schedules: it fails for good, and is never echoed.
 */
export class SendSystemNoticeTaskHandler implements ScheduledTaskHandler {
  readonly type = SEND_SYSTEM_NOTICE_TASK;
  readonly retry = SEND_SYSTEM_NOTICE_RETRY_POLICY;

  constructor(private readonly send: SendSystemNotice) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const { payload } = run;
    const ticketId = idOf(payload['ticketId']);
    const kind = (SYSTEM_NOTICE_KINDS as readonly unknown[]).includes(payload['kind']) ? (payload['kind'] as SystemNoticeKind) : undefined;
    const keys = Object.keys(payload).sort().join(',');
    if (ticketId !== undefined && kind === SystemNoticeKind.ESCALATION_NOTICE && keys === 'kind,ticketId,windowKey') {
      const windowKey = idOf(payload['windowKey']);
      if (windowKey !== undefined) return this.send.execute({ tenantId: run.tenantId, ticketId, windowKey, kind, attempt: run.attempt });
    }
    if (ticketId !== undefined && kind === SystemNoticeKind.AUTOMATION_NOTICE && keys === 'kind,noticeKey,ruleId,ticketId') {
      const [ruleId, noticeKey] = [idOf(payload['ruleId']), idOf(payload['noticeKey'])];
      if (ruleId !== undefined && noticeKey !== undefined) return this.send.execute({ tenantId: run.tenantId, ticketId, ruleId, noticeKey, kind, attempt: run.attempt });
    }
    if (ticketId !== undefined && kind === SystemNoticeKind.SATISFACTION_SURVEY && keys === 'kind,surveyId,surveyLink,ticketId') {
      const surveyId = idOf(payload['surveyId']);
      const surveyLink = typeof payload['surveyLink'] === 'string' && payload['surveyLink'] !== '' ? payload['surveyLink'] : undefined;
      if (surveyId !== undefined && surveyLink !== undefined) return this.send.execute({ tenantId: run.tenantId, ticketId, surveyId, surveyLink, kind, attempt: run.attempt });
    }
    if (ticketId !== undefined && kind !== undefined && kind !== SystemNoticeKind.ESCALATION_NOTICE && kind !== SystemNoticeKind.AUTOMATION_NOTICE && keys === 'kind,messageId,ticketId') {
      const messageId = idOf(payload['messageId']);
      if (messageId !== undefined) return this.send.execute({ tenantId: run.tenantId, ticketId, messageId, kind, attempt: run.attempt });
    }
    return Promise.reject(new PermanentHandlerError('A system notice task without its ids and kind', 'INVALID_PAYLOAD'));
  }
}

const idOf = (value: unknown): string | undefined => (typeof value === 'string' ? canonicalUuid(value) : undefined);
