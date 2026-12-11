import { describe } from 'vitest';
import { InMemoryTicketMigrationRepository } from '../../../../../test/in-memory/in-memory-ticket-migration.repository.js';
import { ticketMigrationRepositoryContract } from './ticket-migration.repository.contract.js';

describe('InMemoryTicketMigrationRepository', () => {
  ticketMigrationRepositoryContract(() => {
    const repository = new InMemoryTicketMigrationRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
