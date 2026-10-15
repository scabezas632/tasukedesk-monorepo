import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { RecomputeSlaDueInstants } from '../../application/recompute-sla-due-instants.js';
import { RECOMPUTE_SLA_DUE_TASK } from '../../application/sla-recompute-task.js';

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
    const productId = typeof run.payload['productId'] === 'string' ? canonicalUuid(run.payload['productId']) : undefined;
    if (Object.keys(run.payload).length !== 1 || productId === undefined) throw new PermanentHandlerError('An SLA recompute task without a product id', 'INVALID_PAYLOAD');
    const { complete } = await this.recompute.execute({ tenantId: run.tenantId, productId });
    // The calendar kept changing while it ran: run again at once, as the same task (its per-product key stays), instead of reporting it done.
    return complete ? TaskOutcome.completed() : TaskOutcome.rescheduled(this.clock.now());
  }
}
