import type { ProductDataCounts, ProductDataEraser, ProductErasureTarget } from '../../../products/application/ports/product-data-eraser.js';
import type { DirectoryWriter } from '../../../shared/infrastructure/directory/global-directory.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ApiKeyDoc } from './api-key.schema.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3) for the service API keys of a product, revoked or not (counted), and their entries in the global
 * directory (by the hash of the secret, the only thing it keeps), in the same unit of work: a key of a deleted product never authenticates again.
 */
export class ApiKeyProductEraser implements ProductDataEraser {
  readonly name = 'identity.api-keys';

  constructor(
    private readonly keys: TenantScopedCollection<ApiKeyDoc>,
    private readonly directory: Pick<DirectoryWriter, 'forgetApiKeys'>,
  ) {}

  async count(target: ProductErasureTarget): Promise<ProductDataCounts> {
    return { apiKeys: await this.keys.countDocuments({ productId: toBinary(target.productId) }) };
  }

  async erase(target: ProductErasureTarget): Promise<undefined> {
    const productId = toBinary(target.productId);
    const hashes = (await this.keys.find({ productId }, { projection: { _id: 1, secretHash: 1 } })).map((doc) => doc.secretHash);
    await this.keys.deleteMany({ productId });
    await this.directory.forgetApiKeys(hashes);
    return undefined;
  }
}
