import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ContactTicketPresenceReader } from '../../contacts/application/ports/contact-ticket-presence.reader.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/**
 * Implements the contacts port `ContactTicketPresenceReader` (ADR-0032): whether a contact has a ticket in a product of the tenant of the context, discarded ones included (they wrote to it). One indexed read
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
}
