import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { TenantLocationError } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { ReservedTenantSlugs, Tenant } from '../../../domain/tenant.js';
import { MongoTenantRepository } from '../mongo-tenant.repository.js';
import { TENANTS_COLLECTION, TenantSchema } from '../tenant.schema.js';
import type { TenantDoc } from '../tenant.schema.js';
import { tenantRepositoryContract } from './tenant.repository.contract.js';

describe('MongoTenantRepository', () => {
  let db: TestDatabase;
  let tenants: Model<TenantDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTenantRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    tenants = db.connection.model<TenantDoc>('Tenant', TenantSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tenants.init(), outbox.init()]);
    repository = new MongoTenantRepository(tenants, new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(new EventSchemaRegistry())));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([tenants.deleteMany({}), outbox.deleteMany({})]);
  };

  tenantRepositoryContract(() => Promise.resolve({ repository, reset }));

  it('stores a tenant in the tenants collection with a BSON UUID id and nothing else, writing no outbox row', async () => {
    await reset();
    expectOk(await repository.save(expectOk(Tenant.create({ id: TEST_TENANT_ID, slug: 'acme', name: 'Acme Corp' }, ReservedTenantSlugs.of([])))));
    const raw = await db.connection.collection(TENANTS_COLLECTION).findOne({});
    expect((raw?._id as unknown as { sub_type: number }).sub_type).toBe(4);
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'location', 'name', 'slug', 'status', 'version']);
    expect(raw).toMatchObject({ slug: 'acme', status: 'ACTIVE', location: { kind: 'SHARED' }, version: 1 });
    expect(await outbox.countDocuments()).toBe(0);
  });

  // The one reading of a stored location (`storedLocationOf`), shared with the global directory: the same fault, the same error.
  it('refuses to load a tenant whose stored location this code cannot serve, with the error the directory throws for it', async () => {
    await reset();
    expectOk(await repository.save(expectOk(Tenant.create({ id: TEST_TENANT_ID, slug: 'acme', name: 'Acme Corp' }, ReservedTenantSlugs.of([])))));
    await db.connection.collection(TENANTS_COLLECTION).updateOne({}, { $set: { location: { kind: 'CLUSTER' } } });
    await expect(repository.findById(TEST_TENANT_ID)).rejects.toThrow(TenantLocationError);
  });

  it('has exactly one unique index besides _id: the slug', async () => {
    const unique = (await tenants.collection.indexes()).filter((index) => index.unique === true && index.name !== '_id_');
    expect(unique.map((index) => index.key)).toEqual([{ slug: 1 }]);
  });
});
