import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { copiesLeft, ERASED_PRODUCT, ERASURE_TARGET, KEPT_PRODUCT, looseModel, seedForProducts } from '../../../../../test/support/product-erasure.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { TicketContactPresenceReader } from '../../../../ticketing/infrastructure/ticket-contact-presence.reader.js';
import { ContactProductEraser } from '../contact-product-eraser.js';

const CONTACTS = 'contacts';
const TICKETS = 'tickets';
const OTHER_PRODUCT = '00000000-0000-7000-8000-00000000e0c1';
const [WITH_TRIAGE_TICKET, WITH_UNMARKED_TICKET, WITHOUT_TICKETS] = ['00000000-0000-7000-8000-00000000c0d1', '00000000-0000-7000-8000-00000000c0d2', '00000000-0000-7000-8000-00000000c0d3'];

/** ADR-0114 §3: a deleted product takes the contacts only it knows; a contact other products know stays, without it. Never another tenant's. */
describe('ContactProductEraser (the contacts of a deleted product)', () => {
  let db: TestDatabase;
  let eraser: ContactProductEraser;

  beforeAll(async () => {
    db = await openTestDatabase();
    eraser = new ContactProductEraser(scoped(looseModel(db.connection, CONTACTS)) as never, new TicketContactPresenceReader(scoped(looseModel(db.connection, TICKETS)) as never));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([db.connection.collection(CONTACTS).deleteMany({}), db.connection.collection(TICKETS).deleteMany({})]);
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

  /** Contacts only the deleted product knows, each with its tickets: `knownInProductIds` misses triage tickets and lags the outbox (ADR-0057). */
  const knownOnlyInErased = async (): Promise<void> => {
    const erased = toBinary(ERASED_PRODUCT);
    await db.connection.collection(CONTACTS).insertMany([WITH_TRIAGE_TICKET, WITH_UNMARKED_TICKET, WITHOUT_TICKETS].map((id) => ({
      _id: toBinary(id), tenantId: toBinary(TEST_TENANT_ID), version: 1, seedCopy: id, knownInProductIds: [erased], identities: [{ productId: erased, externalUserId: id }],
    })) as never);
    await db.connection.collection(TICKETS).insertMany([
      { _id: toBinary('00000000-0000-7000-8000-00000000f0d1'), tenantId: toBinary(TEST_TENANT_ID), contactId: toBinary(WITH_TRIAGE_TICKET), productId: null },
      { _id: toBinary('00000000-0000-7000-8000-00000000f0d2'), tenantId: toBinary(TEST_TENANT_ID), contactId: toBinary(WITH_UNMARKED_TICKET), productId: toBinary(OTHER_PRODUCT) },
      // another tenant's ticket of the same contact id says nothing about this tenant's contact
      { _id: toBinary('00000000-0000-7000-8000-00000000f0d3'), tenantId: toBinary(OTHER_TENANT_ID), contactId: toBinary(WITHOUT_TICKETS), productId: toBinary(OTHER_PRODUCT) },
    ] as never);
  };

  it('keeps a contact only the product knows that has a ticket in triage or in a product not marked yet, without the product', async () => {
    await knownOnlyInErased();
    expect(await inTenant(TEST_TENANT_ID, () => eraser.count(ERASURE_TARGET))).toEqual({ contacts: 2 }); // the seeded one and WITHOUT_TICKETS
    await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    const left = await db.connection.collection(CONTACTS).find({ tenantId: toBinary(TEST_TENANT_ID) }).toArray();
    expect(left.map((doc) => doc['seedCopy'] as string).sort()).toEqual([WITH_TRIAGE_TICKET, WITH_UNMARKED_TICKET, 'kept'].sort());
    for (const id of [WITH_TRIAGE_TICKET, WITH_UNMARKED_TICKET]) {
      const kept = left.find((doc) => doc['seedCopy'] === id);
      expect([kept?.['knownInProductIds'], kept?.['identities'], kept?.['version']]).toEqual([[], [], 2]);
    }
  });
});
