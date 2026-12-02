import { describe } from 'vitest';
import { InMemoryPersonalAccessTokenRepository } from '../../../../../test/in-memory/in-memory-personal-access-token.repository.js';
import { personalAccessTokenRepositoryContract } from './personal-access-token.repository.contract.js';

describe('InMemoryPersonalAccessTokenRepository', () =>
  personalAccessTokenRepositoryContract(() => {
    let current = new InMemoryPersonalAccessTokenRepository();
    return Promise.resolve({
      get repository() { return current; },
      reset: () => { current = new InMemoryPersonalAccessTokenRepository(); return Promise.resolve(); },
    });
  }));
