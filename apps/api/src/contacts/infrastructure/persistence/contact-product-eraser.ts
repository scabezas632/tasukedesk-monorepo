import type { ProductDataCounts, ProductDataEraser, ProductErasureTarget } from '../../../products/application/ports/product-data-eraser.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ContactDoc } from './contact.schema.js';

/** The contacts that exist only for the product: no other product knows them (ADR-0057: `knownInProductIds` holds the products of its identities and tickets). */
const onlyIn = (productId: Binary) => ({ knownInProductIds: [productId] });

/**
 * Implements the products port `ProductDataEraser` (ADR-0114 §3) for the contacts: a contact that only the deleted product knows is deleted (counted); one that other
 * products know too stays, without the product and without its identity in it (a new version, so a writer that loaded it before conflicts). Companies are the
 * organization's, not a product's: they stay.
 */
export class ContactProductEraser implements ProductDataEraser {
  readonly name = 'contacts';

  constructor(private readonly contacts: TenantScopedCollection<ContactDoc>) {}

  async count(target: ProductErasureTarget): Promise<ProductDataCounts> {
    return { contacts: await this.contacts.countDocuments(onlyIn(toBinary(target.productId))) };
  }

  async erase(target: ProductErasureTarget): Promise<undefined> {
    const productId = toBinary(target.productId);
    await this.contacts.deleteMany(onlyIn(productId));
    await this.contacts.updateMany(
      { $or: [{ knownInProductIds: productId }, { 'identities.productId': productId }] },
      { $pull: { knownInProductIds: productId, identities: { productId } }, $inc: { version: 1 } },
    );
    return undefined;
  }
}
