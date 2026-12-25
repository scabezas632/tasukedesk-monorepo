/** One time somebody took an exam (ADR-0170 §6, §10): how it went and what they missed, never what they answered. */
export interface ExamAttempt {
  readonly examId: string;
  readonly contactId: string;
  readonly productId: string;
  /** Which one of theirs it is, from 1. */
  readonly attempt: number;
  /** Which exam it was. */
  readonly number: number;
  readonly answeredAt: Date;
  readonly right: number;
  readonly total: number;
  /** How many it took. */
  readonly needed: number;
  readonly passed: boolean;
  /** The ids of the questions they missed. */
  readonly missed: readonly string[];
}

/** ADR-0170 §10: an attempt is forgotten twelve months later. That somebody passed is not: it is in what they did in the academy. */
export const ATTEMPT_RETENTION_SECONDS = 365 * 24 * 60 * 60;

const DAY_MS = 86_400_000;

/** What somebody has ahead of them in an exam they did not pass. */
export interface ExamTurn {
  /** Which attempt comes next. */
  readonly attempt: number;
  /** How many they have now, that one included. */
  readonly left: number;
  /** When they have one again; `null` while they have one. */
  readonly nextAt: Date | null;
}

/**
 * ADR-0170 §6, «intentos por día»: an attempt counts for the 24 hours after it, so no time zone decides when a day starts. `attempts`: at least the last one and those of the day before
 * `at`, in any order.
 */
export function turnOf(attempts: ReadonlyArray<Pick<ExamAttempt, 'attempt' | 'answeredAt'>>, perDay: number, at: Date): ExamTurn {
  const counting = attempts.map(({ answeredAt }) => answeredAt.getTime() + DAY_MS).filter((until) => until > at.getTime()).sort((a, b) => b - a);
  const freed = counting[perDay - 1];
  return { attempt: Math.max(0, ...attempts.map(({ attempt }) => attempt)) + 1, left: Math.max(0, perDay - counting.length), nextAt: freed === undefined ? null : new Date(freed) };
}
