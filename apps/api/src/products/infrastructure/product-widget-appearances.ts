import type { ProductWidgetAppearanceRow, ProductWidgetAppearances } from '../../installation/application/ports/product-widget-appearances.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { parseWidgetAppearance, overBrand } from '../../shared/kernel/widget-appearance.js';
import type { WidgetAppearanceOptions } from '../../shared/kernel/widget-appearance.js';
import type { ProductGroupDoc } from './persistence/product-group.schema.js';
import type { ProductDoc, WidgetAppearanceDoc } from './persistence/product.schema.js';

/** Stored options are what the kernel parser produced; parsed again on read, so anything else is corruption, not a business outcome. */
function optionsOf(doc: WidgetAppearanceDoc | null | undefined): WidgetAppearanceOptions {
  if (doc === null || doc === undefined) return {};
  const parsed = parseWidgetAppearance(doc);
  if (parsed.isErr()) throw new Error('A product or a product group has a corrupt widget appearance');
  return parsed.unwrap();
}

/**
 * Implements installation's `ProductWidgetAppearances` (ADR-0107 §22) behind the tenant chokepoint: the id, name and own widget options (over its own brand, ADR-0163 §3) of every product of the
 * organization of the request (a few dozen at most), nothing else of them, oldest first (the order of their ids). Then every product group's the same way (ADR-0116
 * §5: a group inherits the organization's options like a product), so a group left without contrast by the organization's options is reported too (ADR-0119:
 * `productContrastWarnings`, naming the group by its id and name).
 */
export class MongoProductWidgetAppearances implements ProductWidgetAppearances {
  constructor(
    private readonly products: TenantScopedCollection<ProductDoc>,
    private readonly groups: TenantScopedCollection<ProductGroupDoc>,
  ) {}

  async all(): Promise<readonly ProductWidgetAppearanceRow[]> {
    // one after the other: the reads may join the caller's transaction
    const products = await this.products.find({}, { projection: { _id: 1, name: 1, brand: 1, widget: 1 }, sort: { _id: 1 } });
    const groups = await this.groups.find({}, { projection: { _id: 1, name: 1, widgetAppearance: 1 }, sort: { _id: 1 } });
    return [
      ...products.map((doc) => ({ productId: fromBinary(doc._id), productName: doc.name, options: overBrand(optionsOf(doc.widget), optionsOf(doc.brand)) })),
      ...groups.map((doc) => ({ productId: fromBinary(doc._id), productName: doc.name, options: optionsOf(doc.widgetAppearance) })), // a group has no brand
    ];
  }
}
