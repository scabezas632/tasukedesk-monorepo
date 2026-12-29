import mongoose from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { Ok } from '../../../../shared/kernel/result.js';
import { ArticleCaptionsSchema } from '../article-captions.schema.js';
import type { ArticleCaptionsDoc } from '../article-captions.schema.js';
import { ArticleImageSchema } from '../article-image.schema.js';
import type { ArticleImageDoc } from '../article-image.schema.js';
import { ArticleVideoSchema } from '../article-video.schema.js';
import type { ArticleVideoDoc } from '../article-video.schema.js';
import { MongoArticleCaptionsRepository } from '../mongo-article-captions.repository.js';
import { MongoArticleImageRepository } from '../mongo-article-image.repository.js';
import { MongoArticleVideoRepository } from '../mongo-article-video.repository.js';
import { MongoCaptionGenerationRepository } from '../mongo-caption-generation.repository.js';
import { articleCaptions, articleCaptionsRepositoryContract, articleFileRepositoryContract, articleImage, articleVideo, articleVideoRepositoryContract } from './article-file.repository.contract.js';
import { captionGenerationRepositoryContract } from './caption-generation.repository.contract.js';

const NOW = new Date('2026-12-24T12:00:00.000Z');

/** Runs `work` as another request would: out of the transaction Mongoose hands to every operation of a unit of work. */
const outside = <T>(work: () => Promise<T>): Promise<T> => {
  const { transactionAsyncLocalStorage: storage } = mongoose as unknown as { transactionAsyncLocalStorage: { exit<R>(run: () => R): R } };
  return storage.exit(work);
};

describe('the Mongo rows of the images of the articles', () => {
  let db: TestDatabase;
  let docs: Model<ArticleImageDoc>;
  let images: MongoArticleImageRepository;
  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<ArticleImageDoc>('ArticleImage', ArticleImageSchema);
    await docs.init();
    images = new MongoArticleImageRepository(scoped(docs));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await docs.deleteMany({});
  });

  articleFileRepositoryContract(() => Promise.resolve(images), articleImage);

  it('walks the images of the organization by id, without those being deleted', async () => {
    const all = Array.from({ length: 3 }, () => articleImage());
    for (const image of [...all, articleImage({ removedAt: NOW })]) await images.add(image);
    await inTenant(OTHER_TENANT_ID, () => images.add(articleImage()));
    const ids = all.map((image) => image.id).sort();
    const first = await images.after(undefined, 2);
    expect(first.map((image) => image.id)).toEqual(ids.slice(0, 2));
    expect((await images.after(ids[1], 2)).map((image) => image.id)).toEqual(ids.slice(2));
  });

  describe('a save and the sweep over the same image', () => {
    const uow = () => new MongoTransactionRunner(db.connection);

    it('lets the save win: the sweep no longer finds it unused', async () => {
      const image = articleImage();
      await images.add(image);
      expectOk(await uow().run(async () => Ok(await images.use(image.productId, [image.id], NOW))));
      expect(await images.markRemoved(image, NOW)).toBe(false);
    });

    it('lets the sweep win while the save is open: the save is decided again and is told that the image is gone', async () => {
      const image = articleImage();
      await images.add(image);
      let attempts = 0;
      const missing = expectOk(
        await uow().run(async () => {
          attempts += 1;
          await images.find(image.productId, image.id); // the snapshot of the save starts here
          if (attempts === 1) expect(await outside(() => images.markRemoved(image, NOW))).toBe(true);
          return Ok(await images.use(image.productId, [image.id], NOW));
        }),
      );
      expect([attempts, missing]).toEqual([2, [image.id]]);
    });
  });
});

describe('the Mongo rows of the videos of the articles', () => {
  let db: TestDatabase;
  let docs: Model<ArticleVideoDoc>;
  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<ArticleVideoDoc>('ArticleVideo', ArticleVideoSchema);
    await docs.init();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await docs.deleteMany({});
  });
  const make = () => Promise.resolve(new MongoArticleVideoRepository(scoped(docs)));

  articleFileRepositoryContract(make, articleVideo);
  articleVideoRepositoryContract(make);

  describe('the subtitles being written for them', () => {
    captionGenerationRepositoryContract(async () => ({ videos: await make(), generations: new MongoCaptionGenerationRepository(scoped(docs)) }));
  });

  it('reads one of before there were any with the sound of another language: it has its own picture', async () => {
    const [videos, video] = [await make(), articleVideo()];
    await videos.add(video);
    await docs.updateOne({}, { $unset: { pictureOf: 1 } });
    expect((await videos.find(video.productId, video.id)).unwrap()).toEqual(video);
  });
});

describe('the Mongo rows of the subtitles of the videos', () => {
  let db: TestDatabase;
  let docs: Model<ArticleCaptionsDoc>;
  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<ArticleCaptionsDoc>('ArticleCaptions', ArticleCaptionsSchema);
    await docs.init();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await docs.deleteMany({});
  });
  const make = () => Promise.resolve(new MongoArticleCaptionsRepository(scoped(docs)));

  articleFileRepositoryContract(make, articleCaptions);
  articleCaptionsRepositoryContract(make);
});
