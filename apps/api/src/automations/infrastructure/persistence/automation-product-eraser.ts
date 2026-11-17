import type { ProductDataKind } from '../../../products/application/ports/product-data-eraser.js';
import { CollectionsProductEraser } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';
import type { ProductScopedCollection } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';

type Collection = ProductScopedCollection<ProductDataKind>['collection'];

/** The automations collections of a product (ADR-0085), each tenant-scoped. */
export interface AutomationProductCollections {
  readonly rules: Collection;
  readonly orders: Collection;
  readonly tombstones: Collection;
  readonly runs: Collection;
  readonly tallies: Collection;
  readonly timeRuleApplications: Collection;
  readonly exampleSeeds: Collection;
  readonly noticeRuleSeeds: Collection;
}

/**
 * Implements the products port `ProductDataEraser` (ADR-0114 §3) for the automations context: the rules of a product (counted), their order, their tombstones, their
 * runs and the per-ticket tallies and time-rule marks (none for a product without tickets), and the marks that it got its example and notice rules (`_id` the product).
 */
export const automationProductEraser = (c: AutomationProductCollections): CollectionsProductEraser<ProductDataKind> =>
  new CollectionsProductEraser<ProductDataKind>('automations', [
    { collection: c.rules, filter: (productId) => ({ productId }), kind: 'automationRules' },
    { collection: c.orders, filter: (productId) => ({ _id: productId }) },
    { collection: c.tombstones, filter: (productId) => ({ productId }) },
    { collection: c.runs, filter: (productId) => ({ productId }) },
    { collection: c.tallies, filter: (productId) => ({ productId }) },
    { collection: c.timeRuleApplications, filter: (productId) => ({ productId }) },
    { collection: c.exampleSeeds, filter: (productId) => ({ _id: productId }) },
    { collection: c.noticeRuleSeeds, filter: (productId) => ({ _id: productId }) },
  ]);
