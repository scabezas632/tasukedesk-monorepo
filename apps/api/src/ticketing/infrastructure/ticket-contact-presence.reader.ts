import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ContactTicketPresenceReader } from '../../contacts/application/ports/contact-ticket-presence.reader.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/**
 * Implements the contacts port `ContactTicketPresenceReader` (ADR-0032, ADR-0057): whether a contact has a ticket in a product of the tenant of the context, discarded ones included (they wrote to it). One indexed read
 * (`contactId`, `productId`, ...), however many tickets there are. A value that is not an id has no tickets, and BSON UUIDs would throw on it.
 */
export class TicketContactPresenceReader implements ContactTicketPresenceReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async hasTicketIn(contactId: string, productId: string): Promise<boolean> {
    const contact = canonicalUuid(contactId);
    const product = canonicalUuid(productId);
    if (contact === undefined || product === undefined) return false;
    return (await this.tickets.findOne({ contactId: toBinary(contact), productId: toBinary(product) }, { projection: { _id: 1 } })) !== null;
  }

  /** Whose ticket it is, by its id (the `_id` index): what contacts asks when a ticket is classified out of triage, whose event names the ticket only. */
  async contactOfTicket(ticketId: string): Promise<Option<string>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None;
    const doc = await this.tickets.findOne({ _id: toBinary(id) }, { projection: { contactId: 1 } });
    return doc === null ? None : Some(fromBinary(doc.contactId));
  }

  /** The `To` of the ticket's replies (its contact as the ticket keeps it), by its id: what contacts compares with a contact's address when a reply bounced. */
  async replyRecipientOfTicket(ticketId: string): Promise<Option<string>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None;
    // Typed as what the projection may return: the anonymizer (Phase 4, ADR-0021) may leave `contact.pii` null, unset or empty.
    const doc: { contact?: { pii?: { email?: unknown } | null } } | null = await this.tickets.findOne({ _id: toBinary(id) }, { projection: { 'contact.pii.email': 1 } });
    const email = doc?.contact?.pii?.email;
    return typeof email === 'string' ? Some(email) : None; // an anonymized ticket keeps no address
  }
}
