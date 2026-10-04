import type { ProductExistenceQuery } from '../../identity/application/ports/product-existence.query.js';
import type { ProductRepository } from '../domain/product.repository.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Adapter of identity's `ProductExistenceQuery` over the products repository. */
export class ProductExistenceDirectory implements ProductExistenceQuery {
  constructor(private readonly products: ProductRepository) {}

  async exists(productId: string): Promise<boolean> {
    if (!UUID.test(productId)) return false; // the repository converts ids to BSON UUIDs and would throw on this one
    return (await this.products.findById(productId)).isSome();
  }
}
