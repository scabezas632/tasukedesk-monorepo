import { describe } from 'vitest';
import { InMemoryTopicReader } from '../../../../../test/in-memory/in-memory-topic.reader.js';
import { InMemoryTopicTreeRepository } from '../../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { topicReaderContract } from './topic.reader.contract.js';

describe('InMemoryTopicReader', () =>
  topicReaderContract(() => {
    let repository = new InMemoryTopicTreeRepository();
    return Promise.resolve({
      get repository() { return repository; },
      get reader() { return new InMemoryTopicReader(repository); },
      reset: () => { repository = new InMemoryTopicTreeRepository(); return Promise.resolve(); },
    });
  }));
