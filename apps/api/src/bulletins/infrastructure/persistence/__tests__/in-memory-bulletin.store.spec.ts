import { describe } from 'vitest';
import { InMemoryBulletinStore } from '../../../../../test/in-memory/in-memory-bulletin.store.js';
import { bulletinStoreContract } from './bulletin.store.contract.js';

describe('InMemoryBulletinStore', () => {
  const store = new InMemoryBulletinStore();
  bulletinStoreContract(() => Promise.resolve({ store, reset: () => Promise.resolve(store.clear()), events: () => Promise.resolve(store.outbox.map((event) => event.type)) }));
});
