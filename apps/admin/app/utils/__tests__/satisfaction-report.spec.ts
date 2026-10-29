import { describe, expect, it } from 'vitest';
import { createLookup, EMPTY_DIRECTORY } from '../directory';
import { breakdownDimensions, breakdownRows, defaultReportRange, distributionByScale, isPeriodTooLong, namedReasons, reportPeriod } from '../satisfaction-report';

describe('a refusal of a period longer than the report reads', () => {
  const refusal = (errors: unknown, code = 'VALIDATION_FAILED') => Object.assign(new Error('422'), { data: { data: { code, errors } } });

  it('is the API check on `to`, read from the pointer and the issue code', () => {
    expect(isPeriodTooLong(refusal([{ pointer: '#/to', detail: 'validation.period_too_long', code: 'custom' }]))).toBe(true);
  });

  it.each([
    ['a malformed end instant', refusal([{ pointer: '#/to', detail: 'Invalid ISO datetime', code: 'invalid_format' }])],
    ['a backwards period', refusal([{ pointer: '#/from', detail: 'validation.date_range', code: 'custom' }])],
    ['a refusal without errors', refusal(undefined)],
    ['another code', refusal([{ pointer: '#/to', code: 'custom' }], 'INTERNAL')],
    ['a network failure', new Error('offline')],
  ])('is not %s', (_, error) => {
    expect(isPeriodTooLong(error)).toBe(false);
  });
});

describe('the period of the CSAT report', () => {
  it('opens on the last 30 days, today included', () => {
    expect(defaultReportRange(new Date(2026, 9, 28, 15, 30))).toEqual({ start: '2026-09-29', end: '2026-10-28' });
  });

  it('sends local midnight of the first day and of the day after the last one (to is exclusive)', () => {
    expect(reportPeriod('2026-10-01', '2026-10-31')).toEqual({
      from: new Date(2026, 9, 1).toISOString(),
      to: new Date(2026, 10, 1).toISOString(),
    });
  });

  it('accepts a single day', () => {
    expect(reportPeriod('2026-10-28', '2026-10-28')).toEqual({ from: new Date(2026, 9, 28).toISOString(), to: new Date(2026, 9, 29).toISOString() });
  });

  it.each([
    ['an end before the start', '2026-10-10', '2026-10-01'],
    ['an empty start', '', '2026-10-01'],
    ['a day that does not exist', '2026-02-30', '2026-03-01'],
  ])('has no period for %s', (_, start, end) => {
    expect(reportPeriod(start, end)).toBeUndefined();
  });
});

describe('the rating distribution of the CSAT report', () => {
  it('lists every rating of each scale answered, best first, with zero for the ratings nobody gave', () => {
    expect(
      distributionByScale([
        { scale: 'ONE_TO_FIVE', rating: 2, count: 1 },
        { scale: 'THUMBS', rating: 1, count: 3 },
        { scale: 'ONE_TO_FIVE', rating: 5, count: 3 },
      ]),
    ).toEqual([
      {
        scale: 'THUMBS',
        total: 3,
        ratings: [
          { rating: 1, count: 3, percent: 100 },
          { rating: 0, count: 0, percent: 0 },
        ],
      },
      {
        scale: 'ONE_TO_FIVE',
        total: 4,
        ratings: [
          { rating: 5, count: 3, percent: 75 },
          { rating: 4, count: 0, percent: 0 },
          { rating: 3, count: 0, percent: 0 },
          { rating: 2, count: 1, percent: 25 },
          { rating: 1, count: 0, percent: 0 },
        ],
      },
    ]);
  });

  it('leaves a rating outside its scale out of the bars and of their total, so the shares still add up', () => {
    expect(
      distributionByScale([
        { scale: 'THUMBS', rating: 1, count: 1 },
        { scale: 'THUMBS', rating: 7, count: 1 },
        { scale: 'ONE_TO_THREE', rating: 9, count: 2 },
      ]),
    ).toEqual([
      {
        scale: 'THUMBS',
        total: 1,
        ratings: [
          { rating: 1, count: 1, percent: 100 },
          { rating: 0, count: 0, percent: 0 },
        ],
      },
    ]);
  });

  it('is empty when nobody answered', () => {
    expect(distributionByScale([])).toEqual([]);
  });
});

