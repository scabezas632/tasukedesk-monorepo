import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Course, CourseContent, CourseSnapshot } from './course.js';

/** A course the customers see now. */
export type PublishedCourse = Pick<CourseSnapshot, 'id' | 'productId'> & CourseContent;

/** The `courses` collection (ADR-0170 §5), in the organization of the context. */
export interface CourseRepository {
  /** Any letter case of the id finds it; a value that is not an id finds nothing. */
  findById(id: string): Promise<Option<Course>>;
  /** Writes the course with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)` and writes nothing. */
  save(course: Course): Promise<Result<void, ConcurrencyError>>;
  /** How many courses the product keeps, archived ones included. */
  countByProduct(productId: string): Promise<number>;
  /** The courses of the product, archived ones included, the last changed first. */
  listByProduct(productId: string): Promise<readonly CourseSnapshot[]>;
  /** The courses of these products that are published now, in no order. */
  listPublished(productIds: readonly string[]): Promise<readonly PublishedCourse[]>;
}
