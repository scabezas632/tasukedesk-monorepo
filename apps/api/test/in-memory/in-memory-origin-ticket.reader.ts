import type { OriginTicket, OriginTicketReader } from '../../src/ticketing/application/ports/origin-ticket.reader.js';
import type { TicketDependencyRepository } from '../../src/ticketing/domain/ticket-dependency.repository.js';
import type { TicketRepository } from '../../src/ticketing/domain/ticket.repository.js';

/** Same contract as the Mongo reader (ADR-0147 §2): the origin of the dependency, else the ticket it was moved or split from. */
export class InMemoryOriginTicketReader implements OriginTicketReader {
  constructor(
    private readonly tickets: Pick<TicketRepository, 'findById'>,
    private readonly dependencies: Pick<TicketDependencyRepository, 'findByDependentTicket'>,
  ) {}

  async originsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, OriginTicket>> {
    const origins = new Map<string, OriginTicket>();
    for (const id of ticketIds) {
      const dependency = await this.dependencies.findByDependentTicket(id);
      const linked = (await this.tickets.findById(id)).map((ticket) => ticket.origin?.ticketId).unwrapOr(undefined);
      const originId = dependency.isSome() ? dependency.unwrap().originTicketId : linked;
      const origin = originId === undefined ? undefined : await this.tickets.findById(originId);
      if (origin === undefined || origin.isNone()) continue;
      const { id: ticketId, source, productId, contactId, contact, frozenAt } = origin.unwrap().toSnapshot();
      origins.set(id, { ticketId, source, productId, contact: { contactId, displayName: contact.displayName, companyId: contact.companyId }, ...(frozenAt instanceof Date ? { frozenAt } : {}) });
    }
    return origins;
  }
}
