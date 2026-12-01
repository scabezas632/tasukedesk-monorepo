import { describe, expect, it } from 'vitest';
import { dayOf, daysOfRange, rangeOfDays, startOfDay } from '../date-range';

// ADR-0128 §4: people pick days, both included; the API takes instants, the end excluded, cut in the time zone the panel shows dates in.
describe('the date ranges of the inbox', () => {
  it('turns two picked days into the instants they cover, in the agent\'s time zone', () => {
    expect(rangeOfDays('2026-11-01', '2026-11-30', 'America/Santiago')).toEqual({ from: '2026-11-01T03:00:00.000Z', to: '2026-12-01T03:00:00.000Z' });
    expect(rangeOfDays('2026-11-01', '2026-11-30', 'UTC')).toEqual({ from: '2026-11-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z' });
    expect(rangeOfDays(undefined, '2026-06-30', 'America/Santiago')).toEqual({ to: '2026-07-01T04:00:00.000Z' }); // winter: UTC-4
    expect(rangeOfDays('', '', 'UTC')).toEqual({});
  });

  it('starts a day at its first instant on the day the clocks change', () => {
    // Chile moves to UTC-3 on the first Sunday of September 2026 at 00:00, so that day starts at 01:00 local, 04:00 UTC.
    expect(new Date(startOfDay('2026-09-06', 'America/Santiago') as number).toISOString()).toBe('2026-09-06T04:00:00.000Z');
    expect(startOfDay('2026-02-30', 'UTC')).toBeUndefined();
    expect(startOfDay('yesterday', 'UTC')).toBeUndefined();
  });

  it('shows a range of instants as the days it covers, the last one included', () => {
    expect(daysOfRange('2026-11-01T03:00:00.000Z', '2026-12-01T03:00:00.000Z', 'America/Santiago')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(daysOfRange(undefined, '2026-12-01T03:00:00Z', 'UTC')).toEqual({ to: '2026-12-01' });
    expect(dayOf(Date.parse('2026-12-01T02:59:59Z'), 'America/Santiago')).toBe('2026-11-30');
  });
});
