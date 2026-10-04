import { InMemoryTopicRepository } from '../../../../../test/in-memory/in-memory-topic.repository.js';
import { describe, topicRepositoryContract } from './topic.repository.contract.js';

describe('InMemoryTopicRepository', () => {
  topicRepositoryContract(() => {
    const repository = new InMemoryTopicRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
