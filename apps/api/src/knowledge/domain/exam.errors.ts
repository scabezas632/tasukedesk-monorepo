import { DomainError } from '../../shared/kernel/domain-error.js';

export type ExamField = 'passMark' | 'attemptsPerDay' | 'questions';
/** `OPTIONS`: it has fewer than two, or one without words. `ANSWER`: nobody said which is right, or two are where one is asked for. `REVIEW`: it does not say where it is reviewed. */
export type ExamFieldReason = 'REQUIRED' | 'TOO_LONG' | 'TOO_MANY' | 'INVALID' | 'OPTIONS' | 'ANSWER' | 'REVIEW';

/** ADR-0170 §6: an exam breaks a rule. Names the field, a fixed reason and which question it is, counted from 1; never what was written. */
export class InvalidExamError extends DomainError {
  readonly code = 'INVALID_EXAM';
  constructor(
    readonly field: ExamField,
    readonly reason: ExamFieldReason,
    readonly question?: number,
  ) {
    super(`Invalid exam: ${field} (${reason})`, { problemField: { field, reason }, ...(question !== undefined && { problemMembers: { question } }) });
  }
}

/** No such exam, one that is off, or one of what the caller may not see (a 404 either way). */
export class ExamNotFoundError extends DomainError {
  readonly code = 'EXAM_NOT_FOUND';
  constructor() {
    super('No such exam');
  }
}

/** It asks something else than what the customer answered. Nothing was corrected and no attempt was spent. */
export class ExamChangedError extends DomainError {
  readonly code = 'EXAM_CHANGED';
  constructor() {
    super('The exam changed since it was read');
  }
}

/** The attempt was already corrected, or the exam already passed: what they sent now counts for nothing. */
export class ExamAlreadyAnsweredError extends DomainError {
  readonly code = 'EXAM_ALREADY_ANSWERED';
  constructor() {
    super('The attempt was already answered');
  }
}

export class ExamAttemptsExhaustedError extends DomainError {
  readonly code = 'EXAM_ATTEMPTS_EXHAUSTED';
  constructor() {
    super('No attempts are left for now');
  }
}

/** ADR-0170 §5: an article with an exam is completed by passing it. */
export class ExamRequiredError extends DomainError {
  readonly code = 'EXAM_REQUIRED';
  constructor() {
    super('The article is completed by passing its exam');
  }
}
