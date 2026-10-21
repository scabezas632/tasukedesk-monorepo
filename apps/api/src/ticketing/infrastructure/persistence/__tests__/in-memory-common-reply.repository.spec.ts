import { describe } from 'vitest';
import { InMemoryCommonReplyRepository } from '../../../../../test/in-memory/in-memory-common-reply.repository.js';
import { commonReplyRepositoryContract } from './common-reply.repository.contract.js';

describe('InMemoryCommonReplyRepository', () => {
  commonReplyRepositoryContract(() => {
    const repository = new InMemoryCommonReplyRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
