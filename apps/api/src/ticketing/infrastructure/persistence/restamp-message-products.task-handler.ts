import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { RESTAMP_MESSAGE_PRODUCTS_TASK } from '../../application/restamp-message-products.js';
import type { RestampMessageProducts } from '../../application/restamp-message-products.js';

/** An ISO instant as `Date#toISOString` writes it (the migration that schedules the task). */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * The scheduler's handler of `ticketing.restamp-message-products` (ADR-0104 §6): stamps, in the organization of the task, the messages a replica of the
 * previous version wrote without their product, until the instant of its payload. A payload that is not exactly `{ until }` is a task this code never
 * schedules: it fails for good, never echoed.
 */
export class RestampMessageProductsTaskHandler implements ScheduledTaskHandler {
  readonly type = RESTAMP_MESSAGE_PRODUCTS_TASK;

  constructor(private readonly restamp: Pick<RestampMessageProducts, 'execute'>) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const until = run.payload['until'];
    const valid = Object.keys(run.payload).length === 1 && typeof until === 'string' && ISO_INSTANT.test(until) && !Number.isNaN(Date.parse(until));
    if (!valid) return Promise.reject(new PermanentHandlerError('A message product restamp task without its end', 'INVALID_PAYLOAD'));
    return this.restamp.execute(new Date(until));
  }
}
