import { InMemoryMessageRepository } from '../../../../../test/in-memory/in-memory-message.repository.js';
import { describe, messageRepositoryContract } from './message.repository.contract.js';

describe('InMemoryMessageRepository', () => {
  const repository = new InMemoryMessageRepository();
  messageRepositoryContract(() => Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()), outboxRows: () => Promise.resolve(repository.outbox.length) }));
});
