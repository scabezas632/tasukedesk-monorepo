/**
 * ADR-0057: the products that know a contact, kept on the contact so that the directory lists them through an index instead of reading the tickets on every request. A product
 * knows a contact by an identity of the product (written with the contact itself), by a ticket in it or by one of its articles that they opened (ADR-0170 §10): this port records the
 * last two, from the ticket events and from the academy. Idempotent and commutative (a set, never a version): two products marked at once both stay, and a redelivered event changes
 * nothing. Ids only: nothing personal.
 */
export interface ContactKnownProducts {
  /** Nothing happens for a contact that does not exist in the tenant of the context, or for a value that is not an id. */
  markKnownIn(contactId: string, productId: string): Promise<void>;
}
