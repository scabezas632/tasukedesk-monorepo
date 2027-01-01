import type { IdleContact, IdleContacts } from '../../../privacy/application/ports/idle-contacts.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ContactDoc } from './contact.schema.js';

/** Implements the privacy port `IdleContacts` (ADR-0191 §6), by the index on the last activity. Who has their data frozen is never one of them (§5). */
export class MongoIdleContacts implements IdleContacts {
  constructor(private readonly contacts: TenantScopedCollection<ContactDoc>) {}

  async startCounting(at: Date): Promise<void> {
    await this.contacts.updateMany({ lastActivityAt: null }, { $set: { lastActivityAt: at } });
  }

  async next(before: Date, limit: number, after?: IdleContact): Promise<readonly IdleContact[]> {
    const rest = after === undefined ? {} : { $or: [{ lastActivityAt: { $gt: after.lastActivityAt } }, { lastActivityAt: after.lastActivityAt, _id: { $gt: toBinary(after.contactId) } }] };
    const from = after === undefined ? {} : { $gte: after.lastActivityAt };
    const docs = await this.contacts.driver.find({ lastActivityAt: { $type: 'date', $lt: before, ...from }, frozenAt: null, ...rest }, { projection: { 'pii.email': 1, lastActivityAt: 1 }, sort: { lastActivityAt: 1, _id: 1 }, limit });
    return docs.flatMap(({ _id, pii, lastActivityAt }) => (lastActivityAt instanceof Date ? [{ contactId: fromBinary(_id), address: pii.email, lastActivityAt }] : []));
  }

  async stillIdle(contactIds: readonly string[], before: Date): Promise<readonly string[]> {
    const docs = await this.contacts.driver.find({ _id: { $in: contactIds.map(toBinary) }, lastActivityAt: { $type: 'date', $lt: before }, frozenAt: null }, { projection: { _id: 1 } });
    return docs.map(({ _id }) => fromBinary(_id));
  }
}
