import { describe, expect, it } from 'vitest';
import { defaultReportRange, distributionByScale, namedReasons, reportPeriod } from '../satisfaction-report';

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
