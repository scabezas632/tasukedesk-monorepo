import { productsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
import { Product } from '../../../domain/product.js';
import { ProductsAutomationDirectory } from '../../automation-directories.js';
import { MongoProductReader, PRODUCT_LIST_PROJECTION, PRODUCT_LIST_SORT, productListFilter } from '../mongo-product.reader.js';
import { MongoProductRepository } from '../mongo-product.repository.js';
import { ProductSchema } from '../product.schema.js';
import type { ProductDoc } from '../product.schema.js';
import { productReaderContract } from './product.reader.contract.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

describe('MongoProductReader', () => {
  let db: TestDatabase;
  let products: Model<ProductDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoProductRepository;
  let reader: MongoProductReader;
  let resetDirectory: () => Promise<void>;

  beforeAll(async () => {
    db = await openTestDatabase();
    products = db.connection.model<ProductDoc>('Product', ProductSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([products.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsEventSchemas)) schemas.register(type, schema);
    const built = await testDirectory(db);
    resetDirectory = built.reset;
    repository = new MongoProductRepository(scoped(products), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)), built.directory);
    reader = new MongoProductReader(scoped(products));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([products.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
  };

  productReaderContract(() => Promise.resolve({ reader, repository, reset }));

  describe('what it asks the store', () => {
    it('asks for the fields of a row and nothing else: the version and the outbox bookkeeping stay out', async () => {
      await reset();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      expectOk(await repository.save(expectOk(Product.create({ name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago' }, ctx))));
      const asked = vi.spyOn(products.collection, 'find');
      await reader.page({ limit: 5 });
      expect(asked.mock.calls[0]?.[1]).toMatchObject({ projection: PRODUCT_LIST_PROJECTION, sort: PRODUCT_LIST_SORT });
      expect(PRODUCT_LIST_PROJECTION).not.toHaveProperty('version');
    });

    it('answers no query at all when a filter is not an id (the BSON conversion would throw), and a query that matches nothing for an empty set', () => {
      expect(productListFilter({ limit: 5 })).toEqual({});
      expect(productListFilter({ limit: 5, productIds: ['ada'] })).toBeUndefined();
      expect(productListFilter({ limit: 5, after: 'x' })).toBeUndefined();
      expect(productListFilter({ limit: 5, productIds: [] })).toEqual({ _id: { $in: [] } });
      expect(productListFilter({ limit: 5, productIds: ['00000000-0000-7000-8000-0000000000aa'], after: '00000000-0000-7000-8000-000000000100' })).toEqual({
        _id: { $in: [toBinary('00000000-0000-7000-8000-0000000000aa')], $lt: toBinary('00000000-0000-7000-8000-000000000100') },
      });
    });
  });

  // The list is a read of the newest products, optionally of the ones an administrator runs: both shapes are answered by the `_id` index, in order, with no sort stage.
  describe('indexes: the queries of the list are answered by an index, in order', () => {
    const seedMany = async (): Promise<string[]> => {
      await reset();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      const ids: string[] = [];
      for (let i = 0; i < 60; i += 1) {
        const product = expectOk(Product.create({ name: `Product ${i}`, prefix: `P${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`, timeZone: 'America/Santiago' }, ctx));
        expectOk(await repository.save(product));
        ids.push(product.id);
      }
      return ids;
    };
    const plan = async (criteria: { productIds?: readonly string[]; after?: string; limit: number }): Promise<{ text: string; examined: number; returned: number }> => {
      const filter = productListFilter(criteria);
      expect(filter).toBeDefined();
      const explained = (await products.collection.find(filter as object, { projection: PRODUCT_LIST_PROJECTION, sort: PRODUCT_LIST_SORT, limit: criteria.limit }).explain('executionStats')) as {
        queryPlanner: { winningPlan: unknown };
        executionStats: { totalDocsExamined: number; nReturned: number };
      };
      return { text: JSON.stringify(explained.queryPlanner.winningPlan), examined: explained.executionStats.totalDocsExamined, returned: explained.executionStats.nReturned };
    };

    it.each<[string, (ids: string[]) => { productIds?: readonly string[]; after?: string; limit: number }]>([
      ['the whole list', () => ({ limit: 26 })],
      ['the second page of the whole list', (ids) => ({ limit: 26, after: ids[40] as string })],
      ['the products of an administrator', (ids) => ({ productIds: [ids[3], ids[17], ids[44]] as string[], limit: 26 })],
    ])('%s: an index scan, no collection scan and no sort stage', async (_, criteria) => {
      const ids = await seedMany();
      const { text } = await plan(criteria(ids));
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
    });

    it('reads only the products it is asked for, not the whole collection', async () => {
      const ids = await seedMany();
      const { examined, returned } = await plan({ productIds: [ids[3], ids[17], ids[44]] as string[], limit: 26 });
      expect([examined, returned]).toEqual([3, 3]);
    });
  });

  // ADR-0085 §9: the post-rollout step reconciles every product of the organization through this reader, a page after another by the last id.
  describe('every product, page after page (ProductsAutomationDirectory)', () => {
    it('pages in id order, newest first, inactive products included, each product once', async () => {
      await reset();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      const ids: string[] = [];
      for (const prefix of ['AAA', 'BBB', 'CCC', 'DDD', 'EEE']) {
        const product = expectOk(Product.create({ name: prefix, prefix, timeZone: 'America/Santiago' }, ctx));
        expectOk(await repository.save(product));
        ids.push(product.id);
      }
      await products.collection.updateOne({ _id: toBinary(ids[2] ?? '') }, { $set: { active: false } });

      const newestFirst = [...ids].reverse();
      expect((await reader.page({ limit: 2, after: newestFirst[1] as string })).map((row) => [row.id, row.active])).toEqual([[newestFirst[2], false], [newestFirst[3], true]]);
      const directory = new ProductsAutomationDirectory({} as never, {} as never, {} as never, {} as never, reader, {} as never, {} as never, {} as never, {} as never, {} as never, 2);
      expect(await directory.productIds()).toEqual(newestFirst);
    });
  });
});
