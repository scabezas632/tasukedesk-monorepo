import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { DELIVER_REPLY_RETRY_POLICY } from '../../application/deliver-reply.js';
import type { DeliverReply } from '../../application/deliver-reply.js';
import { DELIVER_REPLY_TASK } from '../../application/reply-delivery-task.js';

/**
 * The scheduler's handler of `ticketing.deliver-reply` (ADR-0006, ADR-0008): it reads the message id of the task and runs `DeliverReply` with the attempt
 * the scheduler counts. A payload that is not exactly `{ messageId }` is a task this code never schedules: it fails for good, and is never echoed.
 */
export class DeliverReplyTaskHandler implements ScheduledTaskHandler {
  readonly type = DELIVER_REPLY_TASK;
  readonly retry = DELIVER_REPLY_RETRY_POLICY;

  constructor(private readonly deliver: DeliverReply) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const keys = Object.keys(run.payload);
    const messageId = typeof run.payload['messageId'] === 'string' ? canonicalUuid(run.payload['messageId']) : undefined;
    if (keys.length !== 1 || messageId === undefined) return Promise.reject(new PermanentHandlerError('A reply delivery task without a message id', 'INVALID_PAYLOAD'));
    return this.deliver.execute({ tenantId: run.tenantId, messageId, attempt: run.attempt });
  }
}
