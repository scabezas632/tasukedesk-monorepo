import { describe, expect, it } from 'vitest';
import { answerDayOf, extendedDayOf, isRequestDay, reminderDaysOf } from '../deadline.js';

describe('the deadlines of a request about personal data (ADR-0191 §1)', () => {
  it.each([
    ['2027-03-10', '2027-04-09'], // 30 days, less than the month of March
    ['2027-04-10', '2027-05-10'], // the same day either way
    ['2027-01-31', '2027-02-28'], // one month, less than 30 days
    ['2028-01-31', '2028-02-29'],
    ['2027-02-10', '2027-03-10'],
    ['2027-12-15', '2028-01-14'],
  ])('gives 30 days from %s, or one month when it is less: %s', (askedOn, dueOn) => {
    expect(answerDayOf('ERASURE', askedOn)).toBe(dueOn);
  });

  it.each([
    ['2027-03-10', '2027-03-12'], // Wednesday to Friday
    ['2027-03-11', '2027-03-15'], // Thursday to Monday
    ['2027-03-12', '2027-03-16'], // Friday to Tuesday
    ['2027-03-13', '2027-03-16'], // Saturday
    ['2027-03-14', '2027-03-16'], // Sunday
  ])('gives two working days to freeze, from %s to %s', (askedOn, dueOn) => {
    expect(answerDayOf('RESTRICTION', askedOn)).toBe(dueOn);
  });

  it('adds 30 days from the first deadline, not from the day it is extended', () => {
    expect(extendedDayOf('2027-04-09')).toBe('2027-05-09');
  });

  it('reminds seven days before, two days before, and on the day', () => {
    expect(reminderDaysOf('2027-04-09')).toEqual([
      { daysLeft: 7, day: '2027-04-02' },
      { daysLeft: 2, day: '2027-04-07' },
      { daysLeft: 0, day: '2027-04-09' },
    ]);
  });

  it.each([
    ['2027-03-10', true],
    ['2027-03-11', true], // already tomorrow for somebody ahead of UTC
    ['2027-03-12', false],
    ['2026-03-10', true],
    ['2026-03-09', false], // more than a year ago: a mistyped year
    ['2027-02-30', false],
    ['10/03/2027', false],
    ['', false],
  ])('takes %s as the day somebody asked: %s', (day, valid) => {
    expect(isRequestDay(day, new Date('2027-03-10T15:00:00.000Z'))).toBe(valid);
  });
});
