import { describe } from 'vitest';
import { InMemoryTicketCompanyTagsStore } from '../../../../../test/in-memory/in-memory-ticket-company-tags.store.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { ticketCompanyTagsStoreContract } from './ticket-company-tags.store.contract.js';

describe('InMemoryTicketCompanyTagsStore', () => {
  const tickets = new InMemoryTicketRepository();
  ticketCompanyTagsStoreContract(() =>
    Promise.resolve({
      store: new InMemoryTicketCompanyTagsStore(tickets),
      tickets,
      reset: () => {
        tickets.clear();
        return Promise.resolve();
      },
      companyTagIdsOf: (ticketId) => Promise.resolve(tickets.companyTagIdsOf(ticketId)),
    }),
  );
});
