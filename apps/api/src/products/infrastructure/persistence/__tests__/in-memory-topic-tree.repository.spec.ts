import { InMemoryTopicTreeRepository } from '../../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { describe, topicTreeRepositoryContract } from './topic-tree.repository.contract.js';

describe('InMemoryTopicTreeRepository', () => {
  topicTreeRepositoryContract(() => {
    const repository = new InMemoryTopicTreeRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
