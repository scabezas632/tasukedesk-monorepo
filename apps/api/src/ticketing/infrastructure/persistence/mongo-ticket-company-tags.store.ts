import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CompanyTicketPosition, TicketCompanyTagsState, TicketCompanyTagsStore } from '../../application/ports/ticket-company-tags.store.js';
import type { TicketDoc } from './ticket.schema.js';

/** The walk over a company's tickets: the order of the company's index (`tenantId, contact.companyId, createdAt -1, _id -1`), which no write changes. */
export const COMPANY_TICKETS_SORT = { createdAt: -1, _id: -1 } as const;

/** The tickets of a company in a product after a position, newest first. The company leads, as in its index; the product is checked on each of the company's tickets. */
export const companyTicketsFilter = (productId: string, companyId: string, after?: CompanyTicketPosition): Record<string, unknown> => ({
  'contact.companyId': toBinary(companyId),
  productId: toBinary(productId),
  ...(after === undefined ? {} : { $or: [{ createdAt: { $lt: after.createdAt } }, { createdAt: after.createdAt, _id: { $lt: toBinary(after.id) } }] }),
});

/**
 * ADR-0091 §4 over the `tickets` collection of the tenant: the read field `companyTagIds`, which the repository never names. The state and the write go through the model,
 * so they join the ambient transaction (the reader of the tags joins it too: one snapshot). The walk goes through the driver collection (Mongoose cannot compare a BSON
 * UUID with `$lt`), outside it: a ticket it finds is written only if the transaction still sees it with that product and company.
 *
 * Every write `$inc`s `companyTagsRevision`, so it modifies the document even when the set is the same: MongoDB does not record a write that changes nothing, and a no-op
 * would not make a concurrent transaction that read an older set conflict with this one.
 */
export class MongoTicketCompanyTagsStore implements TicketCompanyTagsStore {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async stateOf(ticketId: string): Promise<Option<TicketCompanyTagsState>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None;
    const doc = await this.tickets.findOne({ _id: toBinary(id) }, { projection: { productId: 1, 'contact.companyId': 1, companyTagIds: 1 } });
    if (doc === null) return None;
    const companyId = doc.contact.companyId ?? null;
    return Some({
      productId: doc.productId === null ? null : fromBinary(doc.productId),
      companyId: companyId === null ? null : fromBinary(companyId),
      companyTagIds: (doc.companyTagIds ?? []).map(fromBinary),
    });
  }

  async ticketsOf(productId: string, companyId: string, limit: number, after?: CompanyTicketPosition): Promise<readonly CompanyTicketPosition[]> {
    const [product, company] = [canonicalUuid(productId), canonicalUuid(companyId)];
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    if (product === undefined || company === undefined || (after !== undefined && afterId === undefined)) return [];
    const position = after === undefined || afterId === undefined ? undefined : { id: afterId, createdAt: after.createdAt };
    const docs = await this.tickets.driver.find(companyTicketsFilter(product, company, position), { projection: { _id: 1, createdAt: 1 }, sort: COMPANY_TICKETS_SORT, limit });
    return docs.map((doc) => ({ id: fromBinary(doc._id), createdAt: doc.createdAt }));
  }

  async write(ticketIds: readonly string[], where: { readonly productId: string | null; readonly companyId: string | null }, tagIds: readonly string[]): Promise<number> {
    const ids = ticketIds.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined);
    const tags = tagIds.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined);
    const productId = where.productId === null ? null : canonicalUuid(where.productId);
    const companyId = where.companyId === null ? null : canonicalUuid(where.companyId);
    if (ids.length === 0 || productId === undefined || companyId === undefined) return 0;
    const result = await this.tickets.updateMany(
      { _id: { $in: ids.map(toBinary) }, productId: productId === null ? null : toBinary(productId), 'contact.companyId': companyId === null ? null : toBinary(companyId) },
      { $set: { companyTagIds: tags.map(toBinary) }, $inc: { companyTagsRevision: 1 } },
    );
    return result.matchedCount;
  }
}
