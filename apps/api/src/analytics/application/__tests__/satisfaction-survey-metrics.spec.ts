import { describe, expect, it } from 'vitest';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { computeSatisfactionSurveyMetrics } from '../satisfaction-survey-metrics.js';
import type { SatisfactionSurveyMetricsRow } from '../satisfaction-survey-metrics.js';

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
  ...overrides,
});

describe('computeSatisfactionSurveyMetrics (ADR-0086 §7)', () => {
  it('counts the cohort sent in [from, to) and the members of it that answered', () => {
    const metrics = computeSatisfactionSurveyMetrics(
      [
        row({ sentAt: new Date('2026-10-10T12:00:00.000Z'), ratedAt: new Date('2026-10-11T12:00:00.000Z'), rating: 5 }),
        row({ sentAt: new Date('2026-10-12T12:00:00.000Z') }),
      ],
      PRODUCT,
      FROM,
      TO,
    );
    expect(metrics).toMatchObject({ sentCount: 2, respondedCount: 1, responseRatePercent: 50, positiveCount: 1, csatPercent: 100 });
  });

  it('ignores a survey sent before `from` even when it was rated inside the window', () => {
    const metrics = computeSatisfactionSurveyMetrics(
      [row({ sentAt: new Date('2026-09-30T12:00:00.000Z'), ratedAt: new Date('2026-10-05T12:00:00.000Z'), rating: 4 }), row({ sentAt: new Date('2026-10-02T00:00:00.000Z') })],
      PRODUCT,
      FROM,
      TO,
    );
    expect(metrics).toMatchObject({ sentCount: 1, respondedCount: 0, responseRatePercent: 0, csatPercent: null, ratingDistribution: [] });
  });

  it('counts as responded a survey sent inside the window and rated after `to`', () => {
    const metrics = computeSatisfactionSurveyMetrics(
      [row({ sentAt: new Date('2026-10-30T12:00:00.000Z'), ratedAt: new Date('2026-11-02T12:00:00.000Z'), rating: 5 })],
      PRODUCT,
      FROM,
      TO,
    );
    expect(metrics).toMatchObject({ sentCount: 1, respondedCount: 1, responseRatePercent: 100, csatPercent: 100 });
  });

  it('never answers a response rate above 100', () => {
    const rows = Array.from({ length: 5 }, (_, i) =>
      row({ sentAt: new Date(Date.UTC(2026, 8, 25 + i)), ratedAt: new Date('2026-10-03T00:00:00.000Z'), rating: 5 }),
    );
    const metrics = computeSatisfactionSurveyMetrics([...rows, row({ sentAt: new Date('2026-10-02T00:00:00.000Z') })], PRODUCT, FROM, TO);
    expect(metrics.responseRatePercent).toBeLessThanOrEqual(100);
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
    expect(metrics.lowRatingReasons).toEqual([{ reasonId: reason, count: 1 }]);
  });

  it('answers null percentages, not zero, for a period where nothing was sent or rated', () => {
    const metrics = computeSatisfactionSurveyMetrics([row({ sentAt: new Date('2026-09-15T00:00:00.000Z') })], PRODUCT, FROM, TO);
    expect(metrics).toMatchObject({ sentCount: 0, respondedCount: 0, responseRatePercent: null, csatPercent: null, ratingDistribution: [], lowRatingReasons: [] });
  });

  it('includes `from` and excludes `to`', () => {
    const metrics = computeSatisfactionSurveyMetrics(
      [row({ sentAt: FROM, ratedAt: FROM, rating: 5 }), row({ sentAt: TO, ratedAt: TO, rating: 1 })],
      PRODUCT,
      FROM,
      TO,
    );
    expect(metrics).toMatchObject({ sentCount: 1, respondedCount: 1, positiveCount: 1 });
  });

  it('orders low-rating reasons by count, then reasonId, naming them by id only (ADR-0089 §2)', () => {
    const [a, b, c] = ['00000000-0000-7000-8000-000000000301', '00000000-0000-7000-8000-000000000302', '00000000-0000-7000-8000-000000000303'];
    const rated = (reasonIds: string[]) => row({ sentAt: new Date('2026-10-02T00:00:00.000Z'), ratedAt: new Date('2026-10-03T00:00:00.000Z'), rating: 1, reasonIds });
    const metrics = computeSatisfactionSurveyMetrics([rated([b, a, c]), rated([c])], PRODUCT, FROM, TO);
    expect(metrics.lowRatingReasons).toEqual([
      { reasonId: c, count: 2 },
      { reasonId: a, count: 1 },
      { reasonId: b, count: 1 },
    ]);
  });

  it('counts a survey whose scale is unknown as sent but cannot classify its rating (an event of schemaVersion 1 with no backfilled row)', () => {
    const at = new Date('2026-10-02T00:00:00.000Z');
    const metrics = computeSatisfactionSurveyMetrics([row({ scale: null, sentAt: at, ratedAt: at, rating: 1 }), row({ sentAt: at, ratedAt: at, rating: 5 })], PRODUCT, FROM, TO);
    expect(metrics).toMatchObject({ sentCount: 2, respondedCount: 1, positiveCount: 1, csatPercent: 100 });
  });
});
