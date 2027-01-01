import { contactsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { StaticFreeEmailProviders } from '../../../domain/free-email-providers.js';
import { CompanySchema } from '../company.schema.js';
import type { CompanyDoc } from '../company.schema.js';
import { ContactSchema } from '../contact.schema.js';
import type { ContactDoc } from '../contact.schema.js';
import { MongoCompanyRepository } from '../mongo-company.repository.js';
import { MongoContactRepository } from '../mongo-contact.repository.js';
import { ResolveContact } from '../../../application/resolve-contact.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { Company } from '../../../domain/company.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'contact-authentication' };

/**
 * The concurrency promise of the chain against the real unique indexes and transactions (ADR-0023, docs/03). On MongoDB the
 * loser of these races is usually re-run by the driver after a transient write conflict; the explicit second attempt for a
 * duplicate that comes back as an error is pinned with a simulated winner in `resolve-contact.spec.ts`.
 */
describe('ResolveContact against MongoDB', () => {
  let db: TestDatabase;
  let contacts: Model<ContactDoc>;
  let companies: Model<CompanyDoc>;
  let outbox: Model<OutboxDoc>;
  let companyRepository: MongoCompanyRepository;
  let resolve: ResolveContact;

  beforeAll(async () => {
    db = await openTestDatabase();
    contacts = db.connection.model<ContactDoc>('Contact', ContactSchema);
    companies = db.connection.model<CompanyDoc>('Company', CompanySchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([contacts.init(), companies.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(contactsEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    companyRepository = new MongoCompanyRepository(scoped(companies), writer);
    resolve = new ResolveContact(
      new MongoContactRepository(scoped(contacts), writer),
      companyRepository,
      new StaticFreeEmailProviders(),
      unitOfWork,
      new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()),
      new FakeAppLogger(),
    );
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([contacts.deleteMany({}), outbox.deleteMany({})]);
  });

  const claims = (externalUserId: string, email: string) => ({ productId: PRODUCT, externalUserId, email, displayName: 'Jane Doe' });

  it('resolves several concurrent first sights of the same user to ONE contact', async () => {
    for (let round = 0; round < 5; round += 1) {
      await Promise.all([contacts.deleteMany({}), outbox.deleteMany({})]);
      const results = await Promise.all(Array.from({ length: 4 }, () => resolve.execute({ actor: SYSTEM, systemUser: claims('user-1', 'jane@acme.example.com') })));
      const ids = results.map((r) => expectOk(r).contactId);
      expect(new Set(ids).size).toBe(1);
      expect(results.filter((r) => expectOk(r).created)).toHaveLength(1); // exactly one of them created it
      expect(await contacts.countDocuments({})).toBe(1);
      expect(await outbox.countDocuments({ type: 'contacts.contact-created' })).toBe(1);
    }
  });

  it('resolves every one of several requests at once of who was away for more than a day (ADR-0191 §6)', async () => {
    for (let round = 0; round < 5; round += 1) {
      await Promise.all([contacts.deleteMany({}), outbox.deleteMany({})]);
      const contactId = expectOk(await resolve.execute({ actor: SYSTEM, systemUser: claims('user-1', 'jane@acme.example.com') })).contactId;
      await contacts.updateMany({}, { $set: { lastActivityAt: new Date('2020-01-01T00:00:00.000Z') } });
      const results = await Promise.all(Array.from({ length: 6 }, () => resolve.execute({ actor: SYSTEM, systemUser: claims('user-1', 'jane@acme.example.com') })));
      expect(results.map((r) => expectOk(r).contactId)).toEqual(Array.from({ length: 6 }, () => contactId));
      expect((await contacts.findOne({}).lean())?.lastActivityAt?.getFullYear()).toBeGreaterThan(2020);
    }
  });

  it('resolves two identities that arrive with the same address at the same time to one contact holding both', async () => {
    for (let round = 0; round < 5; round += 1) {
      await Promise.all([contacts.deleteMany({}), outbox.deleteMany({})]);
      const results = await Promise.all([
        resolve.execute({ actor: SYSTEM, systemUser: claims('user-1', 'jane@acme.example.com') }),
        resolve.execute({ actor: SYSTEM, systemUser: claims('user-2', 'JANE@acme.example.com') }),
      ]);
      expect(new Set(results.map((r) => expectOk(r).contactId)).size).toBe(1);
      const stored = await contacts.find({}).lean();
      expect(stored).toHaveLength(1);
      expect(stored[0]?.identities.map((i) => i.externalUserId).sort()).toEqual(['user-1', 'user-2']);
    }
  });

  it('resolves a token and a mail of the same address at the same time to one contact', async () => {
    for (let round = 0; round < 5; round += 1) {
      await Promise.all([contacts.deleteMany({}), outbox.deleteMany({})]);
      const results = await Promise.all([
        resolve.execute({ actor: SYSTEM, systemUser: claims('user-1', 'jane@acme.example.com') }),
        resolve.execute({ actor: SYSTEM, email: 'Jane@Acme.Example.com' }),
      ]);
      expect(new Set(results.map((r) => expectOk(r).contactId)).size).toBe(1);
      expect(await contacts.countDocuments({})).toBe(1);
    }
  });

  // ADR-0030 §6: contacts and companies are per tenant, so the chain never crosses one. The same address in another tenant is a contact of its own, and
  // the company that owns its domain in the first tenant is not looked at.
  it('resolves an address in each tenant to a contact of that tenant, and links only a company of that tenant', async () => {
    await companies.deleteMany({});
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const acme = expectOk(Company.create({ name: 'Acme' }, contexts.create({ actor: SYSTEM })));
    expectOk(acme.addDomain('acme.example.com', new StaticFreeEmailProviders(), contexts.create({ actor: SYSTEM })));
    expectOk(await companyRepository.save(acme));
    const here = expectOk(await resolve.execute({ actor: SYSTEM, email: 'jane@acme.example.com' }));
    const there = expectOk(await inTenant(OTHER_TENANT_ID, () => resolve.execute({ actor: { ...SYSTEM, tenantId: OTHER_TENANT_ID }, email: 'jane@acme.example.com' })));
    expect(here).toMatchObject({ companyId: acme.id, created: true });
    expect(there).toMatchObject({ companyId: null, created: true });
    expect(there.contactId).not.toBe(here.contactId);
  });
});
