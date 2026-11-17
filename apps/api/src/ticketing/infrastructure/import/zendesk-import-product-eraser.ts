import type { ProductDataEraser, ProductErasureTarget } from '../../../products/application/ports/product-data-eraser.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ZendeskImportSetupDoc } from '../persistence/zendesk-import-setup.schema.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3) for the Zendesk import: the organization's one setup keeps the brands mapped to the deleted product
 * no more (at a new version); the rest of the setup stays. Not counted.
 */
export class ZendeskImportProductEraser implements ProductDataEraser {
  readonly name = 'ticketing.zendesk-import';

  constructor(private readonly setups: TenantScopedCollection<ZendeskImportSetupDoc>) {}

  count(): Promise<Record<string, never>> {
    return Promise.resolve({});
  }

  async erase(target: ProductErasureTarget): Promise<undefined> {
    const productId = toBinary(target.productId);
    await this.setups.updateMany({ 'brands.productId': productId }, { $pull: { brands: { productId } }, $inc: { version: 1 } });
    return undefined;
  }
}
