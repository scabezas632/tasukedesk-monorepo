import type { AppLogger } from '../../../shared/application/app-logger.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { DEFAULT_RUNNER_CONFIG } from '../../../shared/infrastructure/scheduling/scheduled-task-runner.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { SETTLE_COMMON_REPLY_TASK } from '../../application/common-reply-task.js';
import { DELIVER_REPLY_RETRY_POLICY, SCAN_WAIT_LIMIT_MS } from '../../application/deliver-reply.js';
import type { SettleCommonReply } from '../../application/settle-common-reply.js';

/** How long the settling waits before it looks again at a reply still being sent: a pause, which spends no attempt. */
export const SETTLE_RECHECK_MS = 5 * 60_000;

/**
 * The worst-case life of a delivery once claimed (SENDING): the wait for the scanner to clear its files, every retry delay of its policy, and one lease per run
 * for a runner that died mid-run. Past it, a delivery has ended SENT or FAILED, unless its channel is unavailable (it then waits without bound, by design).
 */
export const SETTLE_BACKSTOP_MS =
  SCAN_WAIT_LIMIT_MS + DELIVER_REPLY_RETRY_POLICY.delaysMs.reduce((total, delay) => total + delay, 0) + DELIVER_REPLY_RETRY_POLICY.maxAttempts * DEFAULT_RUNNER_CONFIG.leaseMs;

/**
 * The scheduler's handler of `ticketing.settle-common-reply` (ADR-0076 §5): it reads the record's id and settles it. The end of a held reply's delivery
 * schedules the settling again (`CommonReplyHolds.endDelivery`); as a backstop for a delivery that ended without it, the settling also looks again every few
 * minutes while a reply is still being sent, for at most `SETTLE_BACKSTOP_MS` from its first pause. Past that, the reply is left PREPARED with its live state
 * (it waits for its channel, which may take any time) and the settling stops, said with ids only: when that delivery ends, its end settles it. A payload
 * that is not exactly `{ commonReplyId }` is a task this code never schedules: it fails for good, never echoed.
 */
export class SettleCommonReplyTaskHandler implements ScheduledTaskHandler {
  readonly type = SETTLE_COMMON_REPLY_TASK;

  constructor(
    private readonly settle: Pick<SettleCommonReply, 'execute'>,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const keys = Object.keys(run.payload);
    const commonReplyId = typeof run.payload['commonReplyId'] === 'string' ? canonicalUuid(run.payload['commonReplyId']) : undefined;
    if (keys.length !== 1 || commonReplyId === undefined) throw new PermanentHandlerError('A common reply task without a record id', 'INVALID_PAYLOAD');
    const { unsettled } = await this.settle.execute({ tenantId: run.tenantId, commonReplyId });
    if (unsettled === 0) return TaskOutcome.completed();
    const now = this.clock.now();
    const since = run.deferredSince ?? now;
    if (now.getTime() - since.getTime() < SETTLE_BACKSTOP_MS) return TaskOutcome.deferred(new Date(now.getTime() + SETTLE_RECHECK_MS));
    this.logger.warn('common_reply_settle_stopped', { commonReplyId, unsettled });
    return TaskOutcome.completed();
  }
}
