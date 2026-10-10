import { contactsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Contact } from '../../../domain/contact.js';
import { ContactAlreadyExistsError } from '../../../domain/contact.errors.js';
import { ContactSchema } from '../contact.schema.js';
import type { ContactDoc } from '../contact.schema.js';
import { emailFilter, identityFilter, MongoContactRepository } from '../mongo-contact.repository.js';
import { COMPANY, contactRepositoryContract, OTHER_PRODUCT, PRODUCT } from './contact.repository.contract.js';
import { scoped, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';

const CANARY_EMAIL = 'canary-1@example.test';
const CANARY_NAME = 'Canary Person';
const CANARY_USER = 'canary-user-id-7';

describe('MongoContactRepository', () => {
  let db: TestDatabase;
  let contacts: Model<ContactDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoContactRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    contacts = db.connection.model<ContactDoc>('Contact', ContactSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([contacts.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(contactsEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoContactRepository(scoped(contacts), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([contacts.deleteMany({}), outbox.deleteMany({})]);
  };

  contactRepositoryContract(() => Promise.resolve({ repository, reset }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one id sequence: two contacts never share an id
  const system = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const aContact = (email: string, externalUserId?: string, displayName = 'Jane Doe'): Contact =>
    expectOk(Contact.create({ email, displayName, ...(externalUserId === undefined ? {} : { identity: { productId: PRODUCT, externalUserId } }) }, system()));

  // Retention (Ley 21.719, Phase 4): a future anonymizer must be able to clear the personal data of a contact in one place.
  it('keeps everything personal under `pii` (and the external user ids), so one update can clear it', async () => {
    await reset();
    const contact = aContact(CANARY_EMAIL, CANARY_USER, CANARY_NAME);
    expectOk(contact.changeCompany(COMPANY, system()));
    expectOk(await repository.save(contact));
    const raw = await contacts.collection.findOne({});
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'companyId', 'identities', 'pii', 'tenantId', 'version']);
    expect(raw?.['pii']).toEqual({ email: CANARY_EMAIL, displayName: CANARY_NAME });
    const outsidePii = JSON.stringify({ ...raw, pii: undefined, identities: undefined });
    expect(outsidePii).not.toContain(CANARY_EMAIL);
    expect(outsidePii).not.toContain(CANARY_NAME);
    expect(raw?.['identities']).toHaveLength(1); // the only other place: the external user id, cleared with the array
  });

  it('writes the events with the aggregate, validated against the contacts contracts, without any personal data', async () => {
    await reset();
    const contact = aContact(CANARY_EMAIL, CANARY_USER, CANARY_NAME);
    expectOk(contact.changeDetails({ email: 'canary-2@example.test', displayName: 'Canary Two' }, system()));
    expectOk(await repository.save(contact));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => r.type).sort()).toEqual(['contacts.contact-created', 'contacts.contact-details-changed', 'contacts.contact-identity-linked']);
    const text = JSON.stringify(rows);
    for (const secret of [CANARY_EMAIL, CANARY_NAME, CANARY_USER, 'canary-2', 'Canary Two']) expect(text).not.toContain(secret);
  });

  it('stores the company and the product of every identity as BSON UUIDs (never text, ADR-0018)', async () => {
    await reset();
    const contact = aContact('jane@acme.example.com', 'u-1');
    expectOk(contact.changeCompany(COMPANY, system()));
    expectOk(await repository.save(contact));
    const raw = await contacts.collection.findOne({});
    const subtypes = [raw?._id, raw?.['companyId'], raw?.['identities'][0].productId].map((id: { sub_type: number }) => id.sub_type);
    expect(subtypes).toEqual([4, 4, 4]);
  });

  it('backs the uniqueness with two unique PARTIAL indexes per tenant: contacts without an address or an identity are not indexed', async () => {
    const unique = (await contacts.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.map((i) => i.key)).toEqual(expect.arrayContaining([{ tenantId: 1, 'pii.email': 1 }, { tenantId: 1, 'identities.productId': 1, 'identities.externalUserId': 1 }]));
    expect(unique.find((i) => 'pii.email' in (i.key as object))).toMatchObject({ partialFilterExpression: { 'pii.email': { $type: 'string' } } });
    expect(unique.find((i) => 'identities.productId' in (i.key as object))).toMatchObject({ partialFilterExpression: { 'identities.externalUserId': { $exists: true } } });
    expect(unique).toHaveLength(2);
  });

  it('looks a contact up by address and by identity through an index, never a scan', async () => {
    await reset();
    expectOk(await repository.save(aContact('jane@acme.example.com', 'u-1')));
    for (const [name, plan] of [
      // What the chokepoint sends: the filter within the tenant.
      ['address', await contacts.find({ ...emailFilter('jane@acme.example.com'), tenantId: toBinary(TEST_TENANT_ID) }).explain('queryPlanner')],
      ['identity', await contacts.find({ ...identityFilter({ productId: PRODUCT, externalUserId: 'u-1' }), tenantId: toBinary(TEST_TENANT_ID) }).explain('queryPlanner')],
    ] as const) {
      expect(JSON.stringify(plan), name).toContain('IXSCAN');
      expect(JSON.stringify(plan), name).not.toContain('COLLSCAN');
    }
  });

  // Two requests that both found the address or the identity free and both try to take it. No read-then-write check can
  // stop that: only the unique index does, and the loser must come back as the specific error with nothing left behind.
  it('lets exactly one of two concurrent creations with the same address succeed, and leaves one contact and its events', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const results = await Promise.all([repository.save(aContact('jane@acme.example.com', 'u-1')), repository.save(aContact('JANE@acme.example.com', 'u-2'))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expect(expectErr(results.find((r) => r.isErr()) as (typeof results)[number], ContactAlreadyExistsError).reason).toBe('EMAIL');
      expect(await contacts.countDocuments({})).toBe(1);
      expect(await outbox.countDocuments({})).toBe(2); // created + identity linked of the winner only
    }
  });

  it('lets exactly one of two concurrent creations with the same external identity succeed', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const results = await Promise.all([repository.save(aContact('jane@acme.example.com', 'u-1')), repository.save(aContact('john@acme.example.com', 'u-1'))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expect(expectErr(results.find((r) => r.isErr()) as (typeof results)[number], ContactAlreadyExistsError).reason).toBe('IDENTITY');
      expect(await contacts.countDocuments({})).toBe(1);
      // The loser's aggregate and its events are one transaction: nothing of it survives, as in the address race above.
      expect(await outbox.countDocuments({})).toBe(2); // created + identity linked, of the winner only
    }
  });

  it('keeps the contacts of two products apart: the same external user id in each is two identities', async () => {
    await reset();
    const jane = aContact('jane@acme.example.com', 'u-1');
    const john = expectOk(Contact.create({ email: 'john@acme.example.com', displayName: 'John', identity: { productId: OTHER_PRODUCT, externalUserId: 'u-1' } }, system()));
    expectOk(await repository.save(jane));
    expectOk(await repository.save(john));
    expect((await repository.findByIdentity({ productId: OTHER_PRODUCT, externalUserId: 'u-1' })).unwrap().id).toBe(john.id);
  });
});
