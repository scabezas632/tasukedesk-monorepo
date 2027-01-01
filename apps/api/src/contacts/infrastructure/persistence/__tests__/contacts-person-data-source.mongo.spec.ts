import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { ContactSchema } from '../contact.schema.js';
import type { ContactDoc } from '../contact.schema.js';
import { ContactsPersonDataSource } from '../contacts-person-data-source.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [ANA, ANA_TOO, EVA, ELSEWHERE] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
const [DESK, GONE, SUITE, ACME] = [11, 12, 13, 14].map(idOf) as [string, string, string, string];

/** ADR-0191 §3: their contact data and company, and how each product names them. */
describe('ContactsPersonDataSource', () => {
  let db: TestDatabase;
  let model: Model<ContactDoc>;
  let asked: string[];
  let source: ContactsPersonDataSource;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<ContactDoc>('Contact', ContactSchema);
    await model.init();
  });
  beforeEach(async () => {
    await model.deleteMany({});
    asked = [];
    source = new ContactsPersonDataSource(scoped(model), {
      companies: {
        namesOf: (ids) => {
          asked.push(`companies ${ids.join()}`);
          return Promise.resolve(new Map([[ACME, 'Acme']]));
        },
      },
      products: {
        page: ({ productIds }) => {
          asked.push(`products ${productIds?.join()}`);
          return Promise.resolve([{ id: DESK, name: 'Desk', prefix: 'DSK', active: true, customerIdentity: null }]);
        },
      },
      groups: {
        findAll: () => {
          asked.push('groups');
          return Promise.resolve([{ id: SUITE, name: 'Suite' }]);
        },
      },
    });
  });
  afterAll(async () => {
    await db.close();
  });

  const contact = (id: string, name: string, over: Record<string, unknown> = {}, tenantId = TEST_TENANT_ID) =>
    model.collection.insertOne({ _id: toBinary(id), tenantId: toBinary(tenantId), version: 1, companyId: null, identities: [], pii: { email: `${name.toLowerCase()}@acme.test`, displayName: name, nameTokens: [] }, ...over } as never);

  it('tells name, address, company and identities of each contact, the oldest first, and of nobody else', async () => {
    await contact(ANA_TOO, 'Anita', { groupIdentities: [{ groupId: toBinary(SUITE), externalUserId: 'g-1' }] });
    await contact(ANA, 'Ana', { companyId: toBinary(ACME), identities: [{ productId: toBinary(DESK), externalUserId: 'u-1' }, { productId: toBinary(GONE), externalUserId: 'u-2' }], affectedBy: [{ bulletinId: toBinary(idOf(20)), at: new Date() }] });
    await contact(EVA, 'Eva', { companyId: toBinary(ACME) });
    await contact(ELSEWHERE, 'Ana', {}, OTHER_TENANT_ID);

    expect(await source.read([ANA_TOO, ANA, ELSEWHERE])).toStrictEqual([
      { name: 'Ana', email: 'ana@acme.test', companyName: 'Acme', identities: [{ productName: 'Desk', externalUserId: 'u-1' }, { productName: null, externalUserId: 'u-2' }] },
      { name: 'Anita', email: 'anita@acme.test', companyName: null, identities: [{ productName: 'Suite', externalUserId: 'g-1' }] },
    ]);
    expect(asked.sort()).toEqual([`companies ${ACME}`, 'groups', `products ${DESK},${GONE}`]);
  });

  it('asks for no name it does not need', async () => {
    await contact(ANA, 'Ana');
    expect(await source.read([ANA])).toEqual([{ name: 'Ana', email: 'ana@acme.test', companyName: null, identities: [] }]);
    expect(await source.read([])).toEqual([]);
    expect(asked).toEqual([]);
  });
});
