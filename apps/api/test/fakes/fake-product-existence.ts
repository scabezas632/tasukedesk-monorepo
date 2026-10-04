import type { ProductExistenceQuery } from '../../src/identity/application/ports/product-existence.query.js';

/** The products that exist, set by the test. */
export class FakeProductExistence implements ProductExistenceQuery {
  private readonly ids: Set<string>;

  constructor(existing: readonly string[] = []) {
    this.ids = new Set(existing);
  }

  exists(productId: string): Promise<boolean> {
    return Promise.resolve(this.ids.has(productId));
  }
}
