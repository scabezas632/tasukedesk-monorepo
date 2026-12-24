import { describe } from 'vitest';
import { InMemoryTicketActivity } from '../../../../../test/in-memory/in-memory-ticket-activity.js';
import { InMemoryTicketStatusHistoryReader } from '../../../../../test/in-memory/in-memory-ticket-status-history.reader.js';
import { ticketStatusHistoryContract } from './ticket-status-history.contract.js';

describe('InMemoryTicketStatusHistoryReader', () =>
  ticketStatusHistoryContract(() => {
    const store = new InMemoryTicketActivity();
    return Promise.resolve({ store, reader: new InMemoryTicketStatusHistoryReader(store), reset: () => Promise.resolve() });
  }));
