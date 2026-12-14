import { afterEach, describe, expect, it } from 'vitest';
import { displayTimeZone, formatDate, formatDateTime, formatNumericDateTime, formatRecentDateTime, formatShortDate, plannerDate, setDisplayTimeZone } from '../format';

describe('dates for the user', () => {
  it('write a date and a date with the minute, in the language and time zone given', () => {
    expect(formatDate('2026-10-31T09:05:00.000Z', 'es', 'UTC')).toBe('31 oct 2026');
    expect(formatDateTime('2026-10-31T09:05:00.000Z', 'es', 'UTC')).toBe('31 oct 2026, 09:05');
  });

  it('write a dash for a date they cannot read, instead of failing the screen that shows it', () => {
    expect(formatDate('not a date', 'es')).toBe('—');
    expect(formatDateTime('', 'es')).toBe('—');
  });
});

describe('a moment of these days', () => {
  const now = Date.parse('2026-12-14T15:00:00.000Z');
  it.each([
    ['2026-12-14T13:48:00.000Z', 'hoy, 13:48'],
    ['2026-12-13T17:20:00.000Z', 'ayer, 17:20'],
    ['2026-12-12T11:05:00.000Z', '12 dic 2026, 11:05'],
    ['not a date', '—'],
  ])('%s reads «%s»', (iso, said) => {
    expect(formatRecentDateTime(iso, now, 'es', 'UTC')).toBe(said);
  });

  it('counts the days in the zone it is given', () => {
    expect(formatRecentDateTime('2026-12-13T23:30:00.000Z', now, 'en', 'UTC')).toBe('yesterday, 23:30');
    expect(formatRecentDateTime('2026-12-13T23:30:00.000Z', now, 'en', 'Asia/Tokyo')).toBe('yesterday, 08:30'); // it is the 15th there already
  });
});

describe('the short date of a row', () => {
  it('names the day and the month, without the year, in the language given', () => {
    expect(formatShortDate('2026-10-31T09:05:00.000Z', 'es', 'UTC')).toBe('31 oct');
    expect(formatShortDate('2026-10-31T09:05:00.000Z', 'en', 'UTC')).toBe('Oct 31');
    expect(formatShortDate('not a date', 'es')).toBe('—');
  });
});

describe('the date line of the planner', () => {
  it('names the weekday and the day in the language given, without a year', () => {
    const now = Date.parse('2026-10-08T12:00:00.000Z');
    expect(plannerDate(now, 'es', 'UTC')).toBe('jueves, 8 de octubre');
    expect(plannerDate(now, 'en', 'UTC')).toBe('Thursday, October 8');
  });
});

// ADR-0102 §5.4: the dates the panel shows follow the agent's time zone, else the browser's; a zone given (tests, places that must not move) still wins.
describe('dates in the agent’s time zone', () => {
  afterEach(() => setDisplayTimeZone(null));

  it('follow the agent’s zone once it is set, and the browser’s without one', () => {
    setDisplayTimeZone('Asia/Tokyo');
    expect(formatDateTime('2026-10-31T20:05:00.000Z', 'es')).toBe('1 nov 2026, 05:05');
    expect(formatShortDate('2026-10-31T20:05:00.000Z', 'es')).toBe('1 nov');
    expect(displayTimeZone()).toBe('Asia/Tokyo');
    setDisplayTimeZone(null);
    expect(displayTimeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('write the SLA moment as DD-MM-YYYY HH:mm in the agent’s zone, whatever the language (ADR-0139 §1.1)', () => {
    expect(formatNumericDateTime('2026-10-05T09:05:00.000Z', 'UTC')).toBe('05-10-2026 09:05');
    expect(formatNumericDateTime('2026-10-31T23:30:00.000Z', 'UTC')).toBe('31-10-2026 23:30');
    setDisplayTimeZone('Asia/Tokyo');
    expect(formatNumericDateTime('2026-10-31T20:05:00.000Z')).toBe('01-11-2026 05:05');
    expect(formatNumericDateTime('')).toBe('—');
  });

  it('keep a zone that is given, and ignore one this browser does not know', () => {
    setDisplayTimeZone('Asia/Tokyo');
    expect(formatDateTime('2026-10-31T20:05:00.000Z', 'es', 'UTC')).toBe('31 oct 2026, 20:05');
    setDisplayTimeZone('Mars/Olympus');
    expect(displayTimeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });
});
