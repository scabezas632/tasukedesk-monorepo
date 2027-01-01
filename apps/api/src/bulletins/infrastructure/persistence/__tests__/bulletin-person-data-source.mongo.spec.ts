import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryBulletinCustomers } from '../../../../../test/in-memory/in-memory-bulletin-customers.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { BulletinPersonDataSource } from '../bulletin-person-data-source.js';
import { BulletinSchema } from '../bulletin.schema.js';
import type { BulletinDoc } from '../bulletin.schema.js';
import { MongoBulletinStore } from '../mongo-bulletin.store.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [ANA, ANA_TOO, EVA] = [1, 2, 3].map(idOf) as [string, string, string];
const [DOWN, UNTITLED, GONE, HERS] = [11, 12, 13, 14].map(idOf) as [string, string, string, string];
const day = (n: number): Date => new Date(Date.UTC(2027, 0, n));

/** ADR-0191 §3: their «Me pasa lo mismo», with the title of each incident. */
describe('BulletinPersonDataSource', () => {
  let db: TestDatabase;
  let model: Model<BulletinDoc>;
  let customers: InMemoryBulletinCustomers;
  let source: BulletinPersonDataSource;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<BulletinDoc>('Bulletin', BulletinSchema);
    await model.init();
  });
  beforeEach(async () => {
    await model.deleteMany({});
    customers = new InMemoryBulletinCustomers([ANA, ANA_TOO, EVA].map((id) => ({ id, displayName: 'Somebody', companyId: null, knownIn: [] })));
    source = new BulletinPersonDataSource(customers, new MongoBulletinStore(scoped(model), undefined as never));
  });
  afterAll(async () => {
    await db.close();
  });

  const bulletin = (id: string, title: string, tenantId = TEST_TENANT_ID) =>
    model.collection.insertOne({ _id: toBinary(id), tenantId: toBinary(tenantId), title, components: [], updates: [{ text: 'Of the team' }] } as never);

  it('tells each incident they said and when, the oldest first, and nothing of anybody else', async () => {
    await bulletin(DOWN, 'Login is down');
    await bulletin(UNTITLED, '');
    await bulletin(HERS, 'Hers');
    const say = (contactId: string, bulletinId: string, at: Date) => customers.markAffected({ contactId, bulletinId, at });
    await say(ANA, UNTITLED, day(3));
    await say(ANA_TOO, DOWN, day(1));
    await say(ANA, GONE, day(2));
    await say(EVA, HERS, day(1));

    expect(await source.read([ANA, ANA_TOO])).toStrictEqual([{ title: 'Login is down', at: day(1) }, { title: null, at: day(2) }, { title: null, at: day(3) }]);
    expect(await inTenant(OTHER_TENANT_ID, () => source.read([ANA]))).toStrictEqual([]);
  });

  it('tells no title of another organization', async () => {
    await bulletin(DOWN, 'Theirs', OTHER_TENANT_ID);
    await customers.markAffected({ contactId: ANA, bulletinId: DOWN, at: day(1) });
    expect(await source.read([ANA])).toStrictEqual([{ title: null, at: day(1) }]);
  });
});
