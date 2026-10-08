import type { ContactTicketPresenceReader } from '../../src/contacts/application/ports/contact-ticket-presence.reader.js';

/** Remembers which contacts have a ticket in which product, so a test can say who a product knows by its tickets. */
export class FakeContactTicketPresence implements ContactTicketPresenceReader {
  private readonly pairs = new Set<string>();
  readonly asked: Array<{ contactId: string; productId: string }> = [];

  add(contactId: string, productId: string): void {
    this.pairs.add(`${contactId}|${productId}`);
  }

  hasTicketIn(contactId: string, productId: string): Promise<boolean> {
    this.asked.push({ contactId, productId });
    return Promise.resolve(this.pairs.has(`${contactId}|${productId}`));
  }
}
