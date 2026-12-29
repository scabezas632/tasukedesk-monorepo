import type { ExamRepository } from '../../src/knowledge/domain/exam.repository.js';
import { Exam } from '../../src/knowledge/domain/exam.js';
import type { AskedExam, ExamSnapshot } from '../../src/knowledge/domain/exam.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

/** Same contract as the Mongo repository: a write conditional on the version. */
export class InMemoryExamRepository implements ExamRepository {
  private readonly rows = new TenantRows<ExamSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Exam>> {
    const row = this.rows.get(canonicalUuid(id) ?? '');
    return Promise.resolve(row === undefined ? None : Some(Exam.fromSnapshot(row)));
  }

  save(exam: Exam): Promise<Result<void, ConcurrencyError>> {
    const snapshot = exam.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Exam', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...exam.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  askedOfCourses(productIds: readonly string[]): Promise<ReadonlyMap<string, AskedExam>> {
    const asked = this.rows.values().filter(({ kind, enabled, productId }) => kind === 'COURSE' && enabled && productIds.includes(productId));
    return Promise.resolve(new Map(asked.map(({ id, questions, passMark }) => [id, { id, questionCount: questions.length, passMark }])));
  }

  certifyingArticles(productIds: readonly string[]): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set(this.rows.values().filter(({ kind, enabled, certificate, productId }) => kind === 'ARTICLE' && enabled && certificate && productIds.includes(productId)).map(({ id }) => id)));
  }
}
