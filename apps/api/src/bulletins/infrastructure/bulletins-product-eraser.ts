import type { ProductDataCounts, ProductDataEraser, ProductErasureTarget } from '../../products/application/ports/product-data-eraser.js';
import type { ForgetWidget } from '../application/forget-widget.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3): a component belongs to no product, so nothing is deleted or counted; the product's widget leaves every
 * visibility (ADR-0173 §3), inside the deletion's unit of work.
 */
export class BulletinsProductEraser implements ProductDataEraser {
  readonly name = 'bulletins';

  constructor(private readonly forget: Pick<ForgetWidget, 'execute'>) {}

  count(): Promise<ProductDataCounts> {
    return Promise.resolve({});
  }

  async erase({ tenantId, productId }: ProductErasureTarget): Promise<undefined> {
    const forgotten = await this.forget.execute({ tenantId, widget: { kind: 'PRODUCT', id: productId }, reason: 'product-deletion' });
    if (forgotten.isErr()) throw forgotten.unwrapErr(); // the port answers no Result: the deletion rolls back
    return undefined;
  }
}
