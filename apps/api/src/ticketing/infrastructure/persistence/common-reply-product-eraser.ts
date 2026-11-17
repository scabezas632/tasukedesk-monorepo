import type { ProductDataKind } from '../../../products/application/ports/product-data-eraser.js';
import { CollectionsProductEraser } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';
import type { ProductScopedCollection } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3) for the common replies of a product (a reply sent to several of its tickets, so none for a product
 * without tickets; not counted). The tickets, their messages and attachments are never erased: a product that has any is not deleted.
 */
export const commonReplyProductEraser = (commonReplies: ProductScopedCollection<ProductDataKind>['collection']): CollectionsProductEraser<ProductDataKind> =>
  new CollectionsProductEraser<ProductDataKind>('ticketing.common-replies', [{ collection: commonReplies, filter: (productId) => ({ productId }) }]);
