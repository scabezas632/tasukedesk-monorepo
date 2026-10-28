import { describe, expect, it } from 'vitest';
import { satisfactionSurveyMetricsQuerySchema } from '../satisfaction-survey-metrics.js';

describe('satisfactionSurveyMetricsQuerySchema', () => {
  it.each([
    ['same precision', '2026-10-01T00:00:00.000Z', '2026-10-02T00:00:00.000Z'],
    ['whole-second from, fractional to', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00.500Z'],
    ['fractional from, whole-second to', '2026-10-01T00:00:00.500Z', '2026-10-01T00:00:01Z'],
  ])('accepts a range where from is before to (%s)', (_, from, to) => {
    expect(satisfactionSurveyMetricsQuerySchema.safeParse({ from, to }).success).toBe(true);
  });

  it.each([
    ['inverted range', '2026-10-02T00:00:00.000Z', '2026-10-01T00:00:00.000Z'],
    ['empty range', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'],
    ['same instant, different precision', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00.000Z'],
    ['fractional from after whole-second to', '2026-10-01T00:00:00.500Z', '2026-10-01T00:00:00Z'],
  ])('rejects a range where from is not before to (%s)', (_, from, to) => {
    const result = satisfactionSurveyMetricsQuerySchema.safeParse({ from, to });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.code)).toEqual(['custom']);
  });

  it('rejects an instant that is not ISO-8601', () => {
    expect(satisfactionSurveyMetricsQuerySchema.safeParse({ from: 'yesterday', to: '2026-10-01T00:00:00.000Z' }).success).toBe(false);
  });
});
