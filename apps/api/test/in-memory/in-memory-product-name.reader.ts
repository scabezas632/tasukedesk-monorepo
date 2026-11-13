import type { ProductNameReader } from '../../src/analytics/application/ports/product-name.reader.js';
import type { InMemoryProductRepository } from './in-memory-product.repository.js';

/** The analytics view of the products in an in-memory repository: the name of each one. */
export class InMemoryProductNameReader implements ProductNameReader {
  constructor(private readonly products: InMemoryProductRepository) {}

  async namesOf(productIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const names = new Map<string, string>();
    for (const productId of productIds) (await this.products.findById(productId)).map((product) => names.set(productId, product.name));
    return names;
  }
}
