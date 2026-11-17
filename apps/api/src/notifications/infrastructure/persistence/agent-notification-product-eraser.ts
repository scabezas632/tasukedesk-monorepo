import type { ProductDataKind } from '../../../products/application/ports/product-data-eraser.js';
import { CollectionsProductEraser } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';
import type { ProductScopedCollection } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3) for the notifications context: the agents' notifications about a product (about its tickets and
 * escalations, so none for a product without them; not counted). Served by the tenant prefix of the indexes: a product is deleted rarely.
 */
export const agentNotificationProductEraser = (notifications: ProductScopedCollection<ProductDataKind>['collection']): CollectionsProductEraser<ProductDataKind> =>
  new CollectionsProductEraser<ProductDataKind>('notifications', [{ collection: notifications, filter: (productId) => ({ productId }) }]);
