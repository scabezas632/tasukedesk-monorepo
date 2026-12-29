import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { LearningProgressSchema } from '../learning-progress.schema.js';
import type { LearningProgressDoc } from '../learning-progress.schema.js';
import { MongoLearningProgressStore } from '../mongo-learning-progress.store.js';
import { learningProgressStoreContract } from './learning-progress.store.contract.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, ANA, ENTER, KEYS, COURSE] = [id('aa'), id('e1'), id('a1'), id('a2'), id('b1')];

describe('the Mongo store of what each person completed', () => {
  let db: TestDatabase;
  let docs: Model<LearningProgressDoc>;
  let progress: MongoLearningProgressStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<LearningProgressDoc>('LearningProgress', LearningProgressSchema);
    await docs.init();
    progress = new MongoLearningProgressStore(scoped(docs));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => void (await docs.deleteMany({}));

  learningProgressStoreContract(() => Promise.resolve({ progress, reset }));

  it('is never forgotten by itself (ADR-0170 §10)', async () => {
    expect((await docs.collection.indexes()).filter((index) => 'expireAfterSeconds' in index)).toEqual([]);
  });

  it('reads and goes on with what a person did in 0.45.0, which kept no courses (ADR-0177 §5)', async () => {
    await reset();
    const [at, later] = [new Date('2026-12-28T12:00:00.000Z'), new Date('2027-01-03T12:00:00.000Z')];
    const of045 = { _id: toBinary(id('d1')), tenantId: toBinary(TEST_TENANT_ID), contactId: toBinary(ANA), productId: toBinary(PRODUCT), articles: [{ articleId: toBinary(ENTER), number: 1, completedAt: at }], paths: [], exams: [] };
    await docs.collection.insertOne(of045 as never);

    const did = { articles: new Map([[ENTER, { number: 1, completedAt: at }]]), courses: new Map(), learningPaths: new Map(), exams: new Map() };
    expect(await progress.of(ANA, [PRODUCT])).toEqual(did);
    expect((await progress.ofPeople([ANA], [PRODUCT])).get(ANA)).toEqual(did);
    expect(await progress.finishersByCourse(PRODUCT)).toEqual(new Map());

    await progress.finish({ productId: PRODUCT, courseId: COURSE, articleIds: [ENTER], at: later });
    expect((await progress.of(ANA, [PRODUCT])).courses).toEqual(new Map([[COURSE, later]]));
  });

  it('leaves what 0.45.0 needs to read it, while both run and if the installation goes back', async () => {
    await reset();
    await progress.complete({ id: id('d2'), contactId: ANA, productId: PRODUCT, articleId: ENTER, number: 1, at: new Date('2027-01-03T12:00:00.000Z') });
    expect(await docs.collection.findOne()).toMatchObject({ paths: [], courses: [], learningPaths: [] });
  });

  it('reads what some people did in some products without reading what anybody else did', async () => {
    await reset();
    const [ids, at] = [new FakeIdGenerator(), new Date('2027-01-03T12:00:00.000Z')];
    const everybody = Array.from({ length: 40 }, (_, person) => id(String(10 + person)));
    for (const contactId of everybody) for (const productId of [PRODUCT, COURSE]) await progress.complete({ id: ids.next(), contactId, productId, articleId: ENTER, number: 1, at });
    expect(await documentsRead(db, 'learning_progress', () => progress.ofPeople(everybody.slice(0, 3), [PRODUCT]))).toBe(3);
  });

  /** The same person in several tabs, or a request that is sent again: each of these is tried many times, so that they meet. */
  describe('at once', () => {
    beforeEach(reset);
    const ids = new FakeIdGenerator();
    const at = new Date('2027-01-03T12:00:00.000Z');
    const complete = (articleId: string, number = 1): Promise<void> => progress.complete({ id: ids.next(), contactId: ANA, productId: PRODUCT, articleId, number, at });

    it('leaves one document and each article once', async () => {
      for (let round = 0; round < 10; round += 1) {
        await reset();
        await Promise.all(Array.from({ length: 12 }, (_, tab) => complete(tab % 2 === 0 ? ENTER : KEYS)));
        const kept = await docs.find().lean();
        expect([kept.length, kept[0]?.articles.length]).toEqual([1, 2]);
      }
    });

    it('keeps the newest publication, whichever is written last', async () => {
      for (let round = 0; round < 10; round += 1) {
        await reset();
        await Promise.all([3, 1, 5, 2, 4].map((number) => complete(ENTER, number)));
        expect((await progress.of(ANA, [PRODUCT])).articles.get(ENTER)?.number).toBe(5);
      }
    });

    it('passes an exam once', async () => {
      for (let round = 0; round < 10; round += 1) {
        await reset();
        await Promise.all(Array.from({ length: 12 }, () => progress.pass({ id: ids.next(), contactId: ANA, productId: PRODUCT, examId: COURSE, number: 1, at })));
        const kept = await docs.find().lean();
        expect([kept.length, kept[0]?.exams.length]).toEqual([1, 1]);
      }
    });

    it('finishes the course once, although its last two articles are completed in two tabs', async () => {
      for (let round = 0; round < 10; round += 1) {
        await reset();
        await Promise.all(
          [ENTER, KEYS].map(async (articleId) => {
            await complete(articleId);
            await progress.finish({ productId: PRODUCT, courseId: COURSE, articleIds: [ENTER, KEYS], at, contactId: ANA });
          }),
        );
        expect((await docs.find().lean())[0]?.courses?.length).toBe(1);
      }
    });
  });
});
