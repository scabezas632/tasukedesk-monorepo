import type { ProductWidgetAppearanceRow, ProductWidgetAppearances } from '../../src/installation/application/ports/product-widget-appearances.js';
import type { InMemoryProductRepository } from './in-memory-product.repository.js';

/** `ProductWidgetAppearances` over the in-memory products of the test organization, in the order they were stored. */
export class InMemoryProductWidgetAppearances implements ProductWidgetAppearances {
  constructor(private readonly products: InMemoryProductRepository) {}

  all(): Promise<readonly ProductWidgetAppearanceRow[]> {
    return Promise.resolve(this.products.snapshots().map((s) => ({ productId: s.id, productName: s.name, options: s.widgetAppearance ?? {} })));
  }
}
