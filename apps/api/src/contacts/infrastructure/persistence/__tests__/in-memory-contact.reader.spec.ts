import { describe } from 'vitest';
import { InMemoryContactReader } from '../../../../../test/in-memory/in-memory-contact.reader.js';
import { InMemoryContactRepository } from '../../../../../test/in-memory/in-memory-contact.repository.js';
import { contactReaderContract } from './contact.reader.contract.js';

describe('InMemoryContactReader', () =>
  contactReaderContract(() => {
    let repository = new InMemoryContactRepository();
    let reader = new InMemoryContactReader(repository);
    return Promise.resolve({
      get repository() { return repository; },
      get reader() { return reader; },
      get known() { return reader; },
      reset: () => {
        repository = new InMemoryContactRepository();
        reader = new InMemoryContactReader(repository);
        return Promise.resolve();
      },
    });
  }));
