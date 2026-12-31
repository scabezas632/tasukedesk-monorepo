import { describe } from 'vitest';
import { InMemoryPersonalDataRequestStore } from '../../../../../test/in-memory/in-memory-personal-data-request.store.js';
import { personalDataRequestStoreContract } from './personal-data-request.store.contract.js';

describe('the in-memory store of the requests about personal data', () => {
  personalDataRequestStoreContract(() => {
    const store = new InMemoryPersonalDataRequestStore();
    return Promise.resolve({ store, reset: () => Promise.resolve(), events: () => Promise.resolve(store.outbox.map((event) => event.type)) });
  });
});
