import type { ContactRepository } from '../../contacts/domain/contact.repository.js';
import type { TicketTextRedaction, TicketTexts } from '../application/ports/ticket-texts.reader.js';
import { redactionWith } from '../application/ticket-text.js';
import type { TicketSnapshot } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';

export interface TicketTextSources {
  readonly tickets: Pick<TicketRepository, 'findById'>;
  readonly contacts: Pick<ContactRepository, 'findById'>;
}

/**
 * `TicketTexts` over the stores of the ticketing and contacts contexts, in the organization of the request (ADR-0104 §4, ADR-0070 §6). The contacts' e-mails
 * are read only to build the redaction, which keeps them: they never leave here. Contacts keep no phone number, so there is none to replace.
 */
export class StoreTicketTexts implements TicketTexts {
  constructor(private readonly sources: TicketTextSources) {}

  async redactionOf(ticketIds: readonly string[], mark: string): Promise<TicketTextRedaction> {
    const tickets: TicketSnapshot[] = [];
    for (const ticketId of ticketIds) {
      const found = await this.sources.tickets.findById(ticketId);
      if (found.isSome()) tickets.push(found.unwrap().toSnapshot());
    }
    return this.redactionOfTickets(tickets, mark);
  }

  async redactionOfTickets(tickets: readonly TicketSnapshot[], mark: string): Promise<TicketTextRedaction> {
    const addresses = new Set<string>();
    for (const ticket of tickets) {
      addresses.add(ticket.contact.email);
      const contact = await this.sources.contacts.findById(ticket.contactId);
      if (contact.isSome()) addresses.add(contact.unwrap().toSnapshot().email);
    }
    return redactionWith([...addresses], mark);
  }
}
