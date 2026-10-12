import { describe } from 'vitest';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryTriageQueueReader } from '../../../../../test/in-memory/in-memory-triage-queue.reader.js';
import { triageQueueReaderContract } from './triage-queue.reader.contract.js';

describe('InMemoryTriageQueueReader', () => {
  const tickets = new InMemoryTicketRepository();
  triageQueueReaderContract(() =>
    Promise.resolve({
      reader: new InMemoryTriageQueueReader(tickets),
      tickets,
      reset: () => {
        tickets.clear();
        return Promise.resolve();
      },
    }),
  );
});
