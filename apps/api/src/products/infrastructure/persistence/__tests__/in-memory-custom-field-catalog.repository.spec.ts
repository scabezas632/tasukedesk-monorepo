import { InMemoryCustomFieldCatalogRepository } from '../../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { customFieldCatalogRepositoryContract, describe } from './custom-field-catalog.repository.contract.js';

describe('InMemoryCustomFieldCatalogRepository', () => {
  customFieldCatalogRepositoryContract(() => {
    const repository = new InMemoryCustomFieldCatalogRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
