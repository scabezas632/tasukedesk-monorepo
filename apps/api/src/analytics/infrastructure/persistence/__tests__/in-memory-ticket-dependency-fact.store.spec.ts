import { describe } from 'vitest';
import { InMemoryTicketDependencyFactStore } from '../../../../../test/in-memory/in-memory-ticket-dependency-fact.store.js';
import { ticketDependencyFactStoreContract } from './ticket-dependency-fact.contract.js';

describe('InMemoryTicketDependencyFactStore', () =>
  ticketDependencyFactStoreContract(() => {
    let store = new InMemoryTicketDependencyFactStore();
    return Promise.resolve({
      get store() { return store; },
      reset: () => {
        store = new InMemoryTicketDependencyFactStore();
        return Promise.resolve();
      },
    });
  }));
