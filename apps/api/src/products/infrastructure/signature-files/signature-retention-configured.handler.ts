import { installationEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import { EXPIRE_SIGNATURE_ATTACHMENTS_TASK, expireSignatureAttachmentsTaskOf } from '../../application/signature-attachment-expiry.js';

const EVENT = 'installation.attachment-retention-configured';

/**
 * ADR-0072 §10 for the signature files (ADR-0087 §5): once an administrator saved the retention, the purge of the organization's detached signature files
 * is scheduled at the instant of the save, as ticketing's `AttachmentRetentionConfiguredHandler` does for the ticket attachments (it also starts the purge of
 * an organization that detached files before any purge was scheduled). A daily run still pending is brought forward; one running reads the policy again at
 * its next run. Scheduling joins the inbox transaction of this consumer, so a redelivered event changes nothing more.
 */
export class SignatureRetentionConfiguredHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'products-signature-file-expiry';
  readonly eventTypes = [EVENT] as const;

  constructor(private readonly scheduler: Scheduler) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!installationEventSchemas[EVENT].safeParse(event.payload).success) throw new PermanentHandlerError(`The payload of ${EVENT} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const scheduled = await this.scheduler.schedule(expireSignatureAttachmentsTaskOf(event.occurredAt));
    if (scheduled.created) return;
    if (await this.scheduler.cancelByKey(EXPIRE_SIGNATURE_ATTACHMENTS_TASK)) await this.scheduler.schedule(expireSignatureAttachmentsTaskOf(event.occurredAt));
  }
}
