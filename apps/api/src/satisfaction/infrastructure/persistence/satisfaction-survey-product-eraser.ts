import type { ProductDataKind } from '../../../products/application/ports/product-data-eraser.js';
import { CollectionsProductEraser } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';
import type { ProductScopedCollection } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3) for the satisfaction context: the surveys of a product (one per resolved ticket, so none for a product
 * without tickets; not counted). The analytics facts of CSAT stay, like the audit trail.
 */
export const satisfactionSurveyProductEraser = (surveys: ProductScopedCollection<ProductDataKind>['collection']): CollectionsProductEraser<ProductDataKind> =>
  new CollectionsProductEraser<ProductDataKind>('satisfaction', [{ collection: surveys, filter: (productId) => ({ productId }) }]);
