import { describe } from 'vitest';
import { InMemoryInternalRequestTargetsReader } from '../../../../../test/in-memory/in-memory-internal-request-targets.reader.js';
import { InMemoryProductRepository } from '../../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { internalRequestTargetsReaderContract } from './internal-request-targets.reader.contract.js';

describe('InMemoryInternalRequestTargetsReader', () =>
  internalRequestTargetsReaderContract(() => {
    let products = new InMemoryProductRepository();
    let trees = new InMemoryTopicTreeRepository();
    return Promise.resolve({
      get products() { return products; },
      get trees() { return trees; },
      get reader() { return new InMemoryInternalRequestTargetsReader(products, trees); },
      reset: () => {
        products = new InMemoryProductRepository();
        trees = new InMemoryTopicTreeRepository();
        return Promise.resolve();
      },
    });
  }));
