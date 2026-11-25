import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { UNIFY_CUSTOM_FIELD_TASK } from '../../application/custom-field-unification-run.js';
import type { RunCustomFieldUnification } from '../../application/custom-field-unification-run.js';

/**
 * The scheduler's handler of `products.unify-custom-field` (ADR-0120 §5 «Unificar»): one run makes a share of the batches of the unification of the task, in the
 * task's tenant, and runs again at once (`RESCHEDULED`, keeping its per-unification key) while work remains, so it never holds a lane for long. The runner claims
 * it with a lease it renews while the run lasts; a run that dies leaves the lease to expire and the next one resumes from the stored state (every step is
 * idempotent). A failed run is retried with a long policy: the tickets of a product can take minutes, and a store that is down for a while must not leave the
 * field read only for good. A payload that is not exactly `{ unificationId }` is a task this code never schedules: it fails for good, and is never echoed.
 */
export class UnifyCustomFieldTaskHandler implements ScheduledTaskHandler {
  readonly type = UNIFY_CUSTOM_FIELD_TASK;
  readonly retry: RetryPolicy = { maxAttempts: 10, delaysMs: [30_000, 60_000, 300_000, 900_000, 3_600_000] };
  /** Long batched work of one type never takes every lane of a runner (as the Zendesk import, ADR-0079 §9). */
  readonly concurrency = 1;

  constructor(
    private readonly unification: Pick<RunCustomFieldUnification, 'execute'>,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const unificationId = typeof run.payload['unificationId'] === 'string' ? canonicalUuid(run.payload['unificationId']) : undefined;
    if (Object.keys(run.payload).length !== 1 || unificationId === undefined) throw new PermanentHandlerError('A custom field unification task without a unification id', 'INVALID_PAYLOAD');
    const outcome = await this.unification.execute({ tenantId: run.tenantId, unificationId });
    return outcome === 'MORE' ? TaskOutcome.rescheduled(this.clock.now()) : TaskOutcome.completed();
  }
}
