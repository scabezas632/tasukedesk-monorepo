import type { Option } from '../../../shared/kernel/result.js';

/**
 * What the contacts context asks of the tickets (ADR-0032, updated; ADR-0057): whether a contact has at least one ticket in a product, whose a ticket is, and where its replies go. A product KNOWS a
 * contact once a token of the product identified them or once they have written to it, so a contact that only ever came by e-mail or by the product's backend is still one its
 * administrator can link to a company and its agents can find in the directory. Implemented by the ticketing context, which owns the tickets; contacts never import it.
 */
export interface ContactTicketPresenceReader {
  hasTicketIn(contactId: string, productId: string): Promise<boolean>;
  /** The contact a ticket of the tenant of the context belongs to; `None` for a ticket that does not exist and for a value that is not an id. */
  contactOfTicket(ticketId: string): Promise<Option<string>>;
  /**
   * The address the replies of a ticket of the tenant go to (ADR-0061 §8): its contact as the ticket keeps it. Personal data, only compared with the contact's
   * current address. `None` for a ticket that does not exist and for a value that is not an id.
   */
  replyRecipientOfTicket(ticketId: string): Promise<Option<string>>;
}
