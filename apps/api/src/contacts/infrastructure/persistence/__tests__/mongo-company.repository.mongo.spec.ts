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
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Company } from '../../../domain/company.js';
import { CompanyDomainTakenError, CompanyNameTakenError } from '../../../domain/company.errors.js';
import { StaticFreeEmailProviders } from '../../../domain/free-email-providers.js';
import { CompanySchema } from '../company.schema.js';
import type { CompanyDoc } from '../company.schema.js';
import { MongoCompanyRepository } from '../mongo-company.repository.js';
import { companyRepositoryContract } from './company.repository.contract.js';
import { scoped, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

describe('MongoCompanyRepository', () => {
  let db: TestDatabase;
  let companies: Model<CompanyDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoCompanyRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    companies = db.connection.model<CompanyDoc>('Company', CompanySchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([companies.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(contactsEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoCompanyRepository(scoped(companies), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([companies.deleteMany({}), outbox.deleteMany({})]);
  };

  companyRepositoryContract(() => Promise.resolve({ repository, reset }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one id sequence: two companies never share an id
  const system = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const providers = new StaticFreeEmailProviders();
  const aCompany = (name: string, ...domains: string[]): Company => {
    const company = expectOk(Company.create({ name }, system()));
    for (const domain of domains) expectOk(company.addDomain(domain, providers, system()));
    return company;
  };

  it('writes the events with the aggregate, validated against the contacts contracts, without the name', async () => {
    await reset();
    const company = aCompany('Secret Company Name', 'acme.example.com');
    expectOk(await repository.save(company));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId), r.payload]).sort()).toEqual(
      [
        ['contacts.company-created', 'Company', company.id, { companyId: company.id }],
        ['contacts.company-domain-added', 'Company', company.id, { companyId: company.id, domain: 'acme.example.com' }],
      ].sort(),
    );
    expect(JSON.stringify(rows)).not.toContain('Secret Company Name');
  });

  it('stores the id as a BSON UUID (never text, ADR-0018)', async () => {
    await reset();
    expectOk(await repository.save(aCompany('Acme')));
    const raw = await companies.collection.findOne({});
    expect((raw?._id as unknown as { sub_type: number }).sub_type).toBe(4);
  });

  it('backs the uniqueness of names and domains with unique indexes per tenant, the domain one PARTIAL (a company without domains is not indexed)', async () => {
    const unique = (await companies.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.map((i) => i.key)).toEqual(expect.arrayContaining([{ tenantId: 1, nameKey: 1 }, { tenantId: 1, domains: 1 }]));
    expect(unique.find((i) => 'domains' in (i.key as object))).toMatchObject({ partialFilterExpression: { 'domains.0': { $exists: true } } });
    expect(unique).toHaveLength(2);
  });

  it('looks a domain and a name up through an index, never a scan', async () => {
    const tenantId = toBinary(TEST_TENANT_ID); // what the chokepoint adds
    const byDomain = await companies.find({ tenantId, domains: 'acme.example.com', 'domains.0': { $exists: true } }).explain('queryPlanner');
    const byName = await companies.find({ tenantId, nameKey: 'acme' }).explain('queryPlanner');
    expect(JSON.stringify(byDomain)).toContain('IXSCAN');
    expect(JSON.stringify(byName)).toContain('IXSCAN');
  });

  // Two requests that both found the name or the domain free and both try to take it. No read-then-write check can stop
  // that: only the unique index does, and the loser must come back as the specific error with nothing left behind.
  it('lets exactly one of two concurrent creations of the same name succeed, and leaves one company and its events', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const results = await Promise.all([repository.save(aCompany('Acme')), repository.save(aCompany('ACME'))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expectErr(results.find((r) => r.isErr()) as (typeof results)[number], CompanyNameTakenError);
      expect(await companies.countDocuments({})).toBe(1);
      expect(await outbox.countDocuments({})).toBe(1); // the loser's transaction rolled its event back
    }
  });

  it('lets exactly one of two concurrent companies take the same domain', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const results = await Promise.all([repository.save(aCompany('First', 'acme.example.com')), repository.save(aCompany('Second', 'acme.example.com'))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expectErr(results.find((r) => r.isErr()) as (typeof results)[number], CompanyDomainTakenError);
      expect(await companies.countDocuments({})).toBe(1);
      expect(await outbox.countDocuments({})).toBe(2); // created + domain added of the winner only
    }
  });
});
