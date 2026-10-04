import { InMemoryProductRepository } from '../../../../../test/in-memory/in-memory-product.repository.js';
import { describe, productRepositoryContract } from './product.repository.contract.js';

describe('InMemoryProductRepository', () => {
  productRepositoryContract(() => {
    const repository = new InMemoryProductRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
