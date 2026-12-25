/**
 * Who reads the articles of a product (ADR-0170 §10): whoever opens one is known to that product, so its administrator finds them among its contacts and erases what they read, also
 * when they came through the widget of a group and never opened a ticket. Implemented by contacts, as a ticket in the product already does (ADR-0057). Said again, it changes nothing.
 */
export interface KnowledgeReaderDirectory {
  markKnownIn(contactId: string, productId: string): Promise<void>;
}
