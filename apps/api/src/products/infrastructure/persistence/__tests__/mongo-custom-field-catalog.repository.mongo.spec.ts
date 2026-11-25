import { productsCustomFieldEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { CustomFieldCatalog } from '../../../domain/custom-field-catalog.js';
import { OrganizationCustomFieldCatalog } from '../../../domain/organization-custom-field-catalog.js';
import type { OrganizationCustomFieldDefinitionSnapshot } from '../../../domain/organization-custom-field-catalog.js';

const definitionOf = (organization: OrganizationCustomFieldCatalog, id: string): OrganizationCustomFieldDefinitionSnapshot => {
  const definition = organization.field(id);
  if (definition === undefined) throw new Error('missing organization field');
  return definition;
};
import { CustomFieldCatalogSchema } from '../custom-field-catalog.schema.js';
import type { CustomFieldCatalogDoc } from '../custom-field-catalog.schema.js';
import { MongoCustomFieldCatalogRepository } from '../mongo-custom-field-catalog.repository.js';
import { customFieldCatalogRepositoryContract } from './custom-field-catalog.repository.contract.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('MongoCustomFieldCatalogRepository', () => {
  let db: TestDatabase;
  let catalogs: Model<CustomFieldCatalogDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoCustomFieldCatalogRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    catalogs = db.connection.model<CustomFieldCatalogDoc>('CustomFieldCatalog', CustomFieldCatalogSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([catalogs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsCustomFieldEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoCustomFieldCatalogRepository(scoped(catalogs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([catalogs.deleteMany({}), outbox.deleteMany({})]);
  };

  customFieldCatalogRepositoryContract(() => Promise.resolve({ repository, reset }));

  const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const aCatalog = (): CustomFieldCatalog => {
    const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
    const platform = expectOk(catalog.addField({ key: 'platform', label: 'Secret platform label', type: 'SELECT', options: [{ value: 'app', label: 'Secret option label' }] }, ctx));
    expectOk(catalog.addField({ key: 'appVersion', label: 'Secret version label', help: 'Secret help', type: 'TEXT', condition: { fieldId: platform, values: ['app'], raiseTo: 'REQUIRED' } }, ctx));
    return catalog;
  };

  it('writes the events with the aggregate, validated against the custom field contracts, without any label, help or option', async () => {
    await reset();
    expectOk(await repository.save(aCatalog()));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId)])).toEqual([
      ['products.custom-field-added', 'CustomFieldCatalog', PRODUCT],
      ['products.custom-field-added', 'CustomFieldCatalog', PRODUCT],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Secret/);
  });

  it('stores the product id, the field ids and the controller as BSON UUIDs in one document per product, with no index besides _id', async () => {
    await reset();
    expectOk(await repository.save(aCatalog()));
    const raw = await catalogs.collection.findOne({});
    const subtype = (value: unknown): number => (value as { sub_type: number }).sub_type;
    expect(subtype(raw?._id)).toBe(4);
    const fields = raw?.['fields'] as Array<{ id: unknown; condition: { fieldId: unknown } | null }>;
    expect(fields.map((f) => subtype(f.id))).toEqual([4, 4]);
    expect(subtype(fields[1]?.condition?.fieldId)).toBe(4);
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'fields', 'tenantId', 'version']);
    expect(await catalogs.countDocuments()).toBe(1);
    expect((await catalogs.collection.indexes()).map((i) => i.name)).toEqual(['_id_']);
  });

  it('stores the source and the trust of every field', async () => {
    await reset();
    expectOk(await repository.save(aCatalog()));
    const fields = (await catalogs.collection.findOne({}))?.['fields'] as Array<Record<string, unknown>>;
    expect(fields.map((f) => [f['source'], f['trust']])).toEqual([
      ['STATIC', null],
      ['STATIC', null],
    ]);
  });

  // ADR-0120 §2: the scope is stored only on an adopted field (absent reads as PRODUCT, no migration), and an adopted field has no label, help or options of its own.
  it('stores an adopted field with its scope and without label, help or options, and a field of the product without a scope', async () => {
    await reset();
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const plan = expectOk(organization.addField({ key: 'plan', label: 'Secret shared label', help: 'Secret shared help', type: 'SELECT', options: [{ value: 'basic', label: 'Secret shared option' }] }, ctx));
    const catalog = aCatalog();
    expectOk(catalog.adoptOrganizationField(definitionOf(organization, plan), {}, ctx));
    expectOk(await repository.save(catalog));
    const fields = (await catalogs.collection.findOne({}))?.['fields'] as Array<Record<string, unknown>>;
    expect(fields.map((f) => f['scope'] ?? null)).toEqual([null, null, 'ORGANIZATION']);
    expect(Object.keys(fields[2] ?? {}).sort()).toEqual(['archived', 'condition', 'defaultRule', 'fill', 'id', 'key', 'scope', 'sharedWithIntegrations', 'source', 'trust', 'type', 'visibleToCustomer']);
    expect(JSON.stringify(fields)).not.toMatch(/Secret shared/);
    const rows = await outbox.find({ type: 'products.custom-field-adopted' }).lean();
    expect(rows.map((r) => r.payload)).toEqual([{ productId: PRODUCT, fieldId: plan, key: 'plan' }]);
  });

  // ADR-0118 phase 3 adds `source` and `trust` with no migration: a field stored before them has STATIC options (phase 2 had no other) and, never CONTEXT, no trust.
  it('reads a field stored before sources and trust as STATIC without trust', async () => {
    await reset();
    const catalog = aCatalog();
    expectOk(await repository.save(catalog));
    await catalogs.collection.updateOne({}, { $unset: { 'fields.$[].source': '', 'fields.$[].trust': '' } });
    const fields = (await repository.findByProduct(PRODUCT)).unwrap().fields();
    expect(fields.map((f) => [f.source, f.trust])).toEqual([
      ['STATIC', null],
      ['STATIC', null],
    ]);
    expect(fields).toEqual(catalog.fields());
  });
});
