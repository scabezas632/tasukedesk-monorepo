import { describe, expect, it } from 'vitest';
import { sliceAt, timeSlicesOf } from '../report-time-slices.js';

const d = (iso: string): Date => new Date(iso);

describe('the days, weeks and months of a report (ADR-0192 §3)', () => {
  it('cuts the period in days of the zone of the product, the first and the last one clipped to it', () => {
    // Santiago is UTC-3 in October: its day starts at 03:00Z.
    const slices = timeSlicesOf('America/Santiago', 'DAY', d('2026-10-05T12:00:00Z'), d('2026-10-07T05:00:00Z'));

    expect(slices).toEqual([
      { key: '2026-10-05', from: d('2026-10-05T12:00:00Z'), to: d('2026-10-06T03:00:00Z') },
      { key: '2026-10-06', from: d('2026-10-06T03:00:00Z'), to: d('2026-10-07T03:00:00Z') },
      { key: '2026-10-07', from: d('2026-10-07T03:00:00Z'), to: d('2026-10-07T05:00:00Z') },
    ]);
  });

  it('starts a week on Monday and a month on its first day, also when they began before the period', () => {
    // 2026-10-08 is a Thursday.
    expect(timeSlicesOf('UTC', 'WEEK', d('2026-10-08T00:00:00Z'), d('2026-10-20T00:00:00Z')).map(({ key }) => key)).toEqual(['2026-10-05', '2026-10-12', '2026-10-19']);
    expect(timeSlicesOf('UTC', 'MONTH', d('2026-11-15T00:00:00Z'), d('2027-01-02T00:00:00Z')).map(({ key }) => key)).toEqual(['2026-11-01', '2026-12-01', '2027-01-01']);
  });

  it('keeps a day whole when the clocks change in it', () => {
    // Santiago moves forward on 2026-09-06: that day lasts 23 hours.
    const [day] = timeSlicesOf('America/Santiago', 'DAY', d('2026-09-06T04:00:00Z'), d('2026-09-07T03:00:00Z'));

    expect(day).toEqual({ key: '2026-09-06', from: d('2026-09-06T04:00:00Z'), to: d('2026-09-07T03:00:00Z') });
  });

  it('has none for a period that is empty', () => {
    expect(timeSlicesOf('UTC', 'DAY', d('2026-10-05T00:00:00Z'), d('2026-10-05T00:00:00Z'))).toEqual([]);
  });

  it('finds the slice of an instant: its start is in it and its end is not', () => {
    const slices = timeSlicesOf('UTC', 'DAY', d('2026-10-05T00:00:00Z'), d('2026-10-08T00:00:00Z'));

    expect(sliceAt(slices, d('2026-10-06T00:00:00Z'))?.key).toBe('2026-10-06');
    expect(sliceAt(slices, d('2026-10-06T23:59:59.999Z'))?.key).toBe('2026-10-06');
    expect(sliceAt(slices, d('2026-10-08T00:00:00Z'))).toBeUndefined();
    expect(sliceAt(slices, d('2026-10-04T23:59:59.999Z'))).toBeUndefined();
  });
});
