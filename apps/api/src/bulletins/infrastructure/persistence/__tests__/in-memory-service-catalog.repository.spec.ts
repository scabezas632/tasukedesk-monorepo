import { describe } from 'vitest';
import { InMemoryServiceCatalogRepository } from '../../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { serviceCatalogRepositoryContract } from './service-catalog.repository.contract.js';

describe('InMemoryServiceCatalogRepository', () => {
  const catalogs = new InMemoryServiceCatalogRepository();
  serviceCatalogRepositoryContract(() =>
    Promise.resolve({ catalogs, reset: () => Promise.resolve(catalogs.clear()), events: () => Promise.resolve(catalogs.outbox.map(({ type, payload }) => ({ type, payload }))) }),
  );
});
