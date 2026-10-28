import { describe, expect, it } from 'vitest';
import { satisfactionSurveyMetricsQuerySchema } from '../satisfaction-survey-metrics.js';

describe('satisfactionSurveyMetricsQuerySchema', () => {
  it('requires from before to', () => {
    expect(() =>
      satisfactionSurveyMetricsQuerySchema.parse({
        from: '2026-10-02T00:00:00.000Z',
        to: '2026-10-01T00:00:00.000Z',
      }),
    ).toThrow();
  });
});
