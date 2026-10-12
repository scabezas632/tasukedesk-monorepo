import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { SEND_SYSTEM_NOTICE_RETRY_POLICY } from '../../application/send-system-notice.js';
import type { SendSystemNotice } from '../../application/send-system-notice.js';
import { SEND_SYSTEM_NOTICE_TASK } from '../../application/system-notice-task.js';
import { SYSTEM_NOTICE_KINDS } from '../../application/system-notice.policy.js';
import type { SystemNoticeKind } from '../../application/system-notice.policy.js';

/**
 * The scheduler's handler of `ticketing.send-system-notice` (ADR-0050 §5, ADR-0035 §3-4): it reads the ids and the kind of the task and runs `SendSystemNotice`
 * with the attempt the scheduler counts. A payload that is not exactly those is a task this code never schedules: it fails for good, and is never echoed.
 */
export class SendSystemNoticeTaskHandler implements ScheduledTaskHandler {
  readonly type = SEND_SYSTEM_NOTICE_TASK;
  readonly retry = SEND_SYSTEM_NOTICE_RETRY_POLICY;

  constructor(private readonly send: SendSystemNotice) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const { payload } = run;
    const ticketId = typeof payload['ticketId'] === 'string' ? canonicalUuid(payload['ticketId']) : undefined;
    const messageId = typeof payload['messageId'] === 'string' ? canonicalUuid(payload['messageId']) : undefined;
    const kind = (SYSTEM_NOTICE_KINDS as readonly unknown[]).includes(payload['kind']) ? (payload['kind'] as SystemNoticeKind) : undefined;
    if (Object.keys(payload).length !== 3 || ticketId === undefined || messageId === undefined || kind === undefined) {
      return Promise.reject(new PermanentHandlerError('A system notice task without its ids and kind', 'INVALID_PAYLOAD'));
    }
    return this.send.execute({ tenantId: run.tenantId, ticketId, messageId, kind, attempt: run.attempt });
  }
}
