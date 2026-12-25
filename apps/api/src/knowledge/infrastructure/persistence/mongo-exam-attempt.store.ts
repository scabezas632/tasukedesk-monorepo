import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ExamAttemptStore } from '../../application/ports/exam-attempt.store.js';
import type { ExamAttempt } from '../../domain/exam-attempt.js';
import { MAX_ATTEMPTS_PER_DAY } from '../../domain/exam.js';
import type { ExamAttemptDoc } from './exam-attempt.schema.js';

/** `exam_attempts` (ADR-0170 §6, §10) behind the tenant chokepoint; its TTL index forgets each row after its term. */
export class MongoExamAttemptStore implements ExamAttemptStore {
  constructor(private readonly attempts: TenantScopedCollection<ExamAttemptDoc>) {}

  async record({ id, productId, examId, contactId, missed, ...how }: Parameters<ExamAttemptStore['record']>[0]): Promise<boolean> {
    try {
      const { attempt, number, answeredAt, right, total, needed, passed } = how;
      await this.attempts.create([{ _id: toBinary(id), productId: toBinary(productId), examId: toBinary(examId), contactId: toBinary(contactId), attempt, number, answeredAt, right, total, needed, passed, missed: missed.map(toBinary) }]);
      return true;
    } catch (error) {
      if (isDuplicateKeyOn(error, 'tenantId', 'examId', 'contactId', 'attempt')) return false;
      throw error;
    }
  }

  async lastOf(examId: string, contactId: string): Promise<readonly ExamAttempt[]> {
    const docs = await this.attempts.find({ examId: toBinary(examId), contactId: toBinary(contactId) }, { sort: { attempt: -1 }, limit: MAX_ATTEMPTS_PER_DAY });
    return docs.map(({ productId, attempt, number, answeredAt, right, total, needed, passed, missed }) => ({ examId, contactId, productId: fromBinary(productId), attempt, number, answeredAt, right, total, needed, passed, missed: missed.map(fromBinary) }));
  }

  async resultsOf(examId: string, questions: Parameters<ExamAttemptStore['resultsOf']>[1]): ReturnType<ExamAttemptStore['resultsOf']> {
    const exam = { examId: toBinary(examId) };
    const asItIsNow = questions.map(({ id, since }) => ({ missed: toBinary(id), number: { $gte: since } }));
    const [byLast, misses] = await Promise.all([
      // The people, by the last exam each of them took: whoever took one from `since` on was asked the question as it is now.
      this.attempts.driver.aggregate<{ _id: number; people: number; passed: number }>(exam, [
        { $group: { _id: '$contactId', last: { $max: '$number' }, passed: { $max: '$passed' } } },
        { $group: { _id: '$last', people: { $sum: 1 }, passed: { $sum: { $cond: ['$passed', 1, 0] } } } },
      ]),
      asItIsNow.length === 0
        ? []
        : this.attempts.driver.aggregate<{ _id: Binary; people: number }>(exam, [
            { $unwind: '$missed' },
            { $match: { $or: asItIsNow } },
            { $group: { _id: { question: '$missed', contactId: '$contactId' } } },
            { $group: { _id: '$_id.question', people: { $sum: 1 } } },
          ]),
    ]);
    const missedBy = new Map(misses.map(({ _id, people }) => [fromBinary(_id), people]));
    const peopleFrom = (since: number): number => byLast.filter(({ _id }) => _id >= since).reduce((sum, { people }) => sum + people, 0);
    return {
      answered: peopleFrom(1),
      passed: byLast.reduce((sum, { passed }) => sum + passed, 0),
      questions: new Map(questions.map(({ id, since }) => [id, { asked: peopleFrom(since), missed: missedBy.get(id) ?? 0 }])),
    };
  }

  async countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const contact = canonicalUuid(contactId);
    if (contact === undefined) return new Map();
    const counts = await Promise.all(productIds.map(async (productId) => [productId, await this.attempts.countDocuments({ productId: toBinary(productId), contactId: toBinary(contact) })] as const));
    return new Map(counts.filter(([, count]) => count > 0));
  }

  async erase(contactId: string, productId: string): Promise<number> {
    const [contact, product] = [canonicalUuid(contactId), canonicalUuid(productId)];
    if (contact === undefined || product === undefined) return 0;
    return (await this.attempts.deleteMany({ productId: toBinary(product), contactId: toBinary(contact) })).deletedCount;
  }
}
