import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TicketRepository } from '../../../ticketing/domain/ticket.repository.js';
import type { RequestTicketDirectory } from '../../application/ports/request-ticket.directory.js';
import type { RequestTicket } from '../../domain/personal-data-request.js';

/** Only the id and the number leave ticketing: the officer has no access to the tickets (ADR-0191 §2). */
export class RepositoryRequestTicketDirectory implements RequestTicketDirectory {
  constructor(private readonly tickets: Pick<TicketRepository, 'findByNumber'>) {}

  async findByNumber(number: string): Promise<Option<RequestTicket>> {
    const found = await this.tickets.findByNumber(number);
    return found.isNone() ? None : Some({ id: found.unwrap().id, number: found.unwrap().number });
  }
}
