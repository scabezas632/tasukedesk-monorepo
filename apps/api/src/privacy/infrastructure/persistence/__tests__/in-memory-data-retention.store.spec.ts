import { describe } from 'vitest';
import { InMemoryDataRetentionStore } from '../../../../../test/in-memory/in-memory-data-retention.store.js';
import { dataRetentionStoreContract } from './data-retention.store.contract.js';

describe('the in-memory store of how long data is kept', () => {
  dataRetentionStoreContract(() => {
    const store = new InMemoryDataRetentionStore();
    return Promise.resolve({ store, events: () => Promise.resolve(store.outbox.map(({ type }) => type)) });
  });
});
