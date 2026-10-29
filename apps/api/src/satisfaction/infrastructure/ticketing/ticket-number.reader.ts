import type { TicketRepository } from '../../../ticketing/domain/ticket.repository.js';
import type { TicketNumberReader } from '../../application/ports/ticket-number.reader.js';

export class RepositoryTicketNumberReader implements TicketNumberReader {
  constructor(private readonly tickets: TicketRepository) {}

  async numberOf(ticketId: string): Promise<string | undefined> {
    const found = await this.tickets.findById(ticketId);
    return found.isSome() ? String(found.unwrap().toSnapshot().number) : undefined;
  }
}
