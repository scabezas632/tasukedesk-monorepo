import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { ExamAttemptSchema } from '../exam-attempt.schema.js';
import type { ExamAttemptDoc } from '../exam-attempt.schema.js';
import { MongoExamAttemptStore } from '../mongo-exam-attempt.store.js';
import { examAttemptStoreContract } from './exam-attempt.store.contract.js';

describe('the Mongo store of the attempts at an exam', () => {
  let db: TestDatabase;
  let docs: Model<ExamAttemptDoc>;
  let attempts: MongoExamAttemptStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<ExamAttemptDoc>('ExamAttempt', ExamAttemptSchema);
    await docs.init();
    attempts = new MongoExamAttemptStore(scoped(docs));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => void (await docs.deleteMany({}));

  examAttemptStoreContract(() => Promise.resolve({ attempts, reset }));

  it('forgets each one twelve months later (ADR-0170 §10)', async () => {
    expect((await docs.collection.indexes()).filter((index) => 'expireAfterSeconds' in index)).toMatchObject([{ key: { answeredAt: 1 }, expireAfterSeconds: 365 * 24 * 60 * 60 }]);
  });

  it('keeps one of those that several tabs send at once', async () => {
    const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
    const ids = new FakeIdGenerator();
    for (let round = 0; round < 10; round += 1) {
      await reset();
      const made = { examId: id('a1'), contactId: id('e1'), productId: id('aa'), attempt: 1, number: 1, answeredAt: new Date('2027-01-03T12:00:00.000Z'), right: 0, total: 1, needed: 1, passed: false, missed: [id('c1')] };
      const kept = await Promise.all(Array.from({ length: 12 }, () => attempts.record({ ...made, id: ids.next() })));
      expect([kept.filter(Boolean).length, await docs.countDocuments()]).toEqual([1, 1]);
    }
  });
});
