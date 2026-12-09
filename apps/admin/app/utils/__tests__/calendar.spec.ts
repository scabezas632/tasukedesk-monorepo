import { describe, expect, it } from 'vitest';
import { addDays, addMonths, endOfWeek, isDay, monthOf, monthWeeks, pickDay, rangePosition, startOfWeek } from '../calendar';

describe('the days of the calendar', () => {
  it('knows a calendar day written as YYYY-MM-DD, and nothing else', () => {
    expect(isDay('2026-12-09')).toBe(true);
    expect(isDay('2024-02-29')).toBe(true);
    expect(isDay('2026-02-29')).toBe(false);
    expect(isDay('2026-2-1')).toBe(false);
    expect(isDay('')).toBe(false);
  });

  it('moves by days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-09', 7)).toBe('2026-12-16');
  });

  it('moves by months keeping the day of the month, or the last one of a shorter month', () => {
    expect(addMonths('2026-12-09', 1)).toBe('2027-01-09');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
  });

  it('gives the month of a day and the Monday and Sunday of its week', () => {
    expect(monthOf('2026-12-09')).toBe('2026-12');
    expect(startOfWeek('2026-12-09')).toBe('2026-12-07');
    expect(endOfWeek('2026-12-09')).toBe('2026-12-13');
    expect(startOfWeek('2026-12-07')).toBe('2026-12-07');
    expect(endOfWeek('2026-12-13')).toBe('2026-12-13');
  });

  it('lays a month out in weeks from Monday to Sunday, with no day where the month has none', () => {
    const december = monthWeeks('2026-12');
    expect(december).toHaveLength(5);
    expect(december[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(december[4]).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null, null, null]);
    expect(monthWeeks('2026-06')[0]?.[0]).toBe('2026-06-01');
    expect(monthWeeks('2026-02').flat().filter((day) => day !== null)).toHaveLength(28);
  });
});

describe('picking a range of days, the end optional', () => {
  it('takes the first day picked as the start, with no end', () => {
    expect(pickDay({}, '2026-12-01')).toEqual({ start: '2026-12-01' });
  });

  it('takes a day on or after the start as the end: the same day is a range of one day', () => {
    expect(pickDay({ start: '2026-12-01' }, '2026-12-09')).toEqual({ start: '2026-12-01', end: '2026-12-09' });
    expect(pickDay({ start: '2026-12-01' }, '2026-12-01')).toEqual({ start: '2026-12-01', end: '2026-12-01' });
  });

  it('starts again from a day before the start, which never makes a range that ends before it starts', () => {
    expect(pickDay({ start: '2026-12-09' }, '2026-12-01')).toEqual({ start: '2026-12-01' });
  });

  it('starts a new range from a day picked when the range already has both ends', () => {
    expect(pickDay({ start: '2026-12-01', end: '2026-12-09' }, '2026-12-05')).toEqual({ start: '2026-12-05' });
  });

  it('completes a range that had only its end with a day on or before it, and starts again after it', () => {
    expect(pickDay({ end: '2026-11-30' }, '2026-11-01')).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(pickDay({ end: '2026-11-30' }, '2026-12-01')).toEqual({ start: '2026-12-01' });
  });

  it('tells where a day lies in a range', () => {
    const range = { start: '2026-12-01', end: '2026-12-09' };
    expect(rangePosition(range, '2026-12-01')).toBe('start');
    expect(rangePosition(range, '2026-12-05')).toBe('inside');
    expect(rangePosition(range, '2026-12-09')).toBe('end');
    expect(rangePosition(range, '2026-12-10')).toBeUndefined();
    expect(rangePosition({ start: '2026-12-01', end: '2026-12-01' }, '2026-12-01')).toBe('single');
    expect(rangePosition({ start: '2026-12-01' }, '2026-12-01')).toBe('start');
    expect(rangePosition({ start: '2026-12-01' }, '2026-12-20')).toBeUndefined();
    expect(rangePosition({ end: '2026-11-30' }, '2026-11-30')).toBe('end');
  });
});
