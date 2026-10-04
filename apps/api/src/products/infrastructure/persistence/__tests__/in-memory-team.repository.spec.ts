import { InMemoryTeamRepository } from '../../../../../test/in-memory/in-memory-team.repository.js';
import { describe, teamRepositoryContract } from './team.repository.contract.js';

describe('InMemoryTeamRepository', () => {
  teamRepositoryContract(() => {
    const repository = new InMemoryTeamRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
