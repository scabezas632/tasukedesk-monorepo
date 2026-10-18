import { describe } from 'vitest';
import { InMemoryTicketActivity } from '../../../../../test/in-memory/in-memory-ticket-activity.js';
import { ticketActivityStoreContract } from './ticket-activity.contract.js';

describe('InMemoryTicketActivity', () =>
  ticketActivityStoreContract(() => {
    let store = new InMemoryTicketActivity();
    return Promise.resolve({
      get store() { return store; },
      reset: () => {
        store = new InMemoryTicketActivity();
        return Promise.resolve();
      },
    });
  }));
