import { describe } from 'vitest';
import { InMemoryTicketRelationRepository } from '../../../../../test/in-memory/in-memory-ticket-relation.repository.js';
import { ticketRelationRepositoryContract } from './ticket-relation.repository.contract.js';

describe('InMemoryTicketRelationRepository', () => {
  ticketRelationRepositoryContract(() => {
    const repository = new InMemoryTicketRelationRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
