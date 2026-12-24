import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { LinkReadingsToTicket } from '../../application/article-readings.js';

const OPENED = 'ticketing.ticket-opened';

/**
 * The academy's reaction to a ticket (ADR-0170 §4, §11): what its customer read just before is told next to it. Only for a ticket a customer wrote: an internal request, and one that an agent
 * split or moved from another, was opened by nobody who read anything. A ticket in triage has no product, and so no articles. Linking is a set addition, so a redelivery changes nothing.
 */
export class ArticleReadingsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'knowledge-article-readings';
  readonly eventTypes = [OPENED] as const;

  constructor(private readonly link: Pick<LinkReadingsToTicket, 'execute'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = ticketingEventSchemas[OPENED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${OPENED} breaks its contract`, 'INVALID_PAYLOAD');
    const { ticketId, productId, contactId, source, originKind } = payload.data;
    if (productId === null || source === 'INTERNAL' || originKind === 'MOVE' || originKind === 'SPLIT') return;
    await this.link.execute({ ticketId, productId, contactId, openedAt: event.occurredAt });
  }
}
