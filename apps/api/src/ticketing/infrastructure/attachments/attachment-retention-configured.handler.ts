import { installationEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import { EXPIRE_ATTACHMENTS_TASK, expireTaskOf } from '../../application/attachment-expiry.js';

const EVENT = 'installation.attachment-retention-configured';

/**
 * ADR-0072 §10: `installation.attachment-retention-configured`, read from the outbox once an administrator saved the retention, schedules the expiry of the
 * organization at the instant of the save, so what they confirmed is deleted at the next run and not a day later. A daily run still pending is brought
 * forward (cancelled and scheduled again, one task per organization); one already running reads the policy again at its next run. Scheduling joins the
 * inbox transaction of this consumer, so a redelivered event changes nothing more.
 */
export class AttachmentRetentionConfiguredHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-attachment-expiry';
  readonly eventTypes = [EVENT] as const;

  constructor(private readonly scheduler: Scheduler) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!installationEventSchemas[EVENT].safeParse(event.payload).success) throw new PermanentHandlerError(`The payload of ${EVENT} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const scheduled = await this.scheduler.schedule(expireTaskOf(event.occurredAt));
    if (scheduled.created) return;
    if (await this.scheduler.cancelByKey(EXPIRE_ATTACHMENTS_TASK)) await this.scheduler.schedule(expireTaskOf(event.occurredAt));
  }
}
