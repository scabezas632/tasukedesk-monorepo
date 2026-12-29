import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { AskedExam, Exam } from './exam.js';

/** The `exams` collection (ADR-0170 §6), in the organization of the context: at most one per article and per course, under their id. */
export interface ExamRepository {
  /** Any letter case of the id finds it; one that nobody wrote, or a value that is not an id, finds nothing. */
  findById(id: string): Promise<Option<Exam>>;
  /** Writes the exam with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)` and writes nothing. */
  save(exam: Exam): Promise<Result<void, ConcurrencyError>>;
  /** Those that are on now at the end of a course of these products, by the id of the course. */
  askedOfCourses(productIds: readonly string[]): Promise<ReadonlyMap<string, AskedExam>>;
  /** The articles of these products whose exam is on now and gives a certificate (ADR-0170 §7). */
  certifyingArticles(productIds: readonly string[]): Promise<ReadonlySet<string>>;
}
