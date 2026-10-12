import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import { systemNoticeTaskOf } from '../../application/system-notice-task.js';
import { SystemNoticeKind } from '../../application/system-notice.policy.js';

const EVENT = 'ticketing.ticket-opened';

/**
 * ADR-0050 §5: `TicketOpened`, read from the outbox once the ticket exists, schedules the acknowledgement of a new e-mail ticket of a product (a follow-up of a
 * CLOSED ticket included, §4.1). Never for the widget or the API, never in triage (§4: no product, no template), never for a split (the customer sent nothing new).
 * Whether it leaves is `SendSystemNotice`'s to decide; scheduling joins the inbox transaction of this consumer, so a redelivered event schedules it once.
 */
export class TicketOpenedAcknowledgementHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-acknowledgement';
  readonly eventTypes = [EVENT] as const;

  constructor(private readonly scheduler: Scheduler) {}

  async handle(event: EventEnvelope): Promise<void> {
    const parsed = ticketingEventSchemas[EVENT].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError('The payload of ticketing.ticket-opened breaks its contract', 'INVALID_PAYLOAD'); // never echoes it
    const opened = parsed.data;
    if (opened.source !== 'EMAIL' || opened.productId === null || opened.originKind === 'SPLIT') return;
    await this.scheduler.schedule(systemNoticeTaskOf({ ticketId: opened.ticketId, messageId: opened.messageId, kind: SystemNoticeKind.ACKNOWLEDGEMENT }, event.occurredAt));
  }
}
