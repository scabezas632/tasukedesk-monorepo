import { describe, expect, it } from 'vitest';
import {
  MAX_SATISFACTION_REPORT_PERIOD_DAYS,
  satisfactionSurveyBreakdownQuerySchema,
  satisfactionSurveyBreakdownSchema,
  satisfactionSurveyMetricsQuerySchema,
  satisfactionSurveyMetricsSchema,
} from '../satisfaction-survey-metrics.js';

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

const DAY_MS = 24 * 60 * 60 * 1000;
const FROM = '2026-01-01T00:00:00.000Z';
const after = (ms: number): string => new Date(Date.parse(FROM) + ms).toISOString();

const HOUR_MS = 60 * 60 * 1000;

describe('the longest period of the CSAT report', () => {
  it('is 366 days', () => {
    expect(MAX_SATISFACTION_REPORT_PERIOD_DAYS).toBe(366);
  });

  it.each([
    ['metrics', satisfactionSurveyMetricsQuerySchema, {}],
    ['breakdown', satisfactionSurveyBreakdownQuerySchema, { dimension: 'topic' }],
  ] as const)('lets the %s query read 366 days and one hour: 366 local days across one clock change back', (_, schema, extra) => {
    expect(schema.safeParse({ from: FROM, to: after(366 * DAY_MS), ...extra }).success).toBe(true);
    expect(schema.safeParse({ from: FROM, to: after(366 * DAY_MS + HOUR_MS), ...extra }).success).toBe(true);
  });

  it.each([
    ['metrics', satisfactionSurveyMetricsQuerySchema, {}],
    ['breakdown', satisfactionSurveyBreakdownQuerySchema, { dimension: 'topic' }],
  ] as const)('refuses a %s period one millisecond longer than 366 days and one hour, on `to`', (_, schema, extra) => {
    const result = schema.safeParse({ from: FROM, to: after(366 * DAY_MS + HOUR_MS + 1), ...extra });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => [issue.code, issue.message, issue.path])).toEqual([['custom', 'validation.period_too_long', ['to']]]);
  });

  it('measures instants, not their text: whole seconds and milliseconds of the same bound', () => {
    expect(satisfactionSurveyMetricsQuerySchema.safeParse({ from: '2026-01-01T00:00:00Z', to: '2027-01-02T01:00:00.000Z' }).success).toBe(true);
    expect(satisfactionSurveyMetricsQuerySchema.safeParse({ from: '2026-01-01T00:00:00Z', to: '2027-01-02T01:00:00.001Z' }).success).toBe(false);
  });
});

describe('satisfactionSurveyMetricsSchema', () => {
  it('names low-rating reasons by id only, never by text (ADR-0089 §2)', () => {
    const parsed = satisfactionSurveyMetricsSchema.parse({
      from: '2026-10-01T00:00:00.000Z',
      to: '2026-10-02T00:00:00.000Z',
      sentCount: 1,
      respondedCount: 1,
      responseRatePercent: 100,
      csatPercent: 0,
      positiveCount: 0,
      ratingDistribution: [],
      lowRatingReasons: [{ reasonId: '00000000-0000-7000-8000-000000000201', count: 1, text: 'Slow' }],
    });
    expect(parsed.lowRatingReasons).toEqual([{ reasonId: '00000000-0000-7000-8000-000000000201', count: 1 }]);
  });
});

describe('satisfactionSurveyBreakdownQuerySchema', () => {
  const range = { from: '2026-10-01T00:00:00Z', to: '2026-10-01T00:00:00.500Z' };

  it.each(['assignee', 'ownerTeam', 'topic', 'channel'])('accepts the dimension %s over a forward range', (dimension) => {
    expect(satisfactionSurveyBreakdownQuerySchema.safeParse({ ...range, dimension }).success).toBe(true);
  });

  it('rejects a missing or unknown dimension', () => {
    expect(satisfactionSurveyBreakdownQuerySchema.safeParse(range).success).toBe(false);
    expect(satisfactionSurveyBreakdownQuerySchema.safeParse({ ...range, dimension: 'company' }).success).toBe(false);
  });

  it('compares instants like the metrics query: the same instant in another precision is not a range', () => {
    const result = satisfactionSurveyBreakdownQuerySchema.safeParse({ from: '2026-10-01T00:00:00Z', to: '2026-10-01T00:00:00.000Z', dimension: 'topic' });
    expect(result.error?.issues.map((issue) => [issue.code, issue.message, issue.path])).toEqual([['custom', 'validation.date_range', ['from']]]);
  });
});

describe('satisfactionSurveyBreakdownSchema', () => {
  it('carries one group per key, null for the surveys without one, and ids only', () => {
    const group = { sentCount: 2, respondedCount: 1, positiveCount: 1, csatPercent: 100, responseRatePercent: 50 };
    const parsed = satisfactionSurveyBreakdownSchema.parse({
      from: '2026-10-01T00:00:00.000Z',
      to: '2026-10-02T00:00:00.000Z',
      dimension: 'assignee',
      groups: [{ key: '00000000-0000-7000-8000-000000000301', name: 'Ada', ...group }, { key: null, ...group, csatPercent: null }],
    });
    expect(parsed.groups).toEqual([{ key: '00000000-0000-7000-8000-000000000301', ...group }, { key: null, ...group, csatPercent: null }]);
  });
});

describe('the group and alias filters of the CSAT report (ADR-0116 §15)', () => {
  const period = { from: '2026-10-01T00:00:00.000Z', to: '2026-10-02T00:00:00.000Z' };
  const GROUP = '00000000-0000-7000-8000-000000000008';
  const ALIAS = '00000000-0000-7000-8000-000000000009';

  it('takes an optional group id and alias id on the metrics and the breakdown', () => {
    expect(satisfactionSurveyMetricsQuerySchema.parse({ ...period, groupId: GROUP, aliasId: ALIAS })).toEqual({ ...period, groupId: GROUP, aliasId: ALIAS });
    expect(satisfactionSurveyMetricsQuerySchema.parse(period)).toEqual(period);
    expect(satisfactionSurveyBreakdownQuerySchema.parse({ ...period, dimension: 'topic', aliasId: ALIAS })).toEqual({ ...period, dimension: 'topic', aliasId: ALIAS });
  });

  it.each([['groupId'], ['aliasId']])('rejects a %s that is not an id', (field) => {
    expect(satisfactionSurveyMetricsQuerySchema.safeParse({ ...period, [field]: 'Mesa de Ayuda' }).success).toBe(false);
    expect(satisfactionSurveyBreakdownQuerySchema.safeParse({ ...period, dimension: 'topic', [field]: '' }).success).toBe(false);
  });
});
