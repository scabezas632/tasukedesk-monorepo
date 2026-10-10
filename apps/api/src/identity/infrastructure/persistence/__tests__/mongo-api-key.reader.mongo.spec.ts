import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { identityEventSchemas } from '@tasuke/contracts';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ApiKey } from '../../../domain/api-key.js';
import { ApiKeySchema } from '../api-key.schema.js';
import type { ApiKeyDoc } from '../api-key.schema.js';
import { API_KEY_LIST_PROJECTION, API_KEY_LIST_SORT, apiKeyListFilter, MongoApiKeyReader } from '../mongo-api-key.reader.js';
import { MongoApiKeyRepository } from '../mongo-api-key.repository.js';
import { ADMIN, apiKeyReaderContract, PRODUCT_A, PRODUCT_B, SECRET_HASH } from './api-key.reader.contract.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

describe('MongoApiKeyReader', () => {
  let db: TestDatabase;
  let keys: Model<ApiKeyDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoApiKeyRepository;
  let resetDirectory: () => Promise<void>;
  let reader: MongoApiKeyReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    keys = db.connection.model<ApiKeyDoc>('ApiKey', ApiKeySchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([keys.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema);
    const built = await testDirectory(db);
    resetDirectory = built.reset;
    repository = new MongoApiKeyRepository(scoped(keys), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)), built.directory);
    reader = new MongoApiKeyReader(scoped(keys));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([keys.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
  };

  apiKeyReaderContract(() => Promise.resolve({ reader, repository, reset }));

  describe('what it asks the store', () => {
    it('does not read the hash of the secret: the projection leaves it out (golden rule 10)', async () => {
      await reset();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      expectOk(await repository.save(expectOk(ApiKey.issue({ productId: PRODUCT_A, label: 'Backoffice', scopes: ['tickets:read'], prefix: 'a'.repeat(16), secretHash: SECRET_HASH, createdBy: ADMIN }, ctx))));
      const asked = vi.spyOn(keys.collection, 'find');
      await reader.page({ limit: 5 });
      expect(asked.mock.calls[0]?.[1]).toMatchObject({ projection: API_KEY_LIST_PROJECTION, sort: API_KEY_LIST_SORT });
      expect(Object.keys(API_KEY_LIST_PROJECTION)).not.toContain('secretHash');
      expect(JSON.stringify(await keys.collection.find({}, { projection: API_KEY_LIST_PROJECTION }).toArray())).not.toContain(SECRET_HASH);
    });

    it('answers no query at all when a filter is not an id (the BSON conversion would throw)', () => {
      expect(apiKeyListFilter({ limit: 5 })).toEqual({});
      expect(apiKeyListFilter({ limit: 5, productId: 'iBuilder' })).toBeUndefined();
      expect(apiKeyListFilter({ limit: 5, after: 'x' })).toBeUndefined();
      expect(apiKeyListFilter({ limit: 5, productId: PRODUCT_A, after: '00000000-0000-7000-8000-000000000100' })).toEqual({
        productId: toBinary(PRODUCT_A),
        _id: { $lt: toBinary('00000000-0000-7000-8000-000000000100') },
      });
    });
  });

  // The keys of a product start from their product and end in the order of the page; the whole list reads `_id` backwards. On data: on an empty collection the pick says nothing.
  describe('indexes: the queries of the list are answered by an index, in order', () => {
    const seedMany = async (): Promise<void> => {
      await reset();
      const ids = new FakeIdGenerator();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      for (let i = 0; i < 60; i += 1) {
        const key = expectOk(ApiKey.issue({ productId: i % 12 === 0 ? PRODUCT_A : PRODUCT_B, label: `Key ${i}`, scopes: ['tickets:read'], prefix: i.toString(16).padStart(16, '0'), secretHash: SECRET_HASH, createdBy: ADMIN }, ctx));
        expectOk(await repository.save(key));
      }
    };
    const plan = async (criteria: { productId?: string; after?: string; limit: number }): Promise<{ text: string; examined: number; returned: number }> => {
      const filter = apiKeyListFilter(criteria);
      expect(filter).toBeDefined();
      // What the chokepoint sends: the filter of the page within the tenant.
      const explained = (await keys.collection.find({ ...filter, tenantId: toBinary(TEST_TENANT_ID) }, { projection: API_KEY_LIST_PROJECTION, sort: API_KEY_LIST_SORT, limit: criteria.limit }).explain('executionStats')) as {
        queryPlanner: { winningPlan: unknown };
        executionStats: { totalDocsExamined: number; nReturned: number };
      };
      return { text: JSON.stringify(explained.queryPlanner.winningPlan), examined: explained.executionStats.totalDocsExamined, returned: explained.executionStats.nReturned };
    };

    it.each<[string, { productId?: string; after?: string; limit: number }]>([
      ['the whole list', { limit: 26 }],
      ['the second page of the whole list', { limit: 26, after: '00000000-0000-7000-8000-000000000040' }],
      ['one product', { productId: PRODUCT_A, limit: 26 }],
      ['the second page of one product', { productId: PRODUCT_A, limit: 26, after: '00000000-0000-7000-8000-000000000040' }],
    ])('%s: an index scan, no collection scan and no sort stage', async (_, criteria) => {
      await seedMany();
      const { text } = await plan(criteria);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
    });

    it('reads only the keys of the product for a product page: the index starts from the product', async () => {
      await seedMany();
      const { text, examined, returned } = await plan({ productId: PRODUCT_A, limit: 26 });
      expect(text).toContain('tenantId_1_productId_1__id_-1');
      expect([examined, returned]).toEqual([5, 5]); // 5 of the 60 keys are of product A
    });

    it('has the index that serves a product page, ending in the order of the list, and no index by product alone (the compound one serves it)', async () => {
      const keysOfIndexes = (await keys.collection.indexes()).map((i) => JSON.stringify(i.key));
      expect(keysOfIndexes).toContain(JSON.stringify({ tenantId: 1, _id: -1 }));
      expect(keysOfIndexes).toContain(JSON.stringify({ tenantId: 1, productId: 1, _id: -1 }));
      expect(keysOfIndexes).not.toContain(JSON.stringify({ tenantId: 1, productId: 1 }));
    });
  });
});
