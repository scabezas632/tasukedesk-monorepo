/**
 * What the contacts context asks of the tickets (ADR-0032, updated): whether a contact has at least one ticket in a product. A product KNOWS a contact once a token of the product
 * identified them or once they have written to it, so a contact that only ever came by e-mail or by the product's backend is still one its administrator can link to a company.
 * Implemented by the ticketing context, which owns the tickets; contacts never import it.
 */
export interface ContactTicketPresenceReader {
  hasTicketIn(contactId: string, productId: string): Promise<boolean>;
}
