import { isLowRating, isPositiveRating } from '../../shared/kernel/satisfaction-scale.js';
import type { SatisfactionScale } from '../../shared/kernel/satisfaction-scale.js';
import type { SatisfactionSurveyMetricsRow } from './ports/satisfaction-survey-metrics.reader.js';

export interface SatisfactionSurveyMetricsComputed {
  readonly sentCount: number;
  readonly respondedCount: number;
  readonly responseRatePercent: number | null;
  readonly csatPercent: number | null;
  readonly positiveCount: number;
  readonly ratingDistribution: readonly { scale: SatisfactionScale; rating: number; count: number }[];
  readonly lowRatingReasons: readonly { reasonId: string; text: string; count: number }[];
}

const inHalfOpenRange = (instant: Date, from: Date, to: Date): boolean => instant >= from && instant < to;

/**
 * ADR-0086 §7, sent cohort: the population is the surveys sent in `[from, to)`; responded, positive, distribution and reasons are the members of that
 * cohort with a rating, whenever they rated, so the response rate never exceeds 100. CSAT % = positive / responded with fixed positive bands.
 */
export const computeSatisfactionSurveyMetrics = (
  rows: readonly SatisfactionSurveyMetricsRow[],
  productId: string,
  from: Date,
  to: Date,
): SatisfactionSurveyMetricsComputed => {
  let sentCount = 0;
  let respondedCount = 0;
  let positiveCount = 0;
  const distribution = new Map<string, number>();
  const reasonCounts = new Map<string, { text: string; count: number }>();

  for (const row of rows) {
    if (row.productId !== productId) continue;
    if (row.sentAt === null || !inHalfOpenRange(row.sentAt, from, to)) continue;
    sentCount += 1;
    if (row.ratedAt === null || row.rating === null) continue;

    respondedCount += 1;
    if (isPositiveRating(row.scale, row.rating)) positiveCount += 1;

    const bucketKey = `${row.scale}:${row.rating}`;
    distribution.set(bucketKey, (distribution.get(bucketKey) ?? 0) + 1);

    if (!isLowRating(row.scale, row.rating)) continue;
    const reasonText = new Map(row.reasons.map((r) => [r.id, r.text]));
    for (const reasonId of row.reasonIds) {
      const text = reasonText.get(reasonId) ?? '';
      const existing = reasonCounts.get(reasonId);
      reasonCounts.set(reasonId, { text: existing?.text || text, count: (existing?.count ?? 0) + 1 });
    }
  }

  const ratingDistribution = [...distribution.entries()]
    .map(([key, count]) => {
      const [scale, ratingText] = key.split(':');
      return { scale: scale as SatisfactionScale, rating: Number(ratingText), count };
    })
    .sort((a, b) => a.scale.localeCompare(b.scale) || a.rating - b.rating);

  const lowRatingReasons = [...reasonCounts.entries()]
    .map(([reasonId, { text, count }]) => ({ reasonId, text, count }))
    // The reasonId tiebreak keeps the order stable when two reasons share a count and a text (a renamed duplicate).
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text) || (a.reasonId < b.reasonId ? -1 : a.reasonId > b.reasonId ? 1 : 0));

  return {
    sentCount,
    respondedCount,
    responseRatePercent: sentCount === 0 ? null : Math.round((100 * respondedCount) / sentCount),
    csatPercent: respondedCount === 0 ? null : Math.round((100 * positiveCount) / respondedCount),
    positiveCount,
    ratingDistribution,
    lowRatingReasons,
  };
};
