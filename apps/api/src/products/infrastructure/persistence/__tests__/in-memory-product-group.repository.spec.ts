import { InMemoryProductGroupRepository } from '../../../../../test/in-memory/in-memory-product-group.repository.js';
import { describe, productGroupRepositoryContract } from './product-group.repository.contract.js';

describe('InMemoryProductGroupRepository', () => {
  productGroupRepositoryContract(() => {
    const repository = new InMemoryProductGroupRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
