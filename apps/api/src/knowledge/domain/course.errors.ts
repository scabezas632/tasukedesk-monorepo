import { DomainError } from '../../shared/kernel/domain-error.js';

export type CourseField = 'productId' | 'title' | 'description' | 'audience' | 'articleIds' | 'language' | 'translations' | 'sections' | 'image';
/**
 * `NONE_PUBLISHED`: the customers read none of its articles now, so there would be nothing in it. Of `sections` (ADR-0177 §2): `TOO_MANY` of them; an article `UNPLACED` (in none), `REPEATED`
 * (in two), `NOT_LISTED` (not one of the course) or `MISORDERED` (not in the order of the course); `NEEDED` when the articles change and they are not said. `IMAGE_NOT_FOUND`: the uploaded
 * image it names is not one of the product (ADR-0182 §2).
 */
export type CourseFieldReason = 'REQUIRED' | 'TOO_LONG' | 'INVALID' | 'NONE_PUBLISHED' | 'TOO_MANY' | 'UNPLACED' | 'REPEATED' | 'NOT_LISTED' | 'MISORDERED' | 'NEEDED' | 'IMAGE_NOT_FOUND';

/** ADR-0170 §5: a course breaks a rule. Names the field and a fixed reason, never what was written. */
export class InvalidCourseError extends DomainError {
  readonly code = 'INVALID_COURSE';
  constructor(
    readonly field: CourseField,
    readonly reason: CourseFieldReason,
  ) {
    super(`Invalid course: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** No such course, or one the caller may not see (a 404 either way). */
export class CourseNotFoundError extends DomainError {
  readonly code = 'COURSE_NOT_FOUND';
  constructor() {
    super('No such course');
  }
}

/** An archived course is neither changed nor published: it is restored first. */
export class CourseArchivedError extends DomainError {
  readonly code = 'COURSE_ARCHIVED';
  constructor() {
    super('The course is archived');
  }
}

export class CourseNotArchivedError extends DomainError {
  readonly code = 'COURSE_NOT_ARCHIVED';
  constructor() {
    super('The course is not archived');
  }
}

/** The product already keeps the most courses it may (`MAX_COURSES`). */
export class CourseLimitReachedError extends DomainError {
  readonly code = 'COURSE_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`The product already keeps ${limit} courses`);
  }
}
