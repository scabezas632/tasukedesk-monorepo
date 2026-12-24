/** ADR-0170 §3: until when an article is taken as valid. A review is on a day, not at a moment: `YYYY-MM-DD`, counted in UTC. */
export type ReviewDay = string;

/** What is proposed when an article is published, and what «still valid» adds. */
export const REVIEW_MONTHS = 6;
/** Bounds ADR-0170 does not fix: the furthest day an editor may choose, and how long before it the person in charge is told. */
export const MAX_REVIEW_MONTHS = 24;
export const REVIEW_NOTICE_DAYS = 14;

/** `DUE`: its day is near, or is today. `OVERDUE`: its day passed, so it is no longer suggested; it is read all the same. */
export const ArticleReviewState = {
  CURRENT: 'CURRENT',
  DUE: 'DUE',
  OVERDUE: 'OVERDUE',
} as const;
export type ArticleReviewState = (typeof ArticleReviewState)[keyof typeof ArticleReviewState];

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (at: Date): ReviewDay => at.toISOString().slice(0, 10);

/** The same day of the month, that many months later; the last one of a shorter month. */
export function reviewDayAfter(at: Date, months: number): ReviewDay {
  const [year, month] = [at.getUTCFullYear(), at.getUTCMonth() + months];
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return dayOf(new Date(Date.UTC(year, month, Math.min(at.getUTCDate(), lastDay))));
}

/** A day of the calendar after `at` and no more than two years ahead. */
export function isReviewDay(day: string, at: Date): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || dayOf(parsed) !== day) return false; // February 30th
  return day > dayOf(at) && day <= reviewDayAfter(at, MAX_REVIEW_MONTHS);
}

export function reviewStateOf(reviewOn: ReviewDay, at: Date): ArticleReviewState {
  if (reviewOn < dayOf(at)) return ArticleReviewState.OVERDUE;
  return reviewOn <= dayOf(new Date(at.getTime() + REVIEW_NOTICE_DAYS * DAY_MS)) ? ArticleReviewState.DUE : ArticleReviewState.CURRENT;
}
