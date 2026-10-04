import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { describe, ticketRepositoryContract } from './ticket.repository.contract.js';

describe('InMemoryTicketRepository', () => {
  const repository = new InMemoryTicketRepository();
  ticketRepositoryContract(() => Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()), outboxRows: () => Promise.resolve(repository.outbox.length) }));
});
