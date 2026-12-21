import { describe } from 'vitest';
import { InMemoryTicketListReader } from '../../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { ticketListColumnOrderContract } from './ticket-list-column-order.contract.js';
import { ticketListReaderContract } from './ticket-list.reader.contract.js';
import type { TicketListReaderWorld } from './ticket-list.reader.contract.js';

describe('InMemoryTicketListReader', () => {
  const tickets = new InMemoryTicketRepository();
  const make = (): Promise<TicketListReaderWorld> =>
    Promise.resolve({
      reader: new InMemoryTicketListReader(tickets),
      tickets,
      reset: () => {
        tickets.clear();
        return Promise.resolve();
      },
      setCompanyTagIds: (ticketId, tagIds) => {
        tickets.setCompanyTagIds(ticketId, tagIds);
        return Promise.resolve();
      },
    });
  ticketListReaderContract(make);
  ticketListColumnOrderContract(make);
});
