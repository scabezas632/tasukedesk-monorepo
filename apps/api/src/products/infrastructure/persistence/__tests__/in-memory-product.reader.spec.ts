import { describe } from 'vitest';
import { InMemoryProductReader } from '../../../../../test/in-memory/in-memory-product.reader.js';
import { InMemoryProductRepository } from '../../../../../test/in-memory/in-memory-product.repository.js';
import { productReaderContract } from './product.reader.contract.js';

describe('InMemoryProductReader', () =>
  productReaderContract(() => {
    let repository = new InMemoryProductRepository();
    return Promise.resolve({
      get repository() { return repository; },
      get reader() { return new InMemoryProductReader(repository); },
      reset: () => { repository = new InMemoryProductRepository(); return Promise.resolve(); },
    });
  }));
