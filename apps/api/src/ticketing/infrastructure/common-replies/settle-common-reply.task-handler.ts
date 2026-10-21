import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { SETTLE_COMMON_REPLY_TASK } from '../../application/common-reply-task.js';
import type { SettleCommonReply } from '../../application/settle-common-reply.js';

/**
 * The scheduler's handler of `ticketing.settle-common-reply` (ADR-0076 §5): it reads the record's id and settles it. It never waits on a reply still being sent:
 * that reply's delivery ends it (SENT or FAILED, within its attempts) and schedules the settling again then (`CommonReplyHolds.endDelivery`). A payload that
 * is not exactly `{ commonReplyId }` is a task this code never schedules: it fails for good, never echoed.
 */
export class SettleCommonReplyTaskHandler implements ScheduledTaskHandler {
  readonly type = SETTLE_COMMON_REPLY_TASK;

  constructor(private readonly settle: Pick<SettleCommonReply, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const keys = Object.keys(run.payload);
    const commonReplyId = typeof run.payload['commonReplyId'] === 'string' ? canonicalUuid(run.payload['commonReplyId']) : undefined;
    if (keys.length !== 1 || commonReplyId === undefined) throw new PermanentHandlerError('A common reply task without a record id', 'INVALID_PAYLOAD');
    await this.settle.execute({ tenantId: run.tenantId, commonReplyId });
    return TaskOutcome.completed();
  }
}
