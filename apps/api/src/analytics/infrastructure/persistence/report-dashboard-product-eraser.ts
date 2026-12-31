import type { ProductDataKind } from '../../../products/application/ports/product-data-eraser.js';
import { CollectionsProductEraser } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';
import type { ProductScopedCollection } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';

type Collection = ProductScopedCollection<ProductDataKind>['collection'];

/** The collections of the report dashboards of a product, each tenant-scoped. */
export interface ReportDashboardProductCollections {
  readonly dashboards: Collection;
  readonly seeds: Collection;
}

/** Implements the products port `ProductDataEraser` (ADR-0115 §3) for the report dashboards (ADR-0192 §7): the dashboards of a product (counted), and the mark of its first one. */
export const reportDashboardProductEraser = (c: ReportDashboardProductCollections): CollectionsProductEraser<ProductDataKind> =>
  new CollectionsProductEraser<ProductDataKind>('report-dashboards', [
    { collection: c.dashboards, filter: (productId) => ({ productId }), kind: 'reportDashboards' },
    { collection: c.seeds, filter: (productId) => ({ _id: productId }) },
  ]);
