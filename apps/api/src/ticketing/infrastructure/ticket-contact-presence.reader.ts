import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ContactTicketHolderReader } from '../../contacts/application/ports/contact-ticket-holder.reader.js';
import type { ContactTicketPresenceReader } from '../../contacts/application/ports/contact-ticket-presence.reader.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/** How many contacts one read of `withTickets` asks about. */
const HOLDER_BATCH = 500;

/**
 * Implements the contacts port `ContactTicketPresenceReader` (ADR-0032, ADR-0057): whether a contact has a ticket in a product of the tenant of the context, discarded ones included (they wrote to it). One indexed read
 * (`contactId`, `productId`, ...), however many tickets there are. A value that is not an id has no tickets, and BSON UUIDs would throw on it. Also implements
 * `ContactTicketHolderReader` (ADR-0115 §3): which contacts have any ticket, so deleting a product never takes a contact that has one.
 */
export class TicketContactPresenceReader implements ContactTicketPresenceReader, ContactTicketHolderReader {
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
    // Typed as what the projection may return: a ticket without its personal data (ADR-0191 §4) may have `contact.pii` null, unset or empty.
    const doc: { contact?: { pii?: { email?: unknown } | null } } | null = await this.tickets.findOne({ _id: toBinary(id) }, { projection: { 'contact.pii.email': 1 } });
    const email = doc?.contact?.pii?.email;
    return typeof email === 'string' ? Some(email) : None; // an anonymized ticket keeps no address
  }

  /** Those of the contacts that have a ticket of the tenant, any product or triage, any state: reads of the `contactId` index prefix, a batch of contacts at a time. */
  async withTickets(contactIds: readonly string[]): Promise<ReadonlySet<string>> {
    const ids = contactIds.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined);
    const holders = new Set<string>();
    for (let start = 0; start < ids.length; start += HOLDER_BATCH) {
      const batch = ids.slice(start, start + HOLDER_BATCH).map((id) => toBinary(id));
      const docs = await this.tickets.find({ contactId: { $in: batch } }, { projection: { contactId: 1 } });
      for (const doc of docs) holders.add(fromBinary(doc.contactId));
    }
    return holders;
  }
}
