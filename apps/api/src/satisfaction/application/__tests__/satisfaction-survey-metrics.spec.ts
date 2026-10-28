import { describe, expect, it } from 'vitest';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { computeSatisfactionSurveyMetrics } from '../satisfaction-survey-metrics.js';
import type { SatisfactionSurveyMetricsRow } from '../ports/satisfaction-survey-metrics.reader.js';

const PRODUCT = '00000000-0000-7000-8000-000000000101';
const FROM = new Date('2026-10-01T00:00:00.000Z');
const TO = new Date('2026-11-01T00:00:00.000Z');

const row = (overrides: Partial<SatisfactionSurveyMetricsRow>): SatisfactionSurveyMetricsRow => ({
  productId: PRODUCT,
  scale: SatisfactionScale.ONE_TO_FIVE,
  rating: null,
  sentAt: null,
  ratedAt: null,
  reasonIds: [],
  reasons: [],
  ...overrides,
});

describe('computeSatisfactionSurveyMetrics (ADR-0086 §7)', () => {
  it('counts sent by sentAt and responded by ratedAt in [from, to)', () => {
    const metrics = computeSatisfactionSurveyMetrics(
      [
        row({ sentAt: new Date('2026-10-10T12:00:00.000Z'), ratedAt: new Date('2026-10-11T12:00:00.000Z'), rating: 5 }),
        row({ sentAt: new Date('2026-10-12T12:00:00.000Z') }),
        row({ sentAt: new Date('2026-09-30T12:00:00.000Z'), ratedAt: new Date('2026-10-05T12:00:00.000Z'), rating: 4 }),
      ],
      PRODUCT,
      FROM,
      TO,
    );
    expect(metrics.sentCount).toBe(2);
    expect(metrics.respondedCount).toBe(2);
    expect(metrics.responseRatePercent).toBe(100);
    expect(metrics.positiveCount).toBe(2);
    expect(metrics.csatPercent).toBe(100);
  });

  it('binarizes CSAT with the fixed positive band and aggregates low-rating reasons', () => {
    const reason = '00000000-0000-7000-8000-000000000201';
    const metrics = computeSatisfactionSurveyMetrics(
      [
        row({
          scale: SatisfactionScale.ONE_TO_FIVE,
          sentAt: new Date('2026-10-02T00:00:00.000Z'),
          ratedAt: new Date('2026-10-03T00:00:00.000Z'),
          rating: 2,
          reasonIds: [reason],
          reasons: [{ id: reason, text: 'Slow' }],
        }),
        row({
          scale: SatisfactionScale.THUMBS,
          sentAt: new Date('2026-10-02T00:00:00.000Z'),
          ratedAt: new Date('2026-10-03T00:00:00.000Z'),
          rating: 0,
        }),
      ],
      PRODUCT,
      FROM,
      TO,
    );
    expect(metrics.positiveCount).toBe(0);
    expect(metrics.csatPercent).toBe(0);
    expect(metrics.ratingDistribution).toEqual(
      expect.arrayContaining([
        { scale: SatisfactionScale.ONE_TO_FIVE, rating: 2, count: 1 },
        { scale: SatisfactionScale.THUMBS, rating: 0, count: 1 },
      ]),
    );
    expect(metrics.lowRatingReasons).toEqual([{ reasonId: reason, text: 'Slow', count: 1 }]);
  });
});
