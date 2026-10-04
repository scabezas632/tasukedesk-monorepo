import { InMemoryStatusCatalogRepository } from '../../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { describe, statusCatalogRepositoryContract } from './status-catalog.repository.contract.js';

describe('InMemoryStatusCatalogRepository', () => {
  statusCatalogRepositoryContract(() => {
    const repository = new InMemoryStatusCatalogRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
