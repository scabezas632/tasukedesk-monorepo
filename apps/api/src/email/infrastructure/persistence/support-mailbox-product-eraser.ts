import type { ProductDataKind } from '../../../products/application/ports/product-data-eraser.js';
import { CollectionsProductEraser } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';
import type { ProductScopedCollection } from '../../../shared/infrastructure/persistence/collections-product-eraser.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3) for the e-mail context: the support mailboxes of a product (counted). The organization's default
 * mailbox has no product and stays.
 */
export const supportMailboxProductEraser = (mailboxes: ProductScopedCollection<ProductDataKind>['collection']): CollectionsProductEraser<ProductDataKind> =>
  new CollectionsProductEraser<ProductDataKind>('email', [{ collection: mailboxes, filter: (productId) => ({ productId }), kind: 'mailboxes' }]);
