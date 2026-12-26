import { describe, expect, it } from 'vitest';
import { formatDay, formatDayTime, formatMonth, formatShortDay, formatTime, formatWeekday } from '../dates.js';

const at = '2026-10-12T12:14:00.000Z';

describe('dates', () => {
  it('writes a day in the language of the widget', () => {
    expect(formatDay(at, 'es', 'UTC')).toBe('12 oct 2026');
    expect(formatDay(at, 'en', 'UTC')).toBe('Oct 12, 2026');
  });

  it('writes a day and a time on a 24 hour clock in Spanish and the English clock in English', () => {
    expect(formatDayTime(at, 'es', 'UTC')).toBe('12 oct 2026, 12:14');
    expect(formatDayTime(at, 'en', 'UTC')).toBe('Oct 12, 2026, 12:14 PM');
  });

  it('uses the time zone of the person reading', () => {
    expect(formatDayTime(at, 'es', 'America/Santiago')).toBe('12 oct 2026, 09:14');
  });

  it('writes a month whole, with its year', () => {
    expect(formatMonth(at, 'es', 'UTC')).toBe('octubre de 2026');
    expect(formatMonth(at, 'en', 'UTC')).toBe('October 2026');
    expect(formatMonth('2027-01-01T00:00:00.000Z', 'es', 'America/Santiago')).toBe('diciembre de 2026');
  });

  it('writes nothing for a value that is not a date rather than "Invalid Date"', () => {
    expect(formatDay('not a date', 'es', 'UTC')).toBe('');
    expect(formatMonth('not a date', 'es', 'UTC')).toBe('');
  });
});

describe('formatShortDay (the list: the day without the year when it is this year)', () => {
  const now = new Date('2026-10-20T12:00:00.000Z');

  it('writes the day and month for a day of this year, and adds the year otherwise', () => {
    expect(formatShortDay(at, 'es', now, 'UTC')).toBe('12 oct');
    expect(formatShortDay(at, 'en', now, 'UTC')).toBe('Oct 12');
    expect(formatShortDay('2025-12-30T10:00:00.000Z', 'es', now, 'UTC')).toBe('30 dic 2025');
  });

  it('writes nothing for a value that is not a date', () => {
    expect(formatShortDay('nope', 'es', now, 'UTC')).toBe('');
  });

  it('writes the time of a chat bubble alone, on the clock of each language', () => {
    expect(formatTime(at, 'es', 'UTC')).toBe('12:14');
    expect(formatTime(at, 'en', 'UTC')).toBe('12:14 PM');
    expect(formatTime('not a date', 'es')).toBe('');
  });
});

describe('formatWeekday (the day of a maintenance)', () => {
  it('writes the weekday with its date, in the time zone of the reader', () => {
    expect(formatWeekday('2027-01-03T01:00:00.000Z', 'es', 'America/Santiago')).toBe('sábado 2 de enero');
    expect(formatWeekday('2027-01-03T01:00:00.000Z', 'es', 'UTC')).toBe('domingo 3 de enero');
    expect(formatWeekday('2027-01-03T01:00:00.000Z', 'en', 'America/Santiago')).toBe('Saturday, January 2');
    expect(formatWeekday('nope', 'es')).toBe('');
  });
});
