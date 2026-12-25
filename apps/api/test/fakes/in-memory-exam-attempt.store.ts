import type { ExamAttemptStore } from '../../src/knowledge/application/ports/exam-attempt.store.js';
import type { ExamAttempt } from '../../src/knowledge/domain/exam-attempt.js';
import { MAX_ATTEMPTS_PER_DAY } from '../../src/knowledge/domain/exam.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

const keyOf = ({ examId, contactId, attempt }: ExamAttempt): string => `${examId}/${contactId}/${attempt}`;
const people = (attempts: readonly ExamAttempt[]): number => new Set(attempts.map(({ contactId }) => contactId)).size;

/** Same contract as the Mongo store. */
export class InMemoryExamAttemptStore implements ExamAttemptStore {
  private readonly rows = new TenantRows<ExamAttempt>();

  record({ examId, contactId, productId, attempt, number, answeredAt, right, total, needed, passed, missed }: Parameters<ExamAttemptStore['record']>[0]): Promise<boolean> {
    const made: ExamAttempt = { examId, contactId, productId, attempt, number, answeredAt, right, total, needed, passed, missed: [...missed] };
    if (this.rows.get(keyOf(made)) !== undefined) return Promise.resolve(false);
    this.rows.set(keyOf(made), made);
    return Promise.resolve(true);
  }

  lastOf(examId: string, contactId: string): Promise<readonly ExamAttempt[]> {
    const made = this.rows.values().filter((row) => row.examId === examId && row.contactId === contactId);
    return Promise.resolve(made.sort((a, b) => b.attempt - a.attempt).slice(0, MAX_ATTEMPTS_PER_DAY));
  }

  resultsOf(examId: string, questions: Parameters<ExamAttemptStore['resultsOf']>[1]): ReturnType<ExamAttemptStore['resultsOf']> {
    const made = this.rows.values().filter((row) => row.examId === examId);
    const told = questions.map(({ id, since }) => {
      const asked = made.filter(({ number }) => number >= since);
      return [id, { asked: people(asked), missed: people(asked.filter(({ missed }) => missed.includes(id))) }] as const;
    });
    return Promise.resolve({ answered: people(made), passed: people(made.filter(({ passed }) => passed)), questions: new Map(told) });
  }

  countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const counts = productIds.map((productId) => [productId, this.of(contactId, productId).length] as const);
    return Promise.resolve(new Map(counts.filter(([, count]) => count > 0)));
  }

  erase(contactId: string, productId: string): Promise<number> {
    const made = this.of(contactId, productId);
    for (const row of made) this.rows.delete(keyOf(row));
    return Promise.resolve(made.length);
  }

  private of(contactId: string, productId: string): ExamAttempt[] {
    const [contact, product] = [canonicalUuid(contactId), canonicalUuid(productId)];
    return this.rows.values().filter((row) => row.contactId === contact && row.productId === product);
  }
}
