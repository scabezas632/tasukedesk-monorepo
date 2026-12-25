import type { ContactTicketHolderReader } from '../../application/ports/contact-ticket-holder.reader.js';
import type { ProductDataCounts, ProductDataEraser, ProductErasureTarget } from '../../../products/application/ports/product-data-eraser.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ContactDoc } from './contact.schema.js';

/** The contacts no other product knows (ADR-0057: `knownInProductIds` holds the products of its identities, of its tickets once the outbox brought them, never triage, and of the articles they opened). */
const onlyIn = (productId: Binary) => ({ knownInProductIds: [productId] });

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3) for the contacts: a contact that only the deleted product knows AND that has no ticket at all (asked of
 * the tickets: `knownInProductIds` misses triage and lags the outbox) is deleted (counted); every other contact the product knows stays, without the product and without
 * its identity in it (a new version, so a writer that loaded it before conflicts). Companies are the organization's, not a product's: they stay.
 */
export class ContactProductEraser implements ProductDataEraser {
  readonly name = 'contacts';

  constructor(
    private readonly contacts: TenantScopedCollection<ContactDoc>,
    private readonly tickets: ContactTicketHolderReader,
  ) {}

  async count(target: ProductErasureTarget): Promise<ProductDataCounts> {
    return { contacts: (await this.deletable(toBinary(target.productId))).length };
  }

  async erase(target: ProductErasureTarget): Promise<undefined> {
    const productId = toBinary(target.productId);
    const deletable = await this.deletable(productId);
    if (deletable.length > 0) await this.contacts.deleteMany({ _id: { $in: deletable } });
    await this.contacts.updateMany(
      { $or: [{ knownInProductIds: productId }, { 'identities.productId': productId }] },
      { $pull: { knownInProductIds: productId, identities: { productId } }, $inc: { version: 1 } },
    );
    return undefined;
  }

  /** The contacts only the product knows that have no ticket, in any product or in triage. */
  private async deletable(productId: Binary): Promise<Binary[]> {
    const candidates = (await this.contacts.find(onlyIn(productId), { projection: { _id: 1 } })).map((doc) => fromBinary(doc._id));
    const holders = await this.tickets.withTickets(candidates);
    return candidates.filter((id) => !holders.has(id)).map((id) => toBinary(id));
  }
}
