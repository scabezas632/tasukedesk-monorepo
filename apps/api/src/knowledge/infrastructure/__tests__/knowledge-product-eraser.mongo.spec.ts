import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { InMemoryArticleImageStore } from '../../../../test/fakes/in-memory-article-image.store.js';
import { InMemoryArticleVideoStore } from '../../../../test/fakes/in-memory-article-video.store.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { copiesLeft, ERASED_PRODUCT, ERASURE_TARGET, looseModel, seedForProducts } from '../../../../test/support/product-erasure.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { fromBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { ArticleVideoStore } from '../../application/ports/article-videos.js';
import { KnowledgeProductEraser } from '../knowledge-product-eraser.js';

const COLLECTIONS = ['articles', 'article_versions', 'article_editors', 'article_images', 'article_videos', 'article_captions', 'article_readings', 'article_showings', 'courses', 'learning_paths', 'learning_progress', 'exams', 'exam_attempts', 'certificates'];
/** One document per product, under its id. */
const SETTINGS = 'knowledge_settings';
const PORTALS = 'academy_portals';

describe('what a deleted product takes with it from the academy (ADR-0115 §3)', () => {
  let db: TestDatabase;
  let imageStore: InMemoryArticleImageStore;
  let videoStore: InMemoryArticleVideoStore;
  let logger: FakeAppLogger;
  let eraser: KnowledgeProductEraser;
  let eraserWith: (videos: Option<ArticleVideoStore>) => KnowledgeProductEraser;
  /** The ids of the images and of the videos of the seeded products, by `collection/tenant/product`. */
  let files: Map<string, string>;

  beforeAll(async () => {
    db = await openTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    [imageStore, videoStore, logger] = [new InMemoryArticleImageStore(), new InMemoryArticleVideoStore(), new FakeAppLogger()];
    for (const name of COLLECTIONS) {
      await db.connection.collection(name).deleteMany({});
      await seedForProducts(db.connection, name, (productId) => ({ productId }));
    }
    for (const name of [SETTINGS, PORTALS]) {
      await db.connection.collection(name).deleteMany({});
      await seedForProducts(db.connection, name, (productId) => ({ _id: productId }), { onePerProduct: true });
    }
    files = new Map();
    for (const name of ['article_images', 'article_videos']) {
      for (const doc of await db.connection.collection(name).find({}).toArray()) {
        const [id, productId, tenantId] = [doc['_id'], doc['productId'], doc['tenantId']].map((value) => fromBinary(value as unknown as Binary)) as [string, string, string];
        files.set(`${name}/${tenantId}/${productId}`, id);
        if (name === 'article_images') await imageStore.put(TenantId(tenantId), id, Uint8Array.of(1));
        else videoStore.arrive({ tenantId: TenantId(tenantId), videoId: id, quality: '480p' }, 1);
      }
    }
    const [articles, versions, editors, images, videos, captions, readings, showings, courses, learningPaths, progress, exams, attempts, certificates] = COLLECTIONS.map((name) => scoped(looseModel(db.connection, name)) as never) as [never, never, never, never, never, never, never, never, never, never, never, never, never, never];
    eraserWith = (store) => new KnowledgeProductEraser({ articles, versions, editors, images, videos, captions, readings, showings, courses, learningPaths, progress, exams, attempts, certificates, settings: scoped(looseModel(db.connection, SETTINGS)) as never, portals: scoped(looseModel(db.connection, PORTALS)) as never, imageStore, videoStore: store, logger });
    eraser = eraserWith(Some(videoStore));
  });
  const erased = (collection: 'article_images' | 'article_videos'): string => files.get(`${collection}/${TEST_TENANT_ID}/${ERASED_PRODUCT}`) ?? '';
  /** What is left of the files, by store. */
  const kept = (): string[][] => [imageStore.keys(), videoStore.keys()];

  it('erases its articles, their versions, who was editing and reading them, how often they were shown, its courses and who completed what, its exams and who took them, the certificates it gave, its images, its videos, its settings and its portal; nothing of another product or organization', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => eraser.count(ERASURE_TARGET))).toEqual({ articles: 1, courses: 1, learningPaths: 1, certificates: 1 });
    const after = await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    for (const name of COLLECTIONS) expect(await copiesLeft(db.connection, name)).toEqual(['kept', 'other-tenant']);
    for (const name of [SETTINGS, PORTALS]) expect(await copiesLeft(db.connection, name)).toEqual(['kept']);

    const [image, video] = [`${TEST_TENANT_ID}/${erased('article_images')}`, `${TEST_TENANT_ID}/${erased('article_videos')}/480p`];
    expect(kept()).toEqual([expect.arrayContaining([image]), expect.arrayContaining([video])]); // the transaction may still roll back
    await after?.();
    for (const [index, gone] of [image, video].entries()) {
      expect(kept()[index]).toHaveLength(2);
      expect(kept()[index]).not.toContain(gone);
      expect(kept()[index]?.some((key) => key.startsWith(OTHER_TENANT_ID))).toBe(true);
    }
    expect(logger.lines()).toEqual([]);
  });

  it('has nothing left to do without images nor videos', async () => {
    for (const name of ['article_images', 'article_videos']) await db.connection.collection(name).deleteMany({});
    expect(await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET))).toBeUndefined();
  });

  it('never fails for bytes the store cannot delete: it says which ones, by id', async () => {
    const after = await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    imageStore.failDeletes = true;
    videoStore.failDeletes = true;
    await after?.();
    expect(logger.warnings).toEqual([
      { event: 'article_image_delete_failed', fields: { productId: ERASED_PRODUCT, imageId: erased('article_images') } },
      { event: 'article_video_delete_failed', fields: { productId: ERASED_PRODUCT, videoId: erased('article_videos') } },
    ]);
  });

  it('says which videos are left in a store that is no longer configured', async () => {
    const after = await inTenant(TEST_TENANT_ID, () => eraserWith(None).erase(ERASURE_TARGET));
    await after?.();
    expect(await copiesLeft(db.connection, 'article_videos')).toEqual(['kept', 'other-tenant']);
    expect(logger.warnings).toEqual([{ event: 'article_video_delete_failed', fields: { productId: ERASED_PRODUCT, videoId: erased('article_videos') } }]);
  });
});
