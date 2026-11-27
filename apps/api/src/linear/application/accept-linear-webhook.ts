import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Ok } from '../../shared/kernel/result.js';
import type { LinearConnection } from '../domain/linear-connection.js';
import type { LinearConnectionRepository } from '../domain/linear-connection.repository.js';
import type { LinearWebhookDelivery } from './linear-webhook-events.js';
import type { LinearWebhookDeliveries } from './ports/linear-webhook-deliveries.js';

/** The task that processes one accepted delivery (ADR-0124 §7): the webhook is answered at once, its work runs after, retried by the scheduler. */
export const PROCESS_LINEAR_WEBHOOK_TASK = 'linear.process-webhook';
/** One task per delivery, whatever schedules it. `deliveryId` is the canonical (lower-case) id the gate answers. */
export const linearWebhookTaskKeyOf = (deliveryId: string): string => `linear-webhook:${deliveryId}`;

export type LinearWebhookAcceptance = 'ACCEPTED' | 'DUPLICATE' | 'IGNORED';
type IgnoredReason = 'NOT_CONNECTED' | 'OWN_CHANGE' | 'REVOKED';

export interface AcceptLinearWebhookDeps {
  readonly connections: Pick<LinearConnectionRepository, 'find'>;
  readonly deliveries: LinearWebhookDeliveries;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * Whether the app itself made the change (ADR-0124 §7: Tasuke's own changes are ignored when they come back, so nothing loops). With `actor=app` Tasuke acts
 * as the app user whose `viewer.id` the connection keeps (`appActorId`): a change whose actor is that user, or a comment that user wrote, is the app's.
 * ASSUMPTION: Linear documents that actor=app mutations «will be performed by the app» (linear.app/developers/oauth-actor-authorization) but not how they
 * appear in a webhook's `actor` (schema: `UserActorWebhookPayload` or `OauthClientActorWebhookPayload`, each with an `id`); both ids are compared with the
 * app user. The comments Tasuke posted are also known by their ids (`linear_comment_links`), which the comment sync checks too (T6).
 */
function ownChange(connection: LinearConnection, delivery: LinearWebhookDelivery): boolean {
  const app = connection.appActorId;
  return delivery.actorId === app || (delivery.event.kind === 'COMMENT' && delivery.event.userId === app);
}

/**
 * ADR-0124 §7, the inbox of Linear's webhooks, in the organization the workspace resolved to: a verified delivery of the CONNECTED workspace is recorded once
 * (idempotent by `Linear-Delivery`) and one `linear.process-webhook` task is scheduled in the same unit of work; the caller answers Linear at once. A
 * delivery already recorded is a duplicate; while its work is not done (its event still kept) its task is scheduled again under the same dedupe key, a
 * no-op while that task is pending or running, so a delivery recorded without a task recovers on Linear's next retry. One of no connection (or another workspace), one the app itself made, or anything but the
 * revocation of the app while the connection is REVOKED is ignored: answered, never recorded. Logged with ids and closed codes only: never a comment's body
 * nor its author.
 */
export class AcceptLinearWebhook {
  constructor(private readonly deps: AcceptLinearWebhookDeps) {}

  async execute(command: { readonly actor: ActorRef; readonly delivery: LinearWebhookDelivery }): Promise<LinearWebhookAcceptance> {
    const { delivery } = command;
    const found = await this.deps.connections.find();
    if (found.isNone() || found.unwrap().workspace.id !== delivery.workspaceId) return this.ignored(delivery, 'NOT_CONNECTED');
    const connection = found.unwrap();
    if (ownChange(connection, delivery)) return this.ignored(delivery, 'OWN_CHANGE');
    if (connection.status === 'REVOKED' && delivery.event.kind !== 'APP_REVOKED') return this.ignored(delivery, 'REVOKED');

    const now = this.deps.clock.now();
    // `deliveryId` is canonical (lower case, `linearDeliveryIdSchema`): the lookup, the record, the payload and the dedupe key all use this one value.
    const { deliveryId } = delivery;
    const accepted = await this.deps.unitOfWork.run(async () => {
      // Looked up first: Linear's retries come minutes apart, so only two copies racing reach the unique index, and the loser fails for Linear to retry.
      const recorded = await this.deps.deliveries.find(deliveryId);
      if (recorded.isSome()) {
        if (recorded.unwrap().event !== null) await this.schedule(deliveryId, now); // its work is not done: make sure a task drives it
        return Ok<LinearWebhookAcceptance>('DUPLICATE');
      }
      await this.deps.deliveries.record({ deliveryId, workspaceId: delivery.workspaceId, receivedAt: now, event: delivery.event });
      await this.schedule(deliveryId, now);
      return Ok<LinearWebhookAcceptance>('ACCEPTED');
    });
    return accepted.unwrap();
  }

  /** Under the delivery's dedupe key: scheduling again while its task is pending or running changes nothing. */
  private async schedule(deliveryId: string, now: Date): Promise<void> {
    await this.deps.scheduler.schedule({ type: PROCESS_LINEAR_WEBHOOK_TASK, payload: { deliveryId }, runAt: now, dedupeKey: linearWebhookTaskKeyOf(deliveryId) });
  }

  private ignored(delivery: LinearWebhookDelivery, reason: IgnoredReason): LinearWebhookAcceptance {
    this.deps.logger.info('linear_webhook_ignored', { deliveryId: delivery.deliveryId, kind: delivery.event.kind, reason });
    return 'IGNORED';
  }
}
