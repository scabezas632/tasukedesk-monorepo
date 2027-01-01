import { contactsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { searchTokens } from '../../../application/contact-search.js';
import type { ContactListCriteria } from '../../../application/ports/contact.reader.js';
import { Contact } from '../../../domain/contact.js';
import { ContactSchema } from '../contact.schema.js';
import type { ContactDoc } from '../contact.schema.js';
import { CONTACT_LIST_PROJECTION, CONTACT_LIST_SORT, contactListFilter, MongoContactReader } from '../mongo-contact.reader.js';
import { MongoContactKnownProducts } from '../mongo-contact-known-products.js';
import { MongoContactRepository } from '../mongo-contact.repository.js';
import { ACME, contactReaderContract, PRODUCT_A, PRODUCT_B } from './contact.reader.contract.js';

describe('MongoContactReader', () => {
  let db: TestDatabase;
  let contacts: Model<ContactDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoContactRepository;
  let reader: MongoContactReader;
  let known: MongoContactKnownProducts;

  beforeAll(async () => {
    db = await openTestDatabase();
    contacts = db.connection.model<ContactDoc>('Contact', ContactSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([contacts.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(contactsEventSchemas)) schemas.register(type, schema);
    repository = new MongoContactRepository(scoped(contacts), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new MongoContactReader(scoped(contacts));
    known = new MongoContactKnownProducts(scoped(contacts));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([contacts.deleteMany({}), outbox.deleteMany({})]);
  };

  contactReaderContract(() => Promise.resolve({ reader, repository, known, reset }));

  describe('what it asks the store', () => {
    const ctx = () => contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    /** Plans are only meaningful on data: on an empty collection every candidate index costs the same. */
    const fill = async (): Promise<void> => {
      await reset();
      const context = ctx();
      for (let i = 0; i < 60; i += 1) {
        const contact = expectOk(Contact.create({ email: `person-${i}@acme.example.com`, displayName: `Person ${i} Pérez`, companyId: i % 3 === 0 ? ACME : null }, context));
        expectOk(await repository.save(contact));
        await known.markKnownIn(contact.id, i % 2 === 0 ? PRODUCT_A : PRODUCT_B);
      }
    };
    const planOf = async (criteria: ContactListCriteria): Promise<string> => {
      const filter = contactListFilter(criteria) as Record<string, unknown>;
      const plan = (await contacts.find({ ...filter, tenantId: toBinary(TEST_TENANT_ID) }).sort(CONTACT_LIST_SORT).limit(criteria.limit).explain('executionStats')) as unknown as {
        queryPlanner: { winningPlan: unknown };
        executionStats: { totalDocsExamined: number };
      };
      return JSON.stringify({ winning: plan.queryPlanner.winningPlan, examined: plan.executionStats.totalDocsExamined });
    };

    it('asks for the fields of a row only, sorted by the order of the list', async () => {
      await fill();
      const asked = vi.spyOn(contacts.collection, 'find');
      await reader.page({ productIds: [PRODUCT_A], emailProductIds: [], limit: 5 });
      expect(asked.mock.calls[0]?.[1]).toMatchObject({ projection: CONTACT_LIST_PROJECTION, sort: CONTACT_LIST_SORT });
      expect(Object.keys(CONTACT_LIST_PROJECTION).sort()).toEqual(['companyId', 'frozenAt', 'knownInProductIds', 'pii.displayName', 'pii.email']); // never the identities nor the version
    });

    it('lists a product through the index of the products that know a contact, in its order, reading only the rows of the page', async () => {
      await fill();
      const plan = await planOf({ productIds: [PRODUCT_A], emailProductIds: [], limit: 5 });
      expect(plan).toContain('tenantId_1_knownInProductIds_1__id_-1');
      expect(plan).not.toContain('COLLSCAN');
      expect(plan).not.toContain('"stage":"SORT"');
      expect(JSON.parse(plan).examined).toBeLessThanOrEqual(5);
    });

    it('names the contacts of some addresses reading only them, however many the organization has', async () => {
      await fill();
      expect(await documentsRead(db, 'contacts', () => reader.findByEmails(['person-4@acme.example.com', 'nobody@acme.example.com']))).toBe(1);
    });

    it('names the people of a company reading only them, and never their address', async () => {
      await fill();
      const asked = vi.spyOn(contacts.collection, 'find');
      expect(await documentsRead(db, 'contacts', () => reader.namesInCompany(ACME))).toBe(20);
      expect(asked.mock.calls[0]?.[1]).toMatchObject({ projection: { 'pii.displayName': 1 } });
    });

    it('lists whose data are frozen reading only them, and only the page (ADR-0191 §5)', async () => {
      await fill();
      const some = await contacts.collection.find({}, { projection: { _id: 1 }, limit: 6 }).toArray();
      for (const [n, { _id }] of some.entries()) await contacts.collection.updateOne({ _id }, { $set: { frozenAt: new Date(Date.UTC(2027, 0, n + 1)) } });
      const [, second] = await reader.findFrozen({ limit: 2 });
      expect(await documentsRead(db, 'contacts', () => reader.findFrozen({ limit: 2 }))).toBe(2);
      expect(await documentsRead(db, 'contacts', () => reader.findFrozen({ limit: 2, after: second }))).toBe(3); // the two of the page, and the one it comes after
    });

    it('searches a name and an address through indexes, never a scan', async () => {
      await fill();
      expect(await planOf({ productIds: [PRODUCT_A], emailProductIds: [], match: { nameTerms: searchTokens('person 4'), companyIds: [] }, limit: 5 })).not.toContain('COLLSCAN');
      expect(await planOf({ productIds: [PRODUCT_A], emailProductIds: [PRODUCT_A], match: { nameTerms: [], companyIds: [], emailPrefix: 'person-4' }, limit: 5 })).not.toContain('COLLSCAN');
      expect(await planOf({ productIds: [PRODUCT_A], emailProductIds: [], companyId: ACME, limit: 5 })).not.toContain('COLLSCAN');
    });

    it('answers no query at all when nothing can match: no product in scope, a cursor or a company that is not an id, an empty search', async () => {
      await fill();
      const asked = vi.spyOn(contacts.collection, 'find');
      expect(await reader.page({ productIds: [], emailProductIds: [], limit: 5 })).toEqual([]);
      expect(await reader.page({ productIds: [PRODUCT_A], emailProductIds: [], after: 'x', limit: 5 })).toEqual([]);
      expect(await reader.page({ productIds: [PRODUCT_A], emailProductIds: [], companyId: 'acme', limit: 5 })).toEqual([]);
      expect(await reader.page({ productIds: [PRODUCT_A], emailProductIds: [], match: { nameTerms: [], companyIds: [], emailPrefix: 'person' }, limit: 5 })).toEqual([]);
      expect(asked).not.toHaveBeenCalled();
    });
  });
});
