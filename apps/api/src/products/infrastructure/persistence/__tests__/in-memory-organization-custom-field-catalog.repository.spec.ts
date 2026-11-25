import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { describe, organizationCustomFieldCatalogRepositoryContract } from './organization-custom-field-catalog.repository.contract.js';

describe('InMemoryOrganizationCustomFieldCatalogRepository', () => {
  organizationCustomFieldCatalogRepositoryContract(() => {
    const repository = new InMemoryOrganizationCustomFieldCatalogRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
