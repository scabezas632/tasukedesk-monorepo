import type { ExamAttempt } from '../../domain/exam-attempt.js';

/** How an exam went in the attempts that are kept: people, each counted once whatever their attempts. */
export interface ExamResults {
  /** How many took it. */
  readonly answered: number;
  /** How many of them passed it. */
  readonly passed: number;
  /** Of each question, how many were asked it as it is now, and how many of them missed it at least once. */
  readonly questions: ReadonlyMap<string, { readonly asked: number; readonly missed: number }>;
}

/**
 * How each attempt at an exam went (ADR-0170 §6, §10), in the organization of the context: personal data that is forgotten after twelve months, so an attempt is no event. Never what somebody
 * answered.
 */
export interface ExamAttemptStore {
  /** Keeps it, and says whether it did: one attempt is kept once, whichever tab sent it. Joins the unit of work it is called in. */
  record(attempt: ExamAttempt & { readonly id: string }): Promise<boolean>;
  /** The last ones of the person in the exam, the newest first: enough of them to know their turn. */
  lastOf(examId: string, contactId: string): Promise<readonly ExamAttempt[]>;
  /** `questions`: those to tell of, each with the first number of the exam that asked it as it is now. */
  resultsOf(examId: string, questions: ReadonlyArray<{ readonly id: string; readonly since: number }>): Promise<ExamResults>;
  /** How many the person made in each of these products; a product where they made none is not named. */
  countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /** Erases those of the person in the product, and says how many there were. Joins the unit of work it is called in. */
  erase(contactId: string, productId: string): Promise<number>;
}
