import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TicketNotFoundError } from '../../domain/ticketing.errors.js';
import type { ApplyReplyDeliveredEffects } from '../../application/apply-reply-delivered-effects.js';

const EVENT = 'ticketing.reply-delivered';

/**
 * Golden rule 4: the side effects of a reply follow `ReplyDelivered`, never its scheduling. Runs `ApplyReplyDeliveredEffects` once per event (the inbox of
 * this consumer), at the instant of the event. A payload that breaks its contract, or a ticket that does not exist, fails for good; a conflict is thrown
 * so that the dispatcher retries.
 */
export class ReplyDeliveredHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-reply-delivered-effects';
  readonly eventTypes = [EVENT] as const;

  constructor(private readonly apply: ApplyReplyDeliveredEffects) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = ticketingEventSchemas[EVENT].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError('The payload of ticketing.reply-delivered breaks its contract', 'INVALID_PAYLOAD'); // never echoes it
    const result = await this.apply.execute({ tenantId: event.tenantId, ticketId: payload.data.ticketId, messageId: payload.data.messageId, deliveredAt: event.occurredAt });
    if (result.isOk()) return;
    const error = result.unwrapErr();
    if (error instanceof TicketNotFoundError) throw new PermanentHandlerError('The ticket of a delivered reply does not exist', error.code);
    throw error;
  }
}
