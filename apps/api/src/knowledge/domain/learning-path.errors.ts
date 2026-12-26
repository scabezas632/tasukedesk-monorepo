import { DomainError } from '../../shared/kernel/domain-error.js';

export type LearningPathField = 'productId' | 'title' | 'description' | 'articleIds' | 'language' | 'translations';
/** `NONE_PUBLISHED`: the customers read none of its articles now, so there would be nothing in it. */
export type LearningPathFieldReason = 'REQUIRED' | 'TOO_LONG' | 'INVALID' | 'NONE_PUBLISHED';

/** ADR-0170 §5: a path breaks a rule. Names the field and a fixed reason, never what was written. */
export class InvalidLearningPathError extends DomainError {
  readonly code = 'INVALID_LEARNING_PATH';
  constructor(
    readonly field: LearningPathField,
    readonly reason: LearningPathFieldReason,
  ) {
    super(`Invalid learning path: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** No such path, or one the caller may not see (a 404 either way). */
export class LearningPathNotFoundError extends DomainError {
  readonly code = 'LEARNING_PATH_NOT_FOUND';
  constructor() {
    super('No such learning path');
  }
}

/** An archived path is neither changed nor published: it is restored first. */
export class LearningPathArchivedError extends DomainError {
  readonly code = 'LEARNING_PATH_ARCHIVED';
  constructor() {
    super('The learning path is archived');
  }
}

export class LearningPathNotArchivedError extends DomainError {
  readonly code = 'LEARNING_PATH_NOT_ARCHIVED';
  constructor() {
    super('The learning path is not archived');
  }
}

/** The product already keeps the most paths it may (`MAX_PATHS`). */
export class LearningPathLimitReachedError extends DomainError {
  readonly code = 'LEARNING_PATH_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`The product already keeps ${limit} learning paths`);
  }
}
