import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { InMemoryArticleImageStore } from '../../../../test/fakes/in-memory-article-image.store.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { copiesLeft, ERASED_PRODUCT, ERASURE_TARGET, looseModel, seedForProducts } from '../../../../test/support/product-erasure.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { fromBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import { KnowledgeProductEraser } from '../knowledge-product-eraser.js';

const COLLECTIONS = ['articles', 'article_versions', 'article_editors', 'article_images', 'article_readings', 'article_showings', 'learning_paths', 'learning_progress'];
/** One document per product, under its id. */
const SETTINGS = 'knowledge_settings';

describe('what a deleted product takes with it from the academy (ADR-0115 §3)', () => {
  let db: TestDatabase;
  let store: InMemoryArticleImageStore;
  let logger: FakeAppLogger;
  let eraser: KnowledgeProductEraser;
  /** The ids of the images of the seeded products, by `tenant/product`. */
  let images: Map<string, string>;

  beforeAll(async () => {
    db = await openTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    [store, logger] = [new InMemoryArticleImageStore(), new FakeAppLogger()];
    for (const name of COLLECTIONS) {
      await db.connection.collection(name).deleteMany({});
      await seedForProducts(db.connection, name, (productId) => ({ productId }));
    }
    await db.connection.collection(SETTINGS).deleteMany({});
    await seedForProducts(db.connection, SETTINGS, (productId) => ({ _id: productId }), { onePerProduct: true });
    images = new Map();
    for (const doc of await db.connection.collection('article_images').find({}).toArray()) {
      const [id, productId, tenantId] = [doc['_id'], doc['productId'], doc['tenantId']].map((value) => fromBinary(value as unknown as Binary)) as [string, string, string];
      images.set(`${tenantId}/${productId}`, id);
      await store.put(TenantId(tenantId), id, Uint8Array.of(1));
    }
    const [articles, versions, editors, rows, readings, showings, paths, progress] = COLLECTIONS.map((name) => scoped(looseModel(db.connection, name)) as never) as [never, never, never, never, never, never, never, never];
    eraser = new KnowledgeProductEraser({ articles, versions, editors, images: rows, readings, showings, paths, progress, settings: scoped(looseModel(db.connection, SETTINGS)) as never, store, logger });
  });
  const erased = (): string => images.get(`${TEST_TENANT_ID}/${ERASED_PRODUCT}`) ?? '';

  it('erases its articles, their versions, who was editing and reading them, how often they were shown, its paths and who completed what, its images and its settings; nothing of another product or organization', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => eraser.count(ERASURE_TARGET))).toEqual({ articles: 1, learningPaths: 1 });
    const after = await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    for (const name of COLLECTIONS) expect(await copiesLeft(db.connection, name)).toEqual(['kept', 'other-tenant']);
    expect(await copiesLeft(db.connection, SETTINGS)).toEqual(['kept']);

    expect(store.keys()).toContain(`${TEST_TENANT_ID}/${erased()}`); // the transaction may still roll back
    await after?.();
    expect(store.keys()).toHaveLength(2);
    expect(store.keys()).not.toContain(`${TEST_TENANT_ID}/${erased()}`);
    expect(store.keys().some((key) => key.startsWith(OTHER_TENANT_ID))).toBe(true);
    expect(logger.lines()).toEqual([]);
  });

  it('has nothing left to do without images', async () => {
    await db.connection.collection('article_images').deleteMany({});
    expect(await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET))).toBeUndefined();
  });

  it('never fails for bytes the store cannot delete: it says which ones, by id', async () => {
    const after = await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    store.failDeletes = true;
    await after?.();
    expect(logger.warnings).toEqual([{ event: 'article_image_delete_failed', fields: { productId: ERASED_PRODUCT, imageId: erased() } }]);
  });
});
