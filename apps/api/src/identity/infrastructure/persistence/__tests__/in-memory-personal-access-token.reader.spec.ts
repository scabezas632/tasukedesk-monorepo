import { describe } from 'vitest';
import { InMemoryPersonalAccessTokenReader } from '../../../../../test/in-memory/in-memory-personal-access-token.reader.js';
import { InMemoryPersonalAccessTokenRepository } from '../../../../../test/in-memory/in-memory-personal-access-token.repository.js';
import { personalAccessTokenReaderContract } from './personal-access-token.reader.contract.js';

describe('InMemoryPersonalAccessTokenReader', () =>
  personalAccessTokenReaderContract(() => {
    let repository = new InMemoryPersonalAccessTokenRepository();
    return Promise.resolve({
      get repository() { return repository; },
      get reader() { return new InMemoryPersonalAccessTokenReader(repository); },
      reset: () => { repository = new InMemoryPersonalAccessTokenRepository(); return Promise.resolve(); },
    });
  }));