describe('the names of the low-rating reasons of the report (ADR-0089 §2)', () => {
  const [slow, rude, gone] = ['00000000-0000-7000-8000-0000000000d1', '00000000-0000-7000-8000-0000000000d2', '00000000-0000-7000-8000-0000000000d3'];

  it('names each counted reason from the current settings, marks the archived ones and leaves a missing one unnamed, in the order of the report', () => {
    expect(
      namedReasons(
        [
          { reasonId: rude, count: 3 },
          { reasonId: gone, count: 2 },
          { reasonId: slow, count: 1 },
        ],
        [
          { id: slow, text: 'Lento', archived: false },
          { id: rude, text: 'Descortés', archived: true },
        ],
      ),
    ).toEqual([
      { reasonId: rude, count: 3, name: 'Descortés', archived: true },
      { reasonId: gone, count: 2, name: null, archived: false },
      { reasonId: slow, count: 1, name: 'Lento', archived: false },
    ]);
  });
});

describe('the breakdown of the CSAT report', () => {
  const ADA = '00000000-0000-7000-8000-00000000ad02';
  const GONE = '00000000-0000-7000-8000-00000000dead';
  const ROOT = '00000000-0000-7000-8000-0000000000a1';
  const CHILD = '00000000-0000-7000-8000-0000000000a2';
  const TEAM = '00000000-0000-7000-8000-0000000000b1';
  const lookup = createLookup({
    ...EMPTY_DIRECTORY,
    agents: [{ id: ADA, displayName: 'Ada', active: false }],
    teams: [{ id: TEAM, name: 'Mesa de ayuda' } as never],
    topics: [
      { id: ROOT, name: 'Aplicación', parentTopicId: null, depth: 1, archived: false } as never,
      { id: CHILD, name: 'Login', parentTopicId: ROOT, depth: 2, archived: true } as never,
    ],
  });
  const group = (key: string | null) => ({ key, sentCount: 1, respondedCount: 1, positiveCount: 1, csatPercent: 100, responseRatePercent: 100 });

  it('offers the breakdown by agent only to who reaches SUPERVISOR in the product', () => {
    expect(breakdownDimensions(false)).toEqual(['ownerTeam', 'topic', 'channel']);
    expect(breakdownDimensions(true)).toEqual(['ownerTeam', 'assignee', 'topic', 'channel']);
  });

  it('names each group from the directory, keeps the report order, and tells a group without a key from an id nobody can name', () => {
    expect(breakdownRows([group(ADA), group(GONE), group(null)], 'assignee', lookup).map((row) => row.label)).toEqual([
      { kind: 'named', name: 'Ada' },
      { kind: 'unknown' },
      { kind: 'absent' },
    ]);
    expect(breakdownRows([group(TEAM)], 'ownerTeam', lookup)[0]).toEqual({ ...group(TEAM), label: { kind: 'named', name: 'Mesa de ayuda' } });
  });

  it('names a topic by its whole path, archived ones included', () => {
    expect(breakdownRows([group(CHILD)], 'topic', lookup)[0]?.label).toEqual({ kind: 'named', name: 'Aplicación › Login' });
  });

  it('names a channel by its code, and a code it does not know as unknown', () => {
    expect(breakdownRows([group('EMAIL'), group('FAX'), group(null)], 'channel', lookup).map((row) => row.label)).toEqual([
      { kind: 'channel', code: 'EMAIL' },
      { kind: 'unknown' },
      { kind: 'absent' },
    ]);
  });
});
