import { contactsEventSchemas, contactsEventSchemasV2 } from '@tasuke/contracts';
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
import { emailFilter, groupIdentityFilter, identityFilter, MongoContactRepository, withoutCompanyByDomainFilter } from '../mongo-contact.repository.js';
import { MongoBulletinCustomers } from '../mongo-bulletin-customers.js';
import { MongoContactKnownProducts } from '../mongo-contact-known-products.js';
import { COMPANY, contactRepositoryContract, OTHER_PRODUCT, PRODUCT } from './contact.repository.contract.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';

const CANARY_EMAIL = 'canary-1@example.test';
const CANARY_NAME = 'Canary Person';
const CANARY_USER = 'canary-user-id-7';

describe('MongoContactRepository', () => {
  let db: TestDatabase;
  let contacts: Model<ContactDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoContactRepository;
  let known: MongoContactKnownProducts;
  let writer: AggregateWriter;

  beforeAll(async () => {
    db = await openTestDatabase();
    contacts = db.connection.model<ContactDoc>('Contact', ContactSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([contacts.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(contactsEventSchemas)) schemas.register(type, schema); // the real contracts
    for (const [type, schema] of Object.entries(contactsEventSchemasV2)) schemas.register(type, schema, 2);
    writer = new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas));
    repository = new MongoContactRepository(scoped(contacts), writer);
    known = new MongoContactKnownProducts(scoped(contacts));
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
  const knownIn = async (): Promise<string[]> => ((await contacts.collection.findOne({}))?.['knownInProductIds'] as Binary[]).map(fromBinary);
  const aContact = (email: string, externalUserId?: string, displayName = 'Jane Doe'): Contact =>
    expectOk(Contact.create({ email, displayName, ...(externalUserId === undefined ? {} : { identity: { productId: PRODUCT, externalUserId } }) }, system()));

  // Retention (Ley 21.719, Phase 4): a future anonymizer must be able to clear the personal data of a contact in one place.
  it('keeps everything personal under `pii` (and the external user ids), so one update can clear it', async () => {
    await reset();
    const contact = aContact(CANARY_EMAIL, CANARY_USER, CANARY_NAME);
    expectOk(contact.changeCompany(COMPANY, 'CONTACT_LINK', system()));
    contact.flagBouncedAddress({ email: CANARY_EMAIL, code: 'MAILBOX_FULL', at: new Date('2020-01-01T00:00:00.000Z') }, system());
    expectOk(await repository.save(contact));
    const raw = await contacts.collection.findOne({});
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'bounce', 'bounceClearedAt', 'companyId', 'frozenAt', 'identities', 'knownInProductIds', 'lastActivityAt', 'pii', 'tenantId', 'version']);
    // The search keys of the name (ADR-0057) are derived from it, so they live with it: the tombstone of `pii` clears them too. So is the address a bounce flagged (ADR-0061 §8).
    // The domain of the address too (ADR-0092 §1): a domain of one's own can identify a person.
    expect(raw?.['pii']).toEqual({ email: CANARY_EMAIL, displayName: CANARY_NAME, nameTokens: ['canary', 'person'], bouncedEmail: CANARY_EMAIL, emailDomain: 'example.test' });
    const outsidePii = JSON.stringify({ ...raw, pii: undefined, identities: undefined });
    expect(outsidePii).not.toContain(CANARY_EMAIL);
    expect(outsidePii).not.toContain(CANARY_NAME);
    expect(raw?.['identities']).toHaveLength(1); // the only other place: the external user id, cleared with the array
  });

  // ADR-0057: the directory lists the contacts a product knows through an index, so the products that know a contact are kept on it. An identity of a
  // product is one way (written with the aggregate); a ticket is the other (`markKnownIn`, by the handler of the ticket events). Neither erases the other.
  it('records the products of its identities as products that know the contact, and keeps a product a ticket added when an identity is linked later', async () => {
    await reset();
    const contact = aContact('jane@acme.example.com', 'u-1');
    expectOk(await repository.save(contact));
    expect(await knownIn()).toEqual([PRODUCT]);

    await known.markKnownIn(contact.id, COMPANY); // any product id: a ticket of it
    const loaded = (await repository.findById(contact.id)).unwrap();
    expectOk(loaded.linkIdentity({ productId: OTHER_PRODUCT, externalUserId: 'u-9' }, system()));
    expectOk(await repository.save(loaded));
    const ids = (await contacts.collection.findOne({}))?.['knownInProductIds'] as Binary[];
    expect(ids.map((id) => id.sub_type)).toEqual([4, 4, 4]); // BSON UUIDs, never text
    expect((await knownIn()).sort()).toEqual([PRODUCT, COMPANY, OTHER_PRODUCT].sort());
  });

  // ADR-0173 §10: «guarda contacto, comunicado y fecha», beside the contact and out of its aggregate.
  it('keeps what a customer said of an incident as an id and a date, which no save of the contact erases nor makes stale', async () => {
    await reset();
    const [customers, contact, at] = [new MongoBulletinCustomers(scoped(contacts)), aContact('jane@acme.example.com', 'u-1'), new Date('2026-12-26T12:00:00.000Z')];
    expectOk(await repository.save(contact));
    const loaded = (await repository.findById(contact.id)).unwrap();
    await customers.markAffected({ contactId: contact.id, bulletinId: COMPANY, at }); // any id
    expectOk(loaded.changeCompany(COMPANY, 'CONTACT_LINK', system()));
    expectOk(await repository.save(loaded));
    expect((await contacts.collection.findOne({}))?.['affectedBy']).toEqual([{ bulletinId: toBinary(COMPANY), at }]);
  });

  // The products of a new identity are added to the column in the SAME unit of work as the versioned write: if adding them fails, nothing of the save stays
  // (neither the aggregate nor its outbox rows), even when the caller runs no unit of work of its own.
  it('adds the products of a linked identity atomically with the aggregate and its events: a failure leaves nothing behind', async () => {
    await reset();
    const contact = aContact('jane@acme.example.com', 'u-1');
    expectOk(await repository.save(contact));
    const failing = scoped(contacts);
    const plain = failing.updateOne.bind(failing);
    failing.updateOne = (filter, update, options) => ('$addToSet' in update ? Promise.reject(new Error('store unavailable')) : plain(filter, update, options));
    const fragile = new MongoContactRepository(failing, writer);
    const loaded = (await fragile.findById(contact.id)).unwrap();
    expectOk(loaded.linkIdentity({ productId: OTHER_PRODUCT, externalUserId: 'u-9' }, system()));
    const outboxBefore = await outbox.countDocuments({});
    await expect(fragile.save(loaded)).rejects.toThrow('store unavailable');
    const raw = await contacts.collection.findOne({});
    expect(raw?.['version']).toBe(1);
    expect(raw?.['identities']).toHaveLength(1);
    expect(await outbox.countDocuments({})).toBe(outboxBefore);
  });

  it('marks a contact known in a product idempotently, and only in its own tenant', async () => {
    await reset();
    const contact = aContact('jane@acme.example.com');
    expectOk(await repository.save(contact));
    expect((await contacts.collection.findOne({}))?.['knownInProductIds']).toEqual([]);
    await known.markKnownIn(contact.id, PRODUCT);
    await known.markKnownIn(contact.id.toUpperCase(), PRODUCT);
    await inTenant(OTHER_TENANT_ID, () => known.markKnownIn(contact.id, OTHER_PRODUCT));
    await known.markKnownIn('jane', PRODUCT); // not an id: nothing, and no throw
    await known.markKnownIn(contact.id, 'product');
    expect(await knownIn()).toEqual([PRODUCT]);
    expect((await contacts.collection.findOne({}))?.['version']).toBe(1); // a read-side column: the aggregate's version does not move
  });

  it('keeps the name tokens without accents or capitals, and recomputes them when the name changes', async () => {
    await reset();
    const contact = aContact('jose@acme.example.com', undefined, 'José  PÉREZ-Ñuñez');
    expectOk(await repository.save(contact));
    expect((await contacts.collection.findOne({}))?.['pii'].nameTokens).toEqual(['jose', 'perez', 'nunez']);
    const loaded = (await repository.findById(contact.id)).unwrap();
    expectOk(loaded.changeDetails({ displayName: 'Ana María' }, system()));
    expectOk(await repository.save(loaded));
    expect((await contacts.collection.findOne({}))?.['pii'].nameTokens).toEqual(['ana', 'maria']);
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
    expectOk(contact.changeCompany(COMPANY, 'CONTACT_LINK', system()));
    expectOk(await repository.save(contact));
    const raw = await contacts.collection.findOne({});
    const subtypes = [raw?._id, raw?.['companyId'], raw?.['identities'][0].productId].map((id: { sub_type: number }) => id.sub_type);
    expect(subtypes).toEqual([4, 4, 4]);
  });

  it('backs the uniqueness with three unique PARTIAL indexes per tenant: contacts without an address, an identity or a group identity are not indexed', async () => {
    const unique = (await contacts.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.map((i) => i.key)).toEqual(expect.arrayContaining([{ tenantId: 1, 'pii.email': 1 }, { tenantId: 1, 'identities.productId': 1, 'identities.externalUserId': 1 }, { tenantId: 1, 'groupIdentities.groupId': 1, 'groupIdentities.externalUserId': 1 }]));
    expect(unique.find((i) => 'pii.email' in (i.key as object))).toMatchObject({ partialFilterExpression: { 'pii.email': { $type: 'string' } } });
    expect(unique.find((i) => 'identities.productId' in (i.key as object))).toMatchObject({ partialFilterExpression: { 'identities.externalUserId': { $exists: true } } });
    expect(unique.find((i) => 'groupIdentities.groupId' in (i.key as object))).toMatchObject({ partialFilterExpression: { 'groupIdentities.externalUserId': { $exists: true } } });
    expect(unique).toHaveLength(3);
  });

  it('looks a contact up by address and by identity through an index, never a scan', async () => {
    await reset();
    expectOk(await repository.save(aContact('jane@acme.example.com', 'u-1')));
    for (const [name, plan] of [
      // What the chokepoint sends: the filter within the tenant.
      ['address', await contacts.find({ ...emailFilter('jane@acme.example.com'), tenantId: toBinary(TEST_TENANT_ID) }).explain('queryPlanner')],
      ['identity', await contacts.find({ ...identityFilter({ productId: PRODUCT, externalUserId: 'u-1' }), tenantId: toBinary(TEST_TENANT_ID) }).explain('queryPlanner')],
      ['group identity', await contacts.find({ ...groupIdentityFilter({ groupId: PRODUCT, externalUserId: 'u-1' }), tenantId: toBinary(TEST_TENANT_ID) }).explain('queryPlanner')],
    ] as const) {
      expect(JSON.stringify(plan), name).toContain('IXSCAN');
      expect(JSON.stringify(plan), name).not.toContain('COLLSCAN');
    }
  });

  // ADR-0116 §3: the field is forward compatible: the contacts stored before groups have none, read as none, and a save of a contact without one writes none.
  it('writes no group identities field for a contact without one, and reads its absence as none', async () => {
    await reset();
    const contact = aContact('jane@acme.example.com', 'u-1');
    expectOk(await repository.save(contact));
    expect(await contacts.collection.findOne({})).not.toHaveProperty('groupIdentities');
    expect((await repository.findById(contact.id)).unwrap().toSnapshot().groupIdentities).toEqual([]);
  });

  it('rewrites the domain of the address when the address changes (ADR-0092 §1)', async () => {
    await reset();
    const contact = aContact('jane@acme.example.com');
    expectOk(await repository.save(contact));
    expect((await contacts.collection.findOne({}))?.['pii'].emailDomain).toBe('acme.example.com');
    const loaded = (await repository.findById(contact.id)).unwrap();
    expectOk(loaded.changeDetails({ email: 'jane@other.example.org' }, system()));
    expectOk(await repository.save(loaded));
    expect((await contacts.collection.findOne({}))?.['pii'].emailDomain).toBe('other.example.org');
  });

  // ADR-0092 §1: the contacts of a domain without a company are found through `{ tenantId, pii.emailDomain, companyId }` (with `_id` last, the order of the
  // pages), never a scan nor a sort in memory. Plans are read on data: on an empty collection every candidate index costs the same.
  it('pages and counts the contacts of a domain without a company through its index, never a scan nor a sort in memory', async () => {
    await reset();
    for (let i = 0; i < 20; i += 1) expectOk(await repository.save(aContact(`p${String(i)}@${i % 2 === 0 ? 'acme.example.com' : 'other.example.org'}`)));
    const index = (await contacts.collection.indexes()).find((i) => 'pii.emailDomain' in (i.key as object));
    expect(index?.key).toEqual({ tenantId: 1, 'pii.emailDomain': 1, companyId: 1, _id: 1 });
    const filter = { ...withoutCompanyByDomainFilter('acme.example.com'), tenantId: toBinary(TEST_TENANT_ID) };
    const winning = (plan: unknown): string => JSON.stringify((plan as { queryPlanner: { winningPlan: unknown } }).queryPlanner.winningPlan);
    const page = winning(await contacts.collection.find(filter).sort({ _id: 1 }).limit(5).explain('queryPlanner'));
    expect(page).toContain('"indexName":"tenantId_1_pii.emailDomain_1_companyId_1__id_1"');
    expect(page).not.toContain('COLLSCAN');
    expect(page).not.toContain('"stage":"SORT"');
    const count = winning(await contacts.collection.find(filter).explain('queryPlanner'));
    expect(count).toContain('IXSCAN');
    expect(count).not.toContain('COLLSCAN');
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
