import { InMemoryTenantRepository } from '../../../../../test/in-memory/in-memory-tenant.repository.js';
import { describe, tenantRepositoryContract } from './tenant.repository.contract.js';

describe('InMemoryTenantRepository', () => {
  tenantRepositoryContract(() => {
    const repository = new InMemoryTenantRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
