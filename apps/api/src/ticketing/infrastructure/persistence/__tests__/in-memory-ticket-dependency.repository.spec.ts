import { describe } from 'vitest';
import { InMemoryTicketDependencyRepository } from '../../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { ticketDependencyRepositoryContract } from './ticket-dependency.repository.contract.js';

describe('InMemoryTicketDependencyRepository', () => {
  ticketDependencyRepositoryContract(() => {
    const repository = new InMemoryTicketDependencyRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
