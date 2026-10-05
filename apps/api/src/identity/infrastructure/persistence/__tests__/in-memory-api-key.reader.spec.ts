import { describe } from 'vitest';
import { InMemoryApiKeyReader } from '../../../../../test/in-memory/in-memory-api-key.reader.js';
import { InMemoryApiKeyRepository } from '../../../../../test/in-memory/in-memory-api-key.repository.js';
import { apiKeyReaderContract } from './api-key.reader.contract.js';

describe('InMemoryApiKeyReader', () =>
  apiKeyReaderContract(() => {
    let repository = new InMemoryApiKeyRepository();
    return Promise.resolve({
      get repository() { return repository; },
      get reader() { return new InMemoryApiKeyReader(repository); },
      reset: () => { repository = new InMemoryApiKeyRepository(); return Promise.resolve(); },
    });
  }));
