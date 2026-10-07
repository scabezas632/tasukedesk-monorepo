import { describe } from 'vitest';
import { InMemoryTeamReader } from '../../../../../test/in-memory/in-memory-team.reader.js';
import { InMemoryTeamRepository } from '../../../../../test/in-memory/in-memory-team.repository.js';
import { teamReaderContract } from './team.reader.contract.js';

describe('InMemoryTeamReader', () =>
  teamReaderContract(() => {
    let repository = new InMemoryTeamRepository();
    return Promise.resolve({
      get repository() { return repository; },
      get reader() { return new InMemoryTeamReader(repository); },
      reset: () => { repository = new InMemoryTeamRepository(); return Promise.resolve(); },
    });
  }));
