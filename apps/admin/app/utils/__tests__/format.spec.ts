import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatShortDate, plannerDate } from '../format';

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
