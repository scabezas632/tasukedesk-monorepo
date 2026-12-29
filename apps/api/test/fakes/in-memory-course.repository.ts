import type { CourseRepository, PublishedCourse } from '../../src/knowledge/domain/course.repository.js';
import { Course } from '../../src/knowledge/domain/course.js';
import type { CourseSnapshot } from '../../src/knowledge/domain/course.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

/** Same contract as the Mongo repository: a write conditional on the version. */
export class InMemoryCourseRepository implements CourseRepository {
  private readonly rows = new TenantRows<CourseSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Course>> {
    const row = this.rows.get(canonicalUuid(id) ?? '');
    return Promise.resolve(row === undefined ? None : Some(Course.fromSnapshot(row)));
  }

  save(course: Course): Promise<Result<void, ConcurrencyError>> {
    const snapshot = course.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Course', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...course.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  countByProduct(productId: string): Promise<number> {
    return Promise.resolve(this.of(productId).length);
  }

  listByProduct(productId: string): Promise<readonly CourseSnapshot[]> {
    return Promise.resolve(this.of(productId).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || (a.id < b.id ? 1 : -1)));
  }

  listPublished(productIds: readonly string[]): Promise<readonly PublishedCourse[]> {
    const published = productIds.flatMap((productId) => this.of(productId)).filter(({ status }) => status === 'PUBLISHED');
    return Promise.resolve(published.map(({ id, productId, content }) => ({ id, productId, ...content })));
  }

  private of(productId: string): CourseSnapshot[] {
    const product = canonicalUuid(productId);
    return this.rows.values().filter((row) => row.productId === product);
  }
}
