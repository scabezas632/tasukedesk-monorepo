import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { RecomputeSlaDueInstants } from '../../application/recompute-sla-due-instants.js';
import { RECOMPUTE_SLA_DUE_FOLLOW_UP_TASK, RECOMPUTE_SLA_DUE_TASK, recomputeSlaDueTaskOf } from '../../application/sla-recompute-task.js';

/**
 * The scheduler's handler of `ticketing.recompute-sla-due` (ADR-0059 §3): it runs `RecomputeSlaDueInstants` for the product of the task, in the task's tenant.
 * A failed run (a ticket another write kept changing) is retried with the default policy; what it already did stays done (idempotent). A payload that is not
 * exactly `{ productId }` is a task this code never schedules: it fails for good, and is never echoed.
 */
export class RecomputeSlaDueTaskHandler implements ScheduledTaskHandler {
  readonly type = RECOMPUTE_SLA_DUE_TASK;

  constructor(
    private readonly recompute: RecomputeSlaDueInstants,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const productId = productIdOf(run);
    const { complete, retryAfterMs = 0 } = await this.recompute.execute({ tenantId: run.tenantId, productId });
    // The calendar kept changing while it ran (run again at once), or a ticket's history is still on its way (ADR-0168, run again later): the same task, so its
    // per-product key stays, instead of reporting it done.
    return complete ? TaskOutcome.completed() : TaskOutcome.rescheduled(new Date(this.clock.now().getTime() + retryAfterMs));
  }
}

/** How long a follow-up waits before it looks again for the product task it must outlive. A wait spends no attempt. */
export const FOLLOW_UP_WAIT_MS = 5000;

/**
 * The scheduler's handler of `ticketing.recompute-sla-due-follow-up`: it never recomputes. While the product task is pending or running it waits (deferred, no
 * attempt spent), so it never runs side by side with it; once that one is gone it schedules a fresh product task and completes. Every run ends either waiting
 * (it runs again) or with a pending product task, so a change deduplicated against both tasks is never lost.
 */
export class RecomputeSlaDueFollowUpTaskHandler implements ScheduledTaskHandler {
  readonly type = RECOMPUTE_SLA_DUE_FOLLOW_UP_TASK;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const now = this.clock.now();
    const { created } = await this.scheduler.schedule(recomputeSlaDueTaskOf(productIdOf(run), now));
    return created ? TaskOutcome.completed() : TaskOutcome.deferred(new Date(now.getTime() + FOLLOW_UP_WAIT_MS));
  }
}

/** The product of a recompute task. A payload that is not exactly `{ productId }` is a task this code never schedules: it fails for good, never echoed. */
function productIdOf(run: ScheduledTaskRun): string {
  const productId = typeof run.payload['productId'] === 'string' ? canonicalUuid(run.payload['productId']) : undefined;
  if (Object.keys(run.payload).length !== 1 || productId === undefined) throw new PermanentHandlerError('An SLA recompute task without a product id', 'INVALID_PAYLOAD');
  return productId;
}
