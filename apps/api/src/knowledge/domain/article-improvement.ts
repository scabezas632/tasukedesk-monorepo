import type { ReadingTally } from './article-reading.js';
import type { ArticleReviewState } from './article-review.js';

/** ADR-0170 §4: why an article is «por mejorar». */
export const ImprovementSign = {
  ANSWERS: 'ANSWERS',
  TICKETS: 'TICKETS',
  REVIEW_DUE: 'REVIEW_DUE',
  REVIEW_OVERDUE: 'REVIEW_OVERDUE',
} as const;
export type ImprovementSign = (typeof ImprovementSign)[keyof typeof ImprovementSign];

// Decided by the owner on 2026-12-25: both are shares, with no minimum of readings, and hold with few readings and with many.
/** A third or more of the answers said «No»: 1 of every 3. */
const ANSWERS_PER_NO = 3;
/** At least 1 of every 10 readings in a request ended in a ticket. */
const READINGS_PER_TICKET = 10;

/** What a review says of its article; nothing while it is far. */
const SIGNS_OF_REVIEW: Readonly<Record<ArticleReviewState, readonly ImprovementSign[]>> = { CURRENT: [], DUE: [ImprovementSign.REVIEW_DUE], OVERDUE: [ImprovementSign.REVIEW_OVERDUE] };

/** The signs an article gives, in this order; none when it needs nothing. `review` is `null` for one with no review. Compared in whole numbers, so a border never depends on rounding. */
export function improvementSignsOf({ opened, resolved, unresolved, tickets, academy }: ReadingTally, review: ArticleReviewState | null): ImprovementSign[] {
  const noes = unresolved + academy.unresolved;
  const answers = resolved + academy.resolved + noes;
  return [
    ...(answers > 0 && ANSWERS_PER_NO * noes >= answers ? [ImprovementSign.ANSWERS] : []),
    ...(opened > 0 && READINGS_PER_TICKET * tickets >= opened ? [ImprovementSign.TICKETS] : []),
    ...(review === null ? [] : SIGNS_OF_REVIEW[review]),
  ];
}
