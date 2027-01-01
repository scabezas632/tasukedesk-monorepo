import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { KnownCustomer } from '../../../../../test/in-memory/in-memory-bulletin-customers.js';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { ContactSchema } from '../contact.schema.js';
import type { ContactDoc } from '../contact.schema.js';
import { MongoBulletinCustomers } from '../mongo-bulletin-customers.js';
import { bulletinCustomersContract } from './bulletin-customers.contract.js';

describe('MongoBulletinCustomers', () => {
  let db: TestDatabase;
  let contacts: Model<ContactDoc>;
  let customers: MongoBulletinCustomers;

  beforeAll(async () => {
    db = await openTestDatabase();
    contacts = db.connection.model<ContactDoc>('Contact', ContactSchema);
    await contacts.init();
    customers = new MongoBulletinCustomers(scoped(contacts));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => void (await contacts.deleteMany({}));
  const put = ({ id, displayName, companyId, knownIn, frozenAt }: KnownCustomer): Promise<void> =>
    scoped(contacts).create([{ _id: toBinary(id), version: 1, ...(frozenAt === undefined ? {} : { frozenAt }), companyId: companyId === null ? null : toBinary(companyId), identities: [], knownInProductIds: knownIn.map(toBinary), pii: { email: `${id}@example.test`, displayName, nameTokens: [] } }]);
  const remove = async (contactId: string): Promise<void> => void (await contacts.deleteOne({ _id: toBinary(contactId) }));

  bulletinCustomersContract(() => Promise.resolve({ customers, put, remove, reset }));

  it('counts, names and forgets them reading only them, however many customers there are', async () => {
    await reset();
    const [incident, quiet, product] = ['019a0000-0000-7000-8000-0000000000b1', '019a0000-0000-7000-8000-0000000000b2', '019a0000-0000-7000-8000-0000000000d1'];
    const contactId = (i: number) => `019a0000-0000-7000-8000-000000000a${String(i).padStart(2, '0')}`;
    for (let i = 0; i < 60; i += 1) await put({ id: contactId(i), displayName: `Customer ${i}`, companyId: null, knownIn: [product] });
    for (const i of [7, 21, 40]) await customers.markAffected({ contactId: contactId(i), bulletinId: incident, at: new Date() });
    expect(await documentsRead(db, 'contacts', () => customers.affectedCounts([incident, quiet]))).toBeLessThanOrEqual(3);
    expect(await documentsRead(db, 'contacts', () => customers.affectedOf(incident, { productIds: [product], limit: 10 }))).toBeLessThanOrEqual(6);
    expect(await documentsRead(db, 'contacts', () => customers.forgetAffected(incident))).toBeLessThanOrEqual(3);
  });
});
