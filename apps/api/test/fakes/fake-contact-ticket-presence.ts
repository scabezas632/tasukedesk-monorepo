import type { ContactTicketPresenceReader } from '../../src/contacts/application/ports/contact-ticket-presence.reader.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';

/** Remembers which contacts have a ticket in which product, so a test can say who a product knows by its tickets, whose each ticket is and where its replies go. */
export class FakeContactTicketPresence implements ContactTicketPresenceReader {
  private readonly pairs = new Set<string>();
  private readonly owners = new Map<string, string>();
  private readonly recipients = new Map<string, string>();
  readonly asked: Array<{ contactId: string; productId: string }> = [];

  add(contactId: string, productId: string): void {
    this.pairs.add(`${contactId}|${productId}`);
  }

  /** `recipient`: the address the ticket's replies go to (its contact as the ticket keeps it). */
  addTicket(ticketId: string, contactId: string, recipient?: string): void {
    this.owners.set(ticketId, contactId);
    if (recipient !== undefined) this.recipients.set(ticketId, recipient);
  }

  hasTicketIn(contactId: string, productId: string): Promise<boolean> {
    this.asked.push({ contactId, productId });
    return Promise.resolve(this.pairs.has(`${contactId}|${productId}`));
  }

  replyRecipientOfTicket(ticketId: string): Promise<Option<string>> {
    const recipient = this.recipients.get(ticketId);
    return Promise.resolve(recipient === undefined ? None : Some(recipient));
  }

  contactOfTicket(ticketId: string): Promise<Option<string>> {
    const contactId = this.owners.get(ticketId);
    return Promise.resolve(contactId === undefined ? None : Some(contactId));
  }
}
