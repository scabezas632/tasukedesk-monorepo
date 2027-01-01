import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { ContactSchema } from '../contact.schema.js';
import type { ContactDoc } from '../contact.schema.js';
import { MongoIdleContacts } from '../mongo-idle-contacts.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const day = (n: number): Date => new Date(Date.UTC(2027, 0, n));

/** ADR-0191 §6: who did nothing since a date. */
describe('MongoIdleContacts', () => {
  let db: TestDatabase;
  let model: Model<ContactDoc>;
  let idle: MongoIdleContacts;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<ContactDoc>('Contact', ContactSchema);
    await model.init();
    idle = new MongoIdleContacts(scoped(model));
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  const contact = (n: number, lastActivityAt?: Date | null, tenant = TEST_TENANT_ID) =>
    model.collection.insertOne({ _id: toBinary(idOf(n)), tenantId: toBinary(tenant), version: 3, companyId: null, identities: [], ...(lastActivityAt === undefined ? {} : { lastActivityAt }), pii: { email: `c${n}@example.test`, displayName: `C${n}`, nameTokens: [] } } as never);

  it('gives them a page at a time, the longest idle first, with their address', async () => {
    await contact(1, day(5));
    await contact(2, day(2));
    await contact(3, day(2));
    await contact(4, day(9)); // since that very moment: not before it
    await contact(5, null);
    await contact(6);
    await contact(7, day(1), OTHER_TENANT_ID);
    const first = await idle.next(day(9), 2);
    expect(first).toEqual([2, 3].map((n) => ({ contactId: idOf(n), address: `c${n}@example.test`, lastActivityAt: day(2) })));
    expect((await idle.next(day(9), 2, first[0])).map(({ contactId }) => contactId)).toEqual([3, 1].map(idOf));
    expect((await idle.next(day(9), 2, first[1])).map(({ contactId }) => contactId)).toEqual([idOf(1)]);
  });

  it('starts to count the ones without a date, and no other', async () => {
    await contact(1, day(5));
    await contact(2, null);
    await contact(3);
    await contact(4, undefined, OTHER_TENANT_ID);
    await idle.startCounting(day(20));
    expect((await model.collection.find({}).sort({ _id: 1 }).toArray()).map(({ lastActivityAt }) => lastActivityAt as unknown)).toEqual([day(5), day(20), day(20), undefined]);
    await inTenant(OTHER_TENANT_ID, () => idle.startCounting(day(21)));
    expect(await model.collection.countDocuments({ lastActivityAt: day(21) })).toBe(1);
  });

  it('says who of them did not come back meanwhile', async () => {
    await contact(1, day(5));
    await contact(2, day(9)); // at that very moment: no longer before it
    await contact(3, day(20));
    await contact(4, null);
    await contact(5, day(5), OTHER_TENANT_ID);
    await contact(6, day(5)); // nobody asked for this one
    expect(await idle.stillIdle([1, 2, 3, 4, 5, 99].map(idOf), day(9))).toEqual([idOf(1)]);
  });

  it('leaves out who has their data frozen, also once the page was read (ADR-0191 §5)', async () => {
    await contact(1, day(5));
    await contact(2, day(6));
    await model.collection.updateOne({ _id: toBinary(idOf(1)) }, { $set: { frozenAt: day(8) } });
    expect((await idle.next(day(9), 5)).map(({ contactId }) => contactId)).toEqual([idOf(2)]);
    expect(await idle.stillIdle([1, 2].map(idOf), day(9))).toEqual([idOf(2)]);
  });

  it('reads only the page, however many there are', async () => {
    for (let n = 1; n <= 40; n += 1) await contact(n, day(n));
    expect(await documentsRead(db, 'contacts', () => idle.next(day(30), 5))).toBeLessThanOrEqual(6);
    expect(await documentsRead(db, 'contacts', () => idle.startCounting(day(50)))).toBe(0);
  });
});
