import { z } from 'zod';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { SEND_NOTICE_DIRECT_MESSAGE_TASK } from '../../application/send-notice-direct-message.js';
import type { SendNoticeDirectMessage } from '../../application/send-notice-direct-message.js';

/** Ids and the kind only: everything else is read when the task runs (ADR-0140 §3). */
const payloadSchema = z.strictObject({ noticeId: z.uuid(), recipientId: z.uuid(), kind: z.string().regex(/^[A-Z_]{1,60}$/) });

/** Slack that does not answer is tried six times in about 43 minutes, like a thread update; a wait Slack asks for (429) or the pace spends no attempt. */
export const SLACK_DIRECT_MESSAGE_RETRY: RetryPolicy = { maxAttempts: 6, delaysMs: [5_000, 30_000, 120_000, 600_000, 1_800_000] };

/** The scheduler's handler of `slack.post-direct-message` (ADR-0140 §3): one notice told to its agent. A wait is a pause (DEFERRED), a fault of Slack a retry. */
export class SlackDirectMessageTaskHandler implements ScheduledTaskHandler {
  readonly type = SEND_NOTICE_DIRECT_MESSAGE_TASK;
  readonly retry = SLACK_DIRECT_MESSAGE_RETRY;

  constructor(private readonly send: Pick<SendNoticeDirectMessage, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const parsed = payloadSchema.safeParse(run.payload);
    if (!parsed.success) throw new PermanentHandlerError('A Slack direct message task with an invalid payload', 'INVALID_PAYLOAD'); // never echoes it
    const outcome = await this.send.execute({ tenantId: run.tenantId, ...parsed.data }, run.id);
    switch (outcome.kind) {
      case 'DONE':
        return TaskOutcome.completed();
      case 'WAIT':
        return TaskOutcome.deferred(outcome.until);
      case 'RETRY':
        return TaskOutcome.retry();
    }
  }
}
