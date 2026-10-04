import type { ProductExistenceQuery } from '../../identity/application/ports/product-existence.query.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductRepository } from '../domain/product.repository.js';

/** Adapter of identity's `ProductExistenceQuery` over the products repository. */
export class ProductExistenceDirectory implements ProductExistenceQuery {
  constructor(private readonly products: ProductRepository) {}

  async exists(productId: string): Promise<boolean> {
    const id = canonicalUuid(productId); // any spelling of a valid id finds the product...
    if (id === undefined) return false; // ...and a value that is not an id never reaches the store, whose BSON conversion would throw on it
    return (await this.products.findById(id)).isSome();
  }
}
