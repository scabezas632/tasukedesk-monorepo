import type { AffectedCustomer, AffectedCustomersPage, BulletinCustomers, CustomerFacts } from '../../../bulletins/application/ports/bulletin-customers.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ContactDoc } from './contact.schema.js';

/**
 * What Shirase asks of a customer (ADR-0173 §2, §4, §10): the company they have, and the incidents they said «Me pasa lo mismo» of, which live in the contact so that whatever deletes
 * one deletes them. Every write is one atomic update that neither loads the aggregate nor moves its version, as in `MongoContactKnownProducts`. Nothing is logged.
 */
export class MongoBulletinCustomers implements BulletinCustomers {
  constructor(private readonly contacts: TenantScopedCollection<ContactDoc>) {}

  async factsOf(contactId: string): Promise<CustomerFacts> {
    const found = await this.contacts.findOne({ _id: toBinary(contactId) }, { projection: { companyId: 1, affectedBy: 1 } });
    return { companyId: companyOf(found?.companyId), affectedBy: new Set(found?.affectedBy?.map(({ bulletinId }) => fromBinary(bulletinId))) };
  }

  async markAffected({ contactId, bulletinId, at }: Parameters<BulletinCustomers['markAffected']>[0]): Promise<void> {
    const said = toBinary(bulletinId);
    await this.contacts.updateOne({ _id: toBinary(contactId), 'affectedBy.bulletinId': { $ne: said } }, { $push: { affectedBy: { bulletinId: said, at } } });
  }

  async saidBy(contactIds: readonly string[]): Promise<ReadonlyArray<{ readonly bulletinId: string; readonly at: Date }>> {
    const found = contactIds.length === 0 ? [] : await this.contacts.find({ _id: { $in: contactIds.map(toBinary) } }, { projection: { affectedBy: 1 } });
    return found.flatMap(({ affectedBy }) => (affectedBy ?? []).map(({ bulletinId, at }) => ({ bulletinId: fromBinary(bulletinId), at }))).sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  async affectedCounts(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const asked = { 'affectedBy.bulletinId': { $in: bulletinIds.map(toBinary) } };
    const rows = await this.contacts.driver.aggregate<{ _id: Binary; people: number }>(asked, [{ $unwind: '$affectedBy' }, { $match: asked }, { $group: { _id: '$affectedBy.bulletinId', people: { $sum: 1 } } }]);
    return new Map(rows.map(({ _id, people }) => [fromBinary(_id), people]));
  }

  async affectedOf(bulletinId: string, { productIds, limit, after }: AffectedCustomersPage): Promise<{ readonly total: number; readonly customers: readonly AffectedCustomer[] }> {
    const said = toBinary(bulletinId);
    const known = { 'affectedBy.bulletinId': said, knownInProductIds: { $in: productIds.map(toBinary) } };
    const at = { $first: { $map: { input: { $filter: { input: '$affectedBy', cond: { $eq: ['$$this.bulletinId', said] } } }, in: '$$this.at' } } };
    const before = after === undefined ? [] : [{ $match: { $or: [{ at: { $lt: after.at } }, { at: after.at, _id: { $lt: toBinary(after.id) } }] } }];
    const [total, rows] = await Promise.all([
      this.contacts.driver.countDocuments(known),
      this.contacts.driver.aggregate<{ _id: Binary; displayName: string; companyId?: Binary | null; at: Date; frozenAt?: Date | null }>(known, [
        { $project: { displayName: '$pii.displayName', companyId: 1, frozenAt: 1, at } },
        ...before,
        { $sort: { at: -1, _id: -1 } },
        { $limit: limit },
      ]),
    ]);
    return { total, customers: rows.map((row) => ({ id: fromBinary(row._id), displayName: row.displayName, companyId: companyOf(row.companyId), at: row.at, ...(row.frozenAt instanceof Date ? { frozenAt: row.frozenAt } : {}) })) };
  }

  async forgetAffected(bulletinId: string): Promise<void> {
    const said = toBinary(bulletinId);
    await this.contacts.updateMany({ 'affectedBy.bulletinId': said }, { $pull: { affectedBy: { bulletinId: said } } });
  }
}

const companyOf = (companyId: Binary | null | undefined): string | null => (companyId === null || companyId === undefined ? null : fromBinary(companyId));
