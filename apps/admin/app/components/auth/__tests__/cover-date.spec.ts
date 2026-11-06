import { describe, expect, it } from 'vitest';
import { coverDate } from '../cover-date';

const THURSDAY = Date.parse('2026-11-05T12:00:00Z');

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

  it('writes a short month without its dot', () => {
    expect(coverDate(Date.parse('2026-09-15T12:00:00Z'), 'es', 'UTC').shortMonth).toBe('sept');
  });
});
