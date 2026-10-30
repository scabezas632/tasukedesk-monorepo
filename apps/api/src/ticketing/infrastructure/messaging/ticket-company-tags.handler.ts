import { productsTagEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { RefreshTicketCompanyTags } from '../../application/refresh-ticket-company-tags.js';

const COMPANY_TAGS_CHANGED = 'products.company-tags-changed';
/** What gives a ticket its company (ADR-0041) or its product (opened, imported, triaged): each may change the tags its company has in it. */
const TICKET_EVENTS = ['ticketing.ticket-company-changed', 'ticketing.ticket-opened', 'ticketing.ticket-imported', 'ticketing.ticket-triaged'] as const;
type TicketEvent = (typeof TICKET_EVENTS)[number];
const isTicketEvent = (type: string): type is TicketEvent => (TICKET_EVENTS as readonly string[]).includes(type);

/**
 * ADR-0091 §4: keeps the inbox's read field `companyTagIds` from the outbox. A change of a company's tags in a product refreshes every ticket of that company there; a
 * ticket that changed company, or got a product (opened, imported, triaged), is refreshed alone. Each refresh reads the current state (never the set the event carried),
 * so a repeated, late or out-of-order event converges. Idempotent twice over: the inbox drops a redelivery, and a refresh again writes the same set. A payload that breaks
 * its contract fails for good without being echoed; a fault of the store is thrown so that the dispatcher retries.
 */
export class TicketCompanyTagsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-company-tags';
  readonly eventTypes = [COMPANY_TAGS_CHANGED, ...TICKET_EVENTS] as const;

  constructor(private readonly refresh: RefreshTicketCompanyTags) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (event.type === COMPANY_TAGS_CHANGED) {
      const parsed = productsTagEventSchemas[COMPANY_TAGS_CHANGED].safeParse(event.payload);
      if (!parsed.success) throw new PermanentHandlerError(`The payload of ${COMPANY_TAGS_CHANGED} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
      await this.refresh.ofCompany(parsed.data.productId, parsed.data.companyId);
      return;
    }
    if (!isTicketEvent(event.type)) return;
    const parsed = ticketingEventSchemas[event.type].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    // A ticket opened in triage has no product, so no company tags: there is nothing to read until it is triaged.
    if (event.type === 'ticketing.ticket-opened' && parsed.data.productId === null) return;
    await this.refresh.ofTicket(parsed.data.ticketId);
  }
}
