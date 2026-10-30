import { InMemoryTagCatalogRepository } from '../../../../../test/in-memory/in-memory-tag-catalog.repository.js';
import { describe, tagCatalogRepositoryContract } from './tag-catalog.repository.contract.js';

describe('InMemoryTagCatalogRepository', () => {
  tagCatalogRepositoryContract(() => {
    const repository = new InMemoryTagCatalogRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
