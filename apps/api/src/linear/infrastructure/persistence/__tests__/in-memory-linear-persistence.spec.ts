import { describe } from 'vitest';
import { InMemoryLinearConnectionAttemptStore, InMemoryLinearConnectionRepository } from '../../../../../test/fakes/in-memory-linear.js';
import { linearConnectionAttemptStoreContract, linearConnectionRepositoryContract } from './linear-persistence.contract.js';

describe('InMemoryLinearConnectionRepository', () => {
  linearConnectionRepositoryContract(() => {
    const repository = new InMemoryLinearConnectionRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});

describe('InMemoryLinearConnectionAttemptStore', () => {
  linearConnectionAttemptStoreContract(() => Promise.resolve({ store: new InMemoryLinearConnectionAttemptStore(), reset: () => Promise.resolve() }));
});
