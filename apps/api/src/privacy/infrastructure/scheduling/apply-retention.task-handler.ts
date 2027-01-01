import type { AppLogger } from '../../../shared/application/app-logger.js';
import { DEFAULT_RETRY_POLICY, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { MS_PER_DAY } from '../../../shared/kernel/zoned-time.js';
import { APPLY_RETENTION_TASK, failureOf } from '../../application/retention-applying.js';
import type { ApplyRetention } from '../../application/retention-applying.js';

/**
 * The scheduler's handler of the daily deletion of what is over its period (ADR-0191 §6). What a run leaves begun travels in the payload, which is written together with its outcome.
 * It never fails for good: the task would lose its place, and nothing would be deleted until somebody saved the periods again.
 */
export class ApplyRetentionTaskHandler implements ScheduledTaskHandler {
  readonly type = APPLY_RETENTION_TASK;
  readonly retry = DEFAULT_RETRY_POLICY;
  readonly concurrency = 1;

  constructor(
    private readonly apply: Pick<ApplyRetention, 'execute'>,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  async handle({ tenantId, payload, attempt }: ScheduledTaskRun): Promise<TaskOutcome> {
    const { tickets } = payload;
    const begun = Array.isArray(tickets) ? tickets.flatMap((id: unknown) => (typeof id === 'string' ? (canonicalUuid(id) ?? []) : [])) : [];
    try {
      const run = await this.apply.execute({ tenantId, begun });
      return TaskOutcome.rescheduled(run.runAt, { tickets: run.begun });
    } catch (error) {
      if (attempt < this.retry.maxAttempts) throw error;
      this.logger.error('retention_run_failed', { reason: failureOf(error) });
      return TaskOutcome.rescheduled(new Date(this.clock.now().getTime() + MS_PER_DAY));
    }
  }
}
