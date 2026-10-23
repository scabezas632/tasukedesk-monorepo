import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ContactKnownProducts } from '../../application/ports/contact-known-products.js';
import type { ContactTicketPresenceReader } from '../../application/ports/contact-ticket-presence.reader.js';

const OPENED = 'ticketing.ticket-opened';
const IMPORTED = 'ticketing.ticket-imported';
const TRIAGED = 'ticketing.ticket-triaged';

/**
 * Contacts' reaction to the tickets (ADR-0057): once a contact has a ticket in a product, the product KNOWS the contact (ADR-0032), and the directory reads that from the
 * contact (`knownInProductIds`) instead of reading every ticket on every request. A ticket gets its product when it is opened in one, or when it is classified out of triage
 * (whose event names the ticket only, so ticketing is asked whose ticket it is), or when it is imported from another help desk (ADR-0078 §2: its own event, always with a product). Marking is a set addition: a redelivery or a second ticket changes nothing, and the inbox keeps
 * the effect to once. A payload that breaks its contract, or a classified ticket that does not exist, fails for good; nothing of the payload is echoed (golden rule 7).
 */
export class ContactKnownProductsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'contacts-known-products';
  readonly eventTypes = [OPENED, IMPORTED, TRIAGED] as const;

  constructor(
    private readonly known: ContactKnownProducts,
    private readonly presence: ContactTicketPresenceReader,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (event.type === OPENED) {
      const payload = ticketingEventSchemas[OPENED].safeParse(event.payload);
      if (!payload.success) throw new PermanentHandlerError(`The payload of ${OPENED} breaks its contract`, 'INVALID_PAYLOAD');
      const { contactId, productId } = payload.data;
      if (productId !== null) await this.known.markKnownIn(contactId, productId); // a ticket in triage has no product yet: its classification says it
      return;
    }
    if (event.type === IMPORTED) {
      const payload = ticketingEventSchemas[IMPORTED].safeParse(event.payload);
      if (!payload.success) throw new PermanentHandlerError(`The payload of ${IMPORTED} breaks its contract`, 'INVALID_PAYLOAD');
      await this.known.markKnownIn(payload.data.contactId, payload.data.productId);
      return;
    }
    const payload = ticketingEventSchemas[TRIAGED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${TRIAGED} breaks its contract`, 'INVALID_PAYLOAD');
    const contactId = await this.presence.contactOfTicket(payload.data.ticketId);
    if (contactId.isNone()) throw new PermanentHandlerError('The classified ticket does not exist', 'TICKET_NOT_FOUND');
    await this.known.markKnownIn(contactId.unwrap(), payload.data.productId);
  }
}
