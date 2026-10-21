import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { SETTLE_COMMON_REPLY_TASK } from '../../application/common-reply-task.js';
import type { SettleCommonReply } from '../../application/settle-common-reply.js';

/** How long the settling waits before it looks again at a reply that was still being sent: it pauses, spending no attempt. */
export const SETTLE_AGAIN_AFTER_MS = 60_000;

/**
 * The scheduler's handler of `ticketing.settle-common-reply` (ADR-0076 §5): it reads the record's id and settles it; while a reply is still being sent it pauses
 * and looks again. A payload that is not exactly `{ commonReplyId }` is a task this code never schedules: it fails for good, never echoed.
 */
export class SettleCommonReplyTaskHandler implements ScheduledTaskHandler {
  readonly type = SETTLE_COMMON_REPLY_TASK;

  constructor(
    private readonly settle: Pick<SettleCommonReply, 'execute'>,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const keys = Object.keys(run.payload);
    const commonReplyId = typeof run.payload['commonReplyId'] === 'string' ? canonicalUuid(run.payload['commonReplyId']) : undefined;
    if (keys.length !== 1 || commonReplyId === undefined) throw new PermanentHandlerError('A common reply task without a record id', 'INVALID_PAYLOAD');
    const { unsettled } = await this.settle.execute({ tenantId: run.tenantId, commonReplyId });
    return unsettled === 0 ? TaskOutcome.completed() : TaskOutcome.deferred(new Date(this.clock.now().getTime() + SETTLE_AGAIN_AFTER_MS));
  }
}
