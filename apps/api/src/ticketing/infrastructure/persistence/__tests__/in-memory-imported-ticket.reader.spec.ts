import { describe } from 'vitest';
import { InMemoryImportedTicketReader } from '../../../../../test/in-memory/in-memory-imported-ticket.reader.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { importedTicketReaderContract } from './imported-ticket.reader.contract.js';

describe('InMemoryImportedTicketReader', () => {
  const tickets = new InMemoryTicketRepository();
  importedTicketReaderContract(() =>
    Promise.resolve({
      reader: new InMemoryImportedTicketReader(tickets),
      tickets,
      reset: () => {
        tickets.clear();
        return Promise.resolve();
      },
    }),
  );
});
