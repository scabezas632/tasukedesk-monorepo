import type { ProductRepository } from '../../../products/domain/product.repository.js';
import type { ProductNameReader } from '../../application/ports/product-name.reader.js';

/** One read per product: a report names a handful of them (the destinations of internal requests). */
export class RepositoryProductNameReader implements ProductNameReader {
  constructor(private readonly products: ProductRepository) {}

  async namesOf(productIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const names = new Map<string, string>();
    for (const productId of new Set(productIds)) {
      const product = await this.products.findById(productId);
      if (product.isSome()) names.set(productId, product.unwrap().name);
    }
    return names;
  }
}
