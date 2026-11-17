import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { copiesLeft, ERASED_PRODUCT, ERASURE_TARGET, KEPT_PRODUCT, looseModel, seedForProducts } from '../../../../../test/support/product-erasure.js';
import { inTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { ContactProductEraser } from '../contact-product-eraser.js';

const CONTACTS = 'contacts';

/** ADR-0114 §3: a deleted product takes the contacts only it knows; a contact other products know stays, without it. Never another tenant's. */
describe('ContactProductEraser (the contacts of a deleted product)', () => {
  let db: TestDatabase;
  let eraser: ContactProductEraser;

  beforeAll(async () => {
    db = await openTestDatabase();
    eraser = new ContactProductEraser(scoped(looseModel(db.connection, CONTACTS)) as never);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.connection.collection(CONTACTS).deleteMany({});
    await seedForProducts(db.connection, CONTACTS, (productId) => ({ version: 1, knownInProductIds: [productId], identities: [{ productId, externalUserId: 'u-1' }] }));
  });

  const shared = async (): Promise<void> => {
    const [erased, kept] = [toBinary(ERASED_PRODUCT), toBinary(KEPT_PRODUCT)];
    await db.connection.collection(CONTACTS).insertOne({
      _id: toBinary('00000000-0000-7000-8000-00000000c0c1'), tenantId: toBinary(TEST_TENANT_ID), version: 3, seedCopy: 'shared',
      knownInProductIds: [erased, kept], identities: [{ productId: erased, externalUserId: 'u-2' }, { productId: kept, externalUserId: 'u-3' }],
    } as never);
  };

  it('counts the contacts only the product knows, in its tenant only', async () => {
    await shared();
    expect(await inTenant(TEST_TENANT_ID, () => eraser.count(ERASURE_TARGET))).toEqual({ contacts: 1 });
  });

  it('deletes the contacts only it knows and detaches the product from the others, at a new version, leaving the other tenant untouched', async () => {
    await shared();
    await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    expect(await copiesLeft(db.connection, CONTACTS)).toEqual(['kept', 'other-tenant', 'shared'] as never);
    const left = await db.connection.collection(CONTACTS).findOne({ seedCopy: 'shared' });
    expect((left?.['knownInProductIds'] as Binary[]).map((id) => fromBinary(id))).toEqual([KEPT_PRODUCT]);
    expect((left?.['identities'] as Array<{ externalUserId: string }>).map((identity) => identity.externalUserId)).toEqual(['u-3']);
    expect(left?.['version']).toBe(4);
    const other = await db.connection.collection(CONTACTS).findOne({ seedCopy: 'other-tenant' });
    expect(other?.['version']).toBe(1);
  });
});
