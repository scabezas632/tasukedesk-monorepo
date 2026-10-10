import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { identityEventSchemas } from '@tasuke/contracts';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../../shared/infrastructure/persistence/mongo-errors.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ApiKey } from '../../../domain/api-key.js';
import { ApiKeySchema } from '../api-key.schema.js';
import type { ApiKeyDoc } from '../api-key.schema.js';
import { MongoApiKeyRepository } from '../mongo-api-key.repository.js';
import { apiKeyRepositoryContract } from './api-key.repository.contract.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

const SECRET_HASH = 'c'.repeat(64);

describe('MongoApiKeyRepository', () => {
  let db: TestDatabase;
  let apiKeys: Model<ApiKeyDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoApiKeyRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    apiKeys = db.connection.model<ApiKeyDoc>('ApiKey', ApiKeySchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([apiKeys.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoApiKeyRepository(scoped(apiKeys), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  apiKeyRepositoryContract(() =>
    Promise.resolve({
      repository,
      reset: async () => {
        await Promise.all([apiKeys.deleteMany({}), outbox.deleteMany({})]);
      },
    }),
  );

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one id sequence: two keys never share an id
  const issued = (prefix: string): ApiKey => {
    const ctx = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    return expectOk(ApiKey.issue({ productId: '00000000-0000-7000-8000-0000000000aa', label: 'Backoffice', scopes: ['tickets:create'], prefix, secretHash: SECRET_HASH, createdBy: '00000000-0000-7000-8000-00000000ad01' }, ctx));
  };

  it('writes the event with the aggregate, validated against the identity contracts, without label or hash', async () => {
    await Promise.all([apiKeys.deleteMany({}), outbox.deleteMany({})]);
    expectOk(await repository.save(issued('1111111111111111')));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => r.type)).toEqual(['identity.api-key-created']);
    expect(JSON.stringify(rows)).not.toMatch(/Backoffice|c{64}/);
  });

  it('stores the hash and never anything that looks like a plaintext key', async () => {
    await apiKeys.deleteMany({});
    expectOk(await repository.save(issued('2222222222222222')));
    const raw = await apiKeys.collection.findOne({});
    expect(raw?.['secretHash']).toBe(SECRET_HASH);
    expect(JSON.stringify(raw)).not.toContain('tsk_');
  });

  it('has a unique index on the lookup prefix', async () => {
    await apiKeys.deleteMany({});
    expectOk(await repository.save(issued('3333333333333333')));
    // Another key with the same prefix is a driver fault (never a silent overwrite) and it is the PREFIX index that says
    // so: any other error (a validation failure, a violation of some other unique index) would not prove the lookup is unambiguous.
    const failure = await repository.save(issued('3333333333333333')).then(() => undefined, (error: unknown) => error);
    expect(failure).toBeDefined();
    expect(isDuplicateKeyOn(failure, 'tenantId', 'prefix')).toBe(true);
    const unique = (await apiKeys.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.map((i) => i.key)).toEqual([{ tenantId: 1, prefix: 1 }]);
  });

  it('keeps the prefix unique per tenant only (ADR-0030)', async () => {
    await apiKeys.deleteMany({});
    expectOk(await repository.save(issued('4444444444444444')));
    expectOk(await inTenant(OTHER_TENANT_ID, () => repository.save(issued('4444444444444444'))));
  });
});
