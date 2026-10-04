import { describe } from 'vitest';
import { InMemoryApiKeyRepository } from '../../../../../test/in-memory/in-memory-api-key.repository.js';
import { apiKeyRepositoryContract } from './api-key.repository.contract.js';

describe('InMemoryApiKeyRepository', () =>
  apiKeyRepositoryContract(() => {
    let current = new InMemoryApiKeyRepository();
    return Promise.resolve({
      get repository() { return current; },
      reset: () => { current = new InMemoryApiKeyRepository(); return Promise.resolve(); },
    });
  }));
