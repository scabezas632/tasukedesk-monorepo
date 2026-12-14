import { describe } from 'vitest';
import { InMemoryOriginTicketReader } from '../../../../../test/in-memory/in-memory-origin-ticket.reader.js';
import { InMemoryTicketDependencyRepository } from '../../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { originTicketReaderContract } from './origin-ticket.reader.contract.js';

describe('InMemoryOriginTicketReader', () => {
  originTicketReaderContract(() => {
    const tickets = new InMemoryTicketRepository();
    const dependencies = new InMemoryTicketDependencyRepository();
    return Promise.resolve({ reader: new InMemoryOriginTicketReader(tickets, dependencies), tickets, dependencies, reset: () => Promise.resolve() });
  });
});
