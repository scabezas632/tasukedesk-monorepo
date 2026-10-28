import { isPositiveRating } from '../../shared/kernel/satisfaction-scale.js';
import type { CsatSurveyTally } from './ports/csat-survey-fact.store.js';

/** One group of the breakdown: the metrics of the sent cohort restricted to the surveys that share a key (ids only, ADR-0086 §8). */
export interface SatisfactionSurveyBreakdownGroup {
  readonly key: string | null;
  readonly sentCount: number;
  readonly respondedCount: number;
  readonly positiveCount: number;
  readonly csatPercent: number | null;
  readonly responseRatePercent: number | null;
}

const percent = (part: number, whole: number): number | null => (whole === 0 ? null : Math.round((100 * part) / whole));

/** Sent count, most first; then the key in code-unit order, the null group last, so equal groups always come in the same order. */
const byWeightThenKey = (a: SatisfactionSurveyBreakdownGroup, b: SatisfactionSurveyBreakdownGroup): number => {
  if (a.sentCount !== b.sentCount) return b.sentCount - a.sentCount;
  if (a.key === b.key) return 0;
  if (a.key === null) return 1;
  if (b.key === null) return -1;
  return a.key < b.key ? -1 : 1;
};

/**
 * ADR-0086 §7 by dimension, with the semantics of the report (`computeSatisfactionSurveyMetrics`): every tally is a part of the sent cohort; a rated one with a known
 * scale is responded, and positive by the fixed band of its scale; a rating without a scale (schemaVersion 1 with no backfilled row) counts as sent only.
 */
export const computeSatisfactionSurveyBreakdown = (tallies: readonly CsatSurveyTally[]): SatisfactionSurveyBreakdownGroup[] => {
  const groups = new Map<string | null, { sent: number; responded: number; positive: number }>();
  for (const tally of tallies) {
    const group = groups.get(tally.key) ?? { sent: 0, responded: 0, positive: 0 };
    group.sent += tally.count;
    if (tally.rating !== null && tally.scale !== null) {
      group.responded += tally.count;
      if (isPositiveRating(tally.scale, tally.rating)) group.positive += tally.count;
    }
    groups.set(tally.key, group);
  }
  return [...groups.entries()]
    .map(([key, group]) => ({
      key,
      sentCount: group.sent,
      respondedCount: group.responded,
      positiveCount: group.positive,
      csatPercent: percent(group.positive, group.responded),
      responseRatePercent: percent(group.responded, group.sent),
    }))
    .sort(byWeightThenKey);
};
