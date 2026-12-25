import type { KnowledgeReaderDirectory } from '../../../knowledge/application/ports/knowledge-reader.directory.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ContactKnownProducts } from '../../application/ports/contact-known-products.js';
import type { ContactDoc } from './contact.schema.js';

/**
 * ADR-0057: records that a product knows a contact, as one atomic `$addToSet` on the contact of the tenant of the context. It does not load the aggregate nor move its version,
 * so it never races with a write of the contact (the repository adds to the same set and never replaces it). A value that is not an id reaches no store: BSON UUIDs would throw.
 * It is also how the academy says who opened an article of the product (ADR-0170 §10).
 */
export class MongoContactKnownProducts implements ContactKnownProducts, KnowledgeReaderDirectory {
  constructor(private readonly contacts: TenantScopedCollection<ContactDoc>) {}

  async markKnownIn(contactId: string, productId: string): Promise<void> {
    const [contact, product] = [canonicalUuid(contactId), canonicalUuid(productId)];
    if (contact === undefined || product === undefined) return;
    await this.contacts.updateOne({ _id: toBinary(contact) }, { $addToSet: { knownInProductIds: toBinary(product) } });
  }
}
