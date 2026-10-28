import { describe, expect, it } from 'vitest';
import { computeSatisfactionSurveyBreakdown } from '../satisfaction-survey-breakdown.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const BOB = '00000000-0000-7000-8000-00000000b0b0';

describe('computeSatisfactionSurveyBreakdown (ADR-0086 §7 by dimension)', () => {
  it('answers no groups for a period where nothing was sent', () => {
    expect(computeSatisfactionSurveyBreakdown([])).toEqual([]);
  });

  it('computes each group like the report: CSAT % over responded, response rate over sent', () => {
    const groups = computeSatisfactionSurveyBreakdown([
      { key: ADA, scale: 'ONE_TO_FIVE', rating: 5, count: 2 },
      { key: ADA, scale: 'ONE_TO_FIVE', rating: 2, count: 1 },
      { key: ADA, scale: null, rating: null, count: 1 },
      { key: ADA, scale: 'ONE_TO_FIVE', rating: null, count: 2 },
    ]);
    expect(groups).toEqual([{ key: ADA, sentCount: 6, respondedCount: 3, positiveCount: 2, csatPercent: 67, responseRatePercent: 50 }]);
  });

  it('counts a rating without a scale as sent but not responded: it cannot be classified', () => {
    expect(computeSatisfactionSurveyBreakdown([{ key: ADA, scale: null, rating: 1, count: 1 }])).toEqual([
      { key: ADA, sentCount: 1, respondedCount: 0, positiveCount: 0, csatPercent: null, responseRatePercent: 0 },
    ]);
  });

  it('keeps the surveys without a key as a group of their own, keyed null', () => {
    const groups = computeSatisfactionSurveyBreakdown([
      { key: null, scale: 'THUMBS', rating: 0, count: 1 },
      { key: null, scale: 'THUMBS', rating: 1, count: 1 },
    ]);
    expect(groups).toEqual([{ key: null, sentCount: 2, respondedCount: 2, positiveCount: 1, csatPercent: 50, responseRatePercent: 100 }]);
  });

  it('orders by sent count, most first, then by key, with the null group last among equals', () => {
    const groups = computeSatisfactionSurveyBreakdown([
      { key: null, scale: 'THUMBS', rating: null, count: 3 },
      { key: BOB, scale: 'THUMBS', rating: null, count: 1 },
      { key: null, scale: 'THUMBS', rating: 1, count: 0 },
      { key: 'WEB', scale: 'THUMBS', rating: null, count: 3 },
      { key: ADA, scale: 'THUMBS', rating: 1, count: 1 },
      { key: 'API', scale: 'THUMBS', rating: null, count: 3 },
    ]);
    expect(groups.map((group) => group.key)).toEqual(['API', 'WEB', null, ADA, BOB]);
  });
});
