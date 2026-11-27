import { z } from 'zod';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { PROCESS_LINEAR_WEBHOOK_TASK } from '../../application/accept-linear-webhook.js';
import type { LinearWebhookDispatcher } from '../../application/linear-webhook-router.js';
import type { LinearWebhookDeliveries } from '../../application/ports/linear-webhook-deliveries.js';
import { LINEAR_ISSUE_RETRY } from './linear-ticket-issue.handlers.js';

/** The delivery id only: the event is read from the inbox when the task runs (golden rule 7: no text in a task). */
const payloadSchema = z.strictObject({ deliveryId: z.uuid() });

/** The work of a delivery retries on the policy of the creation of an issue (ADR-0124 §2): six attempts over about 1 h 42 min. The same object, not a copy. */
export const LINEAR_WEBHOOK_RETRY: RetryPolicy = LINEAR_ISSUE_RETRY;

export interface LinearWebhookTaskHandlerDeps {
  readonly deliveries: LinearWebhookDeliveries;
  readonly router: LinearWebhookDispatcher;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * The scheduler's handler of `linear.process-webhook` (ADR-0124 §7), in the organization of the delivery: reads the event the inbox kept, hands it to the
 * `LinearWebhookRouter`, and once its work is done drops the event from the inbox (the record stays, so a retry of Linear is still a duplicate). A retry the
 * work asks for keeps the event, except on the last attempt: the work is given up then (logged), so the event is dropped too, and a comment's text is kept
 * no longer than its work. A delivery no longer kept, or already processed, is done.
 */
export class LinearWebhookTaskHandler implements ScheduledTaskHandler {
  readonly type = PROCESS_LINEAR_WEBHOOK_TASK;
  readonly retry = LINEAR_WEBHOOK_RETRY;

  constructor(private readonly deps: LinearWebhookTaskHandlerDeps) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const parsed = payloadSchema.safeParse(run.payload);
    if (!parsed.success) throw new PermanentHandlerError('A Linear webhook task with an invalid payload', 'INVALID_PAYLOAD'); // never echoes it
    const { deliveryId } = parsed.data;
    const found = await this.deps.deliveries.find(deliveryId);
    if (found.isNone()) {
      this.deps.logger.info('linear_webhook_delivery_gone', { deliveryId });
      return TaskOutcome.completed();
    }
    const { event, workspaceId } = found.unwrap();
    if (event === null) return TaskOutcome.completed();
    const { receivedAt } = found.unwrap();
    const outcome = await this.deps.router.route(event, { tenantId: run.tenantId, deliveryId, workspaceId, receivedAt });
    if (outcome.kind === 'RETRY') {
      if (run.attempt >= this.retry.maxAttempts) {
        this.deps.logger.warn('linear_webhook_given_up', { deliveryId, kind: event.kind });
        await this.deps.deliveries.markProcessed(deliveryId, this.deps.clock.now());
      }
      return TaskOutcome.retry(outcome.at);
    }
    await this.deps.deliveries.markProcessed(deliveryId, this.deps.clock.now());
    return TaskOutcome.completed();
  }
}
