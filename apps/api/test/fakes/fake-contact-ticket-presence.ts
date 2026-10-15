import type { ContactTicketPresenceReader } from '../../src/contacts/application/ports/contact-ticket-presence.reader.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';

/** Remembers which contacts have a ticket in which product, so a test can say who a product knows by its tickets, and whose each ticket is. */
export class FakeContactTicketPresence implements ContactTicketPresenceReader {
  private readonly pairs = new Set<string>();
  private readonly owners = new Map<string, string>();
  readonly asked: Array<{ contactId: string; productId: string }> = [];

  add(contactId: string, productId: string): void {
    this.pairs.add(`${contactId}|${productId}`);
  }

  addTicket(ticketId: string, contactId: string): void {
    this.owners.set(ticketId, contactId);
  }

  hasTicketIn(contactId: string, productId: string): Promise<boolean> {
    this.asked.push({ contactId, productId });
    return Promise.resolve(this.pairs.has(`${contactId}|${productId}`));
  }

  contactOfTicket(ticketId: string): Promise<Option<string>> {
    const contactId = this.owners.get(ticketId);
    return Promise.resolve(contactId === undefined ? None : Some(contactId));
  }
}
