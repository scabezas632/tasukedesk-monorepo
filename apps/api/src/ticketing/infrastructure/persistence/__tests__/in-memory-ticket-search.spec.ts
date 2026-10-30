import { describe } from 'vitest';
import { InMemoryMessageRepository } from '../../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketSearch } from '../../../../../test/in-memory/in-memory-ticket-search.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { ticketSearchContract } from './ticket-search.contract.js';

describe('InMemoryTicketSearch', () => {
  const tickets = new InMemoryTicketRepository();
  const messages = new InMemoryMessageRepository();
  // Whole words only: no stemming, so the stemming cases are the Mongo adapter's alone.
  ticketSearchContract(
    () =>
      Promise.resolve({
        search: new InMemoryTicketSearch(tickets, messages),
        tickets,
        messages,
        reset: () => {
          tickets.clear();
          messages.clear();
          return Promise.resolve();
        },
      }),
    { engine: 'text', stemming: false, accentedStems: false, prefixesAndTypos: false, messages: true, markdownSearchForm: true },
  );
});
