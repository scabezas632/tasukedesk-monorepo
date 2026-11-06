import { afterEach, describe, expect, it, vi } from 'vitest';
import { coverDate } from '../cover-date';

const THURSDAY = Date.parse('2026-11-05T12:00:00Z');

afterEach(() => vi.restoreAllMocks());

describe('the date on the cover of the sign-in frame', () => {
  it('splits the day into the parts the cover writes, in Spanish', () => {
    expect(coverDate(THURSDAY, 'es', 'UTC')).toEqual({ iso: '2026-11-05', day: '5', month: 'noviembre', shortMonth: 'nov', weekday: 'jueves' });
  });

  it('speaks English too', () => {
    expect(coverDate(THURSDAY, 'en', 'UTC')).toEqual({ iso: '2026-11-05', day: '5', month: 'November', shortMonth: 'Nov', weekday: 'Thursday' });
  });

  it('is the day of the place the browser is in, not of Greenwich', () => {
    const lateEvening = Date.parse('2026-11-06T02:30:00Z'); // still the 5th in Santiago
    expect(coverDate(lateEvening, 'es', 'America/Santiago')).toMatchObject({ iso: '2026-11-05', day: '5', weekday: 'jueves' });
  });

  it('writes the ISO day in Latin digits whatever the language', () => {
    expect(coverDate(THURSDAY, 'ar-EG', 'UTC').iso).toBe('2026-11-05');
  });

  it.each(['es', 'en'])('writes in %s a short month of every month without a dot, as the start of its long name', (locale) => {
    for (let month = 0; month < 12; month += 1) {
      const { shortMonth, month: long } = coverDate(Date.UTC(2026, month, 15, 12), locale, 'UTC');
      expect(shortMonth, long).not.toContain('.');
      expect(shortMonth.length, long).toBeGreaterThan(0);
      expect(long.toLocaleLowerCase(locale).startsWith(shortMonth.toLocaleLowerCase(locale)), `${shortMonth} of ${long}`).toBe(true);
    }
  });

  it('refuses to write a malformed ISO day when the engine leaves out a part', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue([
      { type: 'year', value: '2026' },
      { type: 'literal', value: '-' },
      { type: 'month', value: '11' },
    ]);
    expect(() => coverDate(THURSDAY, 'es', 'UTC')).toThrow(/wrote no day/);
  });
});
