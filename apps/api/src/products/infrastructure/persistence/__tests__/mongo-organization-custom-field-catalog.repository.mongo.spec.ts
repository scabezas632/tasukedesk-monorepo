import { productsCustomFieldEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID, contextOfCurrentTenant, scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { OrganizationCustomFieldCatalog } from '../../../domain/organization-custom-field-catalog.js';
import { MongoOrganizationCustomFieldCatalogRepository } from '../mongo-organization-custom-field-catalog.repository.js';
import { ORGANIZATION_CUSTOM_FIELD_CATALOGS_COLLECTION, OrganizationCustomFieldCatalogSchema } from '../organization-custom-field-catalog.schema.js';
import type { OrganizationCustomFieldCatalogDoc } from '../organization-custom-field-catalog.schema.js';
import { organizationCustomFieldCatalogRepositoryContract } from './organization-custom-field-catalog.repository.contract.js';

describe('MongoOrganizationCustomFieldCatalogRepository', () => {
  let db: TestDatabase;
  let catalogs: Model<OrganizationCustomFieldCatalogDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoOrganizationCustomFieldCatalogRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    catalogs = db.connection.model<OrganizationCustomFieldCatalogDoc>('OrganizationCustomFieldCatalog', OrganizationCustomFieldCatalogSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([catalogs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsCustomFieldEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoOrganizationCustomFieldCatalogRepository(scoped(catalogs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([catalogs.deleteMany({}), outbox.deleteMany({})]);
  };

  organizationCustomFieldCatalogRepositoryContract(() => Promise.resolve({ repository, reset }));

  const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const aCatalog = (): OrganizationCustomFieldCatalog => {
    const catalog = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    expectOk(catalog.addField({ key: 'plan', label: 'Secret plan label', help: 'Secret help', type: 'SELECT', options: [{ value: 'basic', label: 'Secret option label' }] }, ctx));
    expectOk(catalog.addField({ key: 'companyId', label: 'Secret company label', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN' }, ctx));
    return catalog;
  };

  it('is stored in organization_custom_field_catalogs', () => {
    expect(ORGANIZATION_CUSTOM_FIELD_CATALOGS_COLLECTION).toBe('organization_custom_field_catalogs');
    expect(catalogs.collection.collectionName).toBe('organization_custom_field_catalogs');
  });

  it('writes the events with the aggregate, without any label, help or option', async () => {
    await reset();
    expectOk(await repository.save(aCatalog()));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId), r.productId ?? null])).toEqual([
      ['products.organization-custom-field-added', 'OrganizationCustomFieldCatalog', TEST_TENANT_ID, null],
      ['products.organization-custom-field-added', 'OrganizationCustomFieldCatalog', TEST_TENANT_ID, null],
    ]);
    expect(rows.map((r) => (r.payload as { key: string }).key)).toEqual(['plan', 'companyId']);
    expect(JSON.stringify(rows)).not.toMatch(/Secret/);
  });

  it('writes a promotion with the field id, key and product only (ADR-0120 §5)', async () => {
    await reset();
    const catalog = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const fieldId = '00000000-0000-7000-8000-0000000000f7';
    const productId = '00000000-0000-7000-8000-0000000000aa';
    const definition = { id: fieldId, key: 'plan', label: 'Secret plan label', help: null, type: 'SELECT', fill: 'MANUAL', source: 'STATIC', trust: null, options: [{ value: 'basic', label: 'Secret option' }], archived: false } as const;
    expectOk(catalog.promoteField({ ...definition, options: [...definition.options] }, productId, ctx));
    expectOk(await repository.save(catalog));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.payload])).toEqual([['products.organization-custom-field-promoted', { fieldId, key: 'plan', productId }]]);
    expect(JSON.stringify(rows)).not.toMatch(/Secret/);
    expect((await repository.findByTenant(TEST_TENANT_ID)).unwrap().field(fieldId)).toMatchObject({ id: fieldId, key: 'plan', label: 'Secret plan label' });
  });

  it('stores the tenant id as _id and the field ids as BSON UUIDs in one document per organization, with no index besides _id', async () => {
    await reset();
    expectOk(await repository.save(aCatalog()));
    const raw = await catalogs.collection.findOne({});
    const subtype = (value: unknown): number => (value as { sub_type: number }).sub_type;
    expect(subtype(raw?._id)).toBe(4);
    expect(fromBinary(raw?._id as never)).toBe(TEST_TENANT_ID);
    const fields = raw?.['fields'] as Array<Record<string, unknown>>;
    expect(fields.map((f) => subtype(f['id']))).toEqual([4, 4]);
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'fields', 'tenantId', 'version']);
    expect(Object.keys(fields[0] ?? {}).sort()).toEqual(['archived', 'fill', 'help', 'id', 'key', 'label', 'options', 'source', 'trust', 'type']);
    expect(await catalogs.countDocuments()).toBe(1);
    expect((await catalogs.collection.indexes()).map((i) => i.name)).toEqual(['_id_']);
  });
});
