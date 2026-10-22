import { describe } from 'vitest';
import { InMemoryCannedResponseRepository } from '../../../../../test/fakes/in-memory-canned-response.repository.js';
import { cannedResponseRepositoryContract } from './canned-response.repository.contract.js';

describe('InMemoryCannedResponseRepository', () => {
  cannedResponseRepositoryContract(() => {
    const repository = new InMemoryCannedResponseRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
