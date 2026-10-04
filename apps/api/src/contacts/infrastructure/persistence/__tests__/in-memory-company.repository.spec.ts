import { InMemoryCompanyRepository } from '../../../../../test/in-memory/in-memory-company.repository.js';
import { companyRepositoryContract, describe } from './company.repository.contract.js';

describe('InMemoryCompanyRepository', () => {
  companyRepositoryContract(() => {
    const repository = new InMemoryCompanyRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
