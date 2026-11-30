import { z } from 'zod';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { PROCESS_LINEAR_WEBHOOK_TASK } from '../../application/accept-linear-webhook.js';
import type { LinearWebhookKind } from '../../application/linear-webhook-events.js';
import type { LinearWebhookDispatcher, LinearWebhookOutcome } from '../../application/linear-webhook-router.js';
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
 * work asks for, or a fault it throws, keeps the event for the next attempt; on the last attempt the work is given up instead (logged with the delivery, the
 * kind and a closed reason, a fault by its class only): the event is dropped, so a comment's text is kept no longer than its work, and the task is done. Work
 * that fails for good (`PermanentHandlerError`) drops the event the same way and fails the task. A delivery no longer kept, or already processed, is done.
 *
 * A duplicate of the delivery (Linear's retry, AcceptLinearWebhook) schedules this task again under the same dedupe key only while the event is still kept:
 * pending or running, the key is held and nothing new is scheduled; done or given up, the event is gone and nothing is scheduled at all. The one exception is
 * a worker that dies during the last attempt (the runner fails the task when its lease expires, before this handler could drop the event): a duplicate then
 * schedules one fresh task, on purpose, so the delivery is still worked (Linear retries three times at most).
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
    const { event, workspaceId, receivedAt } = found.unwrap();
    if (event === null) return TaskOutcome.completed();
    const lastAttempt = run.attempt >= this.retry.maxAttempts;
    let outcome: LinearWebhookOutcome;
    try {
      outcome = await this.deps.router.route(event, { tenantId: run.tenantId, deliveryId, workspaceId, receivedAt });
    } catch (error) {
      const errorName = error instanceof Error ? error.name : 'Unknown';
      if (error instanceof PermanentHandlerError) {
        // Never tried again (the runner fails the task): the event goes now, so a duplicate finds nothing left to schedule.
        await this.givenUp(deliveryId, event.kind, { reason: 'PERMANENT', errorName });
        throw error;
      }
      if (!lastAttempt) throw error; // the scheduler retries it, the event kept
      return this.givenUp(deliveryId, event.kind, { reason: 'FAULT', errorName });
    }
    if (outcome.kind === 'RETRY') return lastAttempt ? this.givenUp(deliveryId, event.kind, { reason: 'RETRY' }) : TaskOutcome.retry(outcome.at);
    await this.deps.deliveries.markProcessed(deliveryId, this.deps.clock.now());
    return TaskOutcome.completed();
  }

  /**
   * The work is not tried again, and the event goes with it (so a duplicate delivery finds nothing left to schedule), logged with a closed reason: the last
   * attempt asked for a retry (`RETRY`) or threw (`FAULT`), and the task completes; or, at any attempt, the work threw a `PermanentHandlerError`
   * (`PERMANENT`), and the caller rethrows it so the runner fails the task.
   */
  private async givenUp(deliveryId: string, kind: LinearWebhookKind, why: { readonly reason: 'RETRY' | 'FAULT' | 'PERMANENT'; readonly errorName?: string }): Promise<TaskOutcome> {
    this.deps.logger.warn('linear_webhook_given_up', { deliveryId, kind, ...why });
    await this.deps.deliveries.markProcessed(deliveryId, this.deps.clock.now());
    return TaskOutcome.completed();
  }
}
