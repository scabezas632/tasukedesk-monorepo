import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { SEND_COMMON_REPLY_TASK } from '../../application/common-reply-task.js';
import { SEND_COMMON_REPLY_RETRY_POLICY } from '../../application/run-common-reply.js';
import type { RunCommonReply } from '../../application/run-common-reply.js';

/**
 * The scheduler's handler of `ticketing.send-common-reply` (ADR-0076 §4): it reads the record's id and runs the fan-out; its last allowed run is the closing one
 * (it releases what was written). A payload that is not exactly `{ commonReplyId }` is a task this code never schedules: it fails for good, never echoed.
 */
export class SendCommonReplyTaskHandler implements ScheduledTaskHandler {
  readonly type = SEND_COMMON_REPLY_TASK;
  readonly retry = SEND_COMMON_REPLY_RETRY_POLICY;

  constructor(private readonly run: Pick<RunCommonReply, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const keys = Object.keys(run.payload);
    const commonReplyId = typeof run.payload['commonReplyId'] === 'string' ? canonicalUuid(run.payload['commonReplyId']) : undefined;
    if (keys.length !== 1 || commonReplyId === undefined) throw new PermanentHandlerError('A common reply task without a record id', 'INVALID_PAYLOAD');
    await this.run.execute({ tenantId: run.tenantId, commonReplyId, closing: run.attempt >= SEND_COMMON_REPLY_RETRY_POLICY.maxAttempts });
    return TaskOutcome.completed();
  }
}
