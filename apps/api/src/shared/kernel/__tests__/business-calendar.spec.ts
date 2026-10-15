import { describe, expect, it, vi } from 'vitest';
import { BusinessCalendar, WEEKDAYS } from '../business-calendar.js';
import type { BusinessCalendarProps, LocalInterval } from '../business-calendar.js';

const MON_TO_FRI_9_TO_18 = { start: '09:00', end: '18:00' } as const;

function calendar(props: BusinessCalendarProps): BusinessCalendar {
  const created = BusinessCalendar.create(props);
  expect(created.isOk()).toBe(true);
  return created.unwrap();
}

function defaultIn(timeZone: string, holidays: readonly string[] = []): BusinessCalendar {
  const day = [MON_TO_FRI_9_TO_18];
  return calendar({ timeZone, weeklySchedule: { MONDAY: day, TUESDAY: day, WEDNESDAY: day, THURSDAY: day, FRIDAY: day }, holidays });
}

const at = (iso: string): Date => new Date(iso);
const allDay: readonly LocalInterval[] = [{ start: '00:00', end: '24:00' }];

describe('BusinessCalendar.create (ADR-0058 §2: IANA zone, weekly hours, holidays)', () => {
  it('keeps the zone, the schedule sorted by start and the holidays sorted without repeats', () => {
    const created = calendar({
      timeZone: 'America/Santiago',
      weeklySchedule: { MONDAY: [{ start: '14:00', end: '18:00' }, { start: '09:00', end: '13:00' }] },
      holidays: ['2026-12-25', '2026-09-18', '2026-12-25'],
    });
    expect(created.timeZone).toBe('America/Santiago');
    expect(created.weeklySchedule.MONDAY).toEqual([{ start: '09:00', end: '13:00' }, { start: '14:00', end: '18:00' }]);
    expect(created.weeklySchedule.SUNDAY).toEqual([]);
    expect(created.holidays).toEqual(['2026-09-18', '2026-12-25']);
  });

  it('accepts intervals that touch (one ends when the next starts) and a day that ends at 24:00', () => {
    const created = BusinessCalendar.create({
      timeZone: 'UTC',
      weeklySchedule: { MONDAY: [{ start: '09:00', end: '12:00' }, { start: '12:00', end: '24:00' }] },
    });
    expect(created.isOk()).toBe(true);
  });

  it.each<[string, BusinessCalendarProps, string]>([
    ['an unknown zone', { timeZone: 'Mars/Olympus_Mons', weeklySchedule: { MONDAY: [MON_TO_FRI_9_TO_18] } }, 'UNKNOWN_TIME_ZONE'],
    ['an empty zone', { timeZone: '', weeklySchedule: { MONDAY: [MON_TO_FRI_9_TO_18] } }, 'UNKNOWN_TIME_ZONE'],
    ['a time without two hour digits', { timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '9:00', end: '18:00' }] } }, 'INVALID_TIME'],
    ['a minute out of range', { timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '09:00', end: '18:60' }] } }, 'INVALID_TIME'],
    ['an hour out of range', { timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '09:00', end: '24:30' }] } }, 'INVALID_TIME'],
    ['a start at 24:00', { timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '24:00', end: '24:00' }] } }, 'INVALID_TIME'],
    ['an interval that crosses midnight', { timeZone: 'UTC', weeklySchedule: { FRIDAY: [{ start: '22:00', end: '02:00' }] } }, 'EMPTY_INTERVAL'],
    ['an interval with no length', { timeZone: 'UTC', weeklySchedule: { FRIDAY: [{ start: '10:00', end: '10:00' }] } }, 'EMPTY_INTERVAL'],
    [
      'overlapping intervals',
      { timeZone: 'UTC', weeklySchedule: { MONDAY: [{ start: '09:00', end: '13:00' }, { start: '12:00', end: '18:00' }] } },
      'OVERLAPPING_INTERVALS',
    ],
    ['a holiday that is not a date', { timeZone: 'UTC', weeklySchedule: { MONDAY: [MON_TO_FRI_9_TO_18] }, holidays: ['2026-02-30'] }, 'INVALID_HOLIDAY'],
    ['a holiday in another format', { timeZone: 'UTC', weeklySchedule: { MONDAY: [MON_TO_FRI_9_TO_18] }, holidays: ['2026-2-3'] }, 'INVALID_HOLIDAY'],
    ['a week with no opening hours (a clock could never run)', { timeZone: 'UTC', weeklySchedule: {} }, 'NO_OPENING_HOURS'],
    ['a week whose days are all empty', { timeZone: 'UTC', weeklySchedule: { MONDAY: [], SUNDAY: [] } }, 'NO_OPENING_HOURS'],
  ])('refuses %s', (_, props, problem) => {
    const created = BusinessCalendar.create(props);
    expect(created.isErr()).toBe(true);
    expect(created.unwrapErr()).toBe(problem);
  });

  it('has a default calendar: Monday to Friday 09:00 to 18:00, no holidays, in the zone the creator picks (ADR-0058 §8)', () => {
    const created = BusinessCalendar.defaultIn('America/Santiago');
    expect(created.isOk()).toBe(true);
    const value = created.unwrap();
    expect(value.timeZone).toBe('America/Santiago');
    expect(value.holidays).toEqual([]);
    for (const day of WEEKDAYS) {
      const expected = day === 'SATURDAY' || day === 'SUNDAY' ? [] : [{ start: '09:00', end: '18:00' }];
      expect(value.weeklySchedule[day]).toEqual(expected);
    }
  });

  it('refuses a default calendar in an unknown zone', () => {
    expect(BusinessCalendar.defaultIn('Nowhere/Land').unwrapErr()).toBe('UNKNOWN_TIME_ZONE');
  });
});

describe('addBusinessMinutes on the default calendar in America/Santiago (UTC-3 in October 2026)', () => {
  const santiago = defaultIn('America/Santiago');

  it.each([
    ['Thu 10:00 + 60 → Thu 11:00, inside hours', '2026-10-15T13:00:00.000Z', 60, '2026-10-15T14:00:00.000Z'],
    ['Thu 17:00 + 60 → Thu 18:00, due at the closing itself, not at the next opening', '2026-10-15T20:00:00.000Z', 60, '2026-10-15T21:00:00.000Z'],
    ['Thu 17:30 + 60 → Fri 09:30, the rest carries over the night', '2026-10-15T20:30:00.000Z', 60, '2026-10-16T12:30:00.000Z'],
    ['Thu 07:00 + 30 → Thu 09:30, counting starts at the opening', '2026-10-15T10:00:00.000Z', 30, '2026-10-15T12:30:00.000Z'],
    ['Thu 23:30 (already Fri in UTC) + 30 → Fri 09:30', '2026-10-16T02:30:00.000Z', 30, '2026-10-16T12:30:00.000Z'],
    ['Fri 17:00 + 120 → Mon 10:00, the weekend is skipped', '2026-10-16T20:00:00.000Z', 120, '2026-10-19T13:00:00.000Z'],
    ['Sat 12:00 + 60 → Mon 10:00', '2026-10-17T15:00:00.000Z', 60, '2026-10-19T13:00:00.000Z'],
    ['Thu 10:00 + 0 → Thu 10:00, an open instant is its own due instant', '2026-10-15T13:00:00.000Z', 0, '2026-10-15T13:00:00.000Z'],
    ['Thu 19:00 + 0 → Fri 09:00, zero minutes from a closed instant is the next opening', '2026-10-15T22:00:00.000Z', 0, '2026-10-16T12:00:00.000Z'],
    ['Thu 18:00 + 0 → Fri 09:00, the closing instant is already closed', '2026-10-15T21:00:00.000Z', 0, '2026-10-16T12:00:00.000Z'],
    ['Wed 14:00 + 45 h (LOW resolution) → next Wed 14:00, across a weekend', '2026-10-14T17:00:00.000Z', 45 * 60, '2026-10-21T17:00:00.000Z'],
    ['Mon 09:00 + 45 h → Fri 18:00, five full days', '2026-10-12T12:00:00.000Z', 45 * 60, '2026-10-16T21:00:00.000Z'],
    ['Thu 10:00:30.250 + 1 → Thu 10:01:30.250, seconds are kept', '2026-10-15T13:00:30.250Z', 1, '2026-10-15T13:01:30.250Z'],
  ])('%s', (_, from, minutes, due) => {
    expect(santiago.addBusinessMinutes(at(from), minutes).toISOString()).toBe(due);
  });
});

describe('addBusinessMinutes with holidays (full days in the calendar zone)', () => {
  const santiago = defaultIn('America/Santiago', ['2026-10-16']);

  it.each([
    ['Thu 17:30 + 60 → Mon 09:30, Friday is a holiday', '2026-10-15T20:30:00.000Z', 60, '2026-10-19T12:30:00.000Z'],
    ['Fri 10:00 (holiday) + 30 → Mon 09:30', '2026-10-16T13:00:00.000Z', 30, '2026-10-19T12:30:00.000Z'],
    ['Thu 22:30 local, already Fri 01:30 UTC, the holiday is the local date, + 30 → Mon 09:30', '2026-10-16T01:30:00.000Z', 30, '2026-10-19T12:30:00.000Z'],
  ])('%s', (_, from, minutes, due) => {
    expect(santiago.addBusinessMinutes(at(from), minutes).toISOString()).toBe(due);
  });

  it('skips a run of holidays longer than a week', () => {
    const days = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'];
    const holidays = defaultIn('America/Santiago', days);
    // Fri Dec 18 17:00 -03 + 120 → Fri Jan 1 is a weekday not marked: Jan 1 10:00 -03.
    expect(holidays.addBusinessMinutes(at('2026-12-18T20:00:00.000Z'), 120).toISOString()).toBe('2027-01-01T13:00:00.000Z');
  });
});

describe('addBusinessMinutes across offset changes (the IANA zone decides, ADR-0058 §2)', () => {
  it.each([
    [
      'Santiago, Fri Apr 3 17:00 -03 + 120 → Mon Apr 6 10:00 -04 (DST ends over the weekend)',
      'America/Santiago',
      '2026-04-03T20:00:00.000Z',
      120,
      '2026-04-06T14:00:00.000Z',
    ],
    [
      'Santiago, Fri Sep 4 17:00 -04 + 120 → Mon Sep 7 10:00 -03 (DST starts over the weekend)',
      'America/Santiago',
      '2026-09-04T21:00:00.000Z',
      120,
      '2026-09-07T13:00:00.000Z',
    ],
    ['Kolkata (+05:30), Mon 09:00 + 60 → Mon 10:00', 'Asia/Kolkata', '2026-10-12T03:30:00.000Z', 60, '2026-10-12T04:30:00.000Z'],
    ['Kolkata (+05:30), Fri 17:30 + 60 → Mon 09:30', 'Asia/Kolkata', '2026-10-16T12:00:00.000Z', 60, '2026-10-19T04:00:00.000Z'],
    ['St. John’s, Mon 09:00 -02:30 + 30 → Mon 09:30', 'America/St_Johns', '2026-10-12T11:30:00.000Z', 30, '2026-10-12T12:00:00.000Z'],
    [
      'St. John’s, Fri Oct 30 17:00 -02:30 + 120 → Mon Nov 2 10:00 -03:30 (DST ends on Sunday)',
      'America/St_Johns',
      '2026-10-30T19:30:00.000Z',
      120,
      '2026-11-02T13:30:00.000Z',
    ],
    [
      'New York, Fri Mar 6 17:00 EST + 120 → Mon Mar 9 10:00 EDT',
      'America/New_York',
      '2026-03-06T22:00:00.000Z',
      120,
      '2026-03-09T14:00:00.000Z',
    ],
  ])('%s', (_, zone, from, minutes, due) => {
    expect(defaultIn(zone).addBusinessMinutes(at(from), minutes).toISOString()).toBe(due);
  });
});

describe('intervals that touch a DST change in America/New_York (Mar 8 and Nov 1 2026 are Sundays)', () => {
  it('spring forward inside an interval: Sun 01:00–04:00 is two real hours, the clock runs from 01:00 EST to 04:00 EDT', () => {
    const ny = calendar({ timeZone: 'America/New_York', weeklySchedule: { SUNDAY: [{ start: '01:00', end: '04:00' }] } });
    expect(ny.businessMinutesBetween(at('2026-03-08T05:00:00Z'), at('2026-03-08T10:00:00Z'))).toBe(120);
    // 01:00 EST + 60 → 03:00 EDT (02:00 to 03:00 does not exist that night).
    expect(ny.addBusinessMinutes(at('2026-03-08T06:00:00Z'), 60).toISOString()).toBe('2026-03-08T07:00:00.000Z');
  });

  it('an opening that falls in the gap opens when the gap ends: Sun 02:30 does not exist, so the day opens at 03:00 EDT', () => {
    const ny = calendar({ timeZone: 'America/New_York', weeklySchedule: { SUNDAY: [{ start: '02:30', end: '05:00' }] } });
    expect(ny.nextOpening(at('2026-03-08T05:00:00Z')).toISOString()).toBe('2026-03-08T07:00:00.000Z');
    expect(ny.isOpenAt(at('2026-03-08T06:59:59.999Z'))).toBe(false);
    expect(ny.isOpenAt(at('2026-03-08T07:00:00Z'))).toBe(true);
    expect(ny.addBusinessMinutes(at('2026-03-08T05:00:00Z'), 120).toISOString()).toBe('2026-03-08T09:00:00.000Z');
  });

  it('an interval that lies entirely in the gap has no time that night, and the clock moves on to the next opening', () => {
    const ny = calendar({
      timeZone: 'America/New_York',
      weeklySchedule: { SUNDAY: [{ start: '02:00', end: '02:45' }], MONDAY: [{ start: '09:00', end: '10:00' }] },
    });
    expect(ny.businessMinutesBetween(at('2026-03-08T05:00:00Z'), at('2026-03-08T12:00:00Z'))).toBe(0);
    // Mon Mar 9 09:00 EDT + 30.
    expect(ny.addBusinessMinutes(at('2026-03-08T06:00:00Z'), 30).toISOString()).toBe('2026-03-09T13:30:00.000Z');
    // A week later the same interval exists again: Sun Mar 15 02:00 EDT.
    expect(ny.nextOpening(at('2026-03-09T14:00:00Z')).toISOString()).toBe('2026-03-15T06:00:00.000Z');
  });

  it('fall back inside an interval: Sun 01:00–02:00 holds the repeated hour, two real hours', () => {
    const ny = calendar({ timeZone: 'America/New_York', weeklySchedule: { SUNDAY: [{ start: '01:00', end: '02:00' }] } });
    expect(ny.businessMinutesBetween(at('2026-11-01T04:00:00Z'), at('2026-11-01T08:00:00Z'))).toBe(120);
    // 01:00 EDT + 90 → the second 01:30 (EST).
    expect(ny.addBusinessMinutes(at('2026-11-01T05:00:00Z'), 90).toISOString()).toBe('2026-11-01T06:30:00.000Z');
    expect(ny.isOpenAt(at('2026-11-01T06:30:00Z'))).toBe(true);
    expect(ny.isOpenAt(at('2026-11-01T07:00:00Z'))).toBe(false);
  });

  it('an ambiguous local time resolves to its first occurrence: Sun 01:30–01:45 counts once, on the EDT pass', () => {
    const ny = calendar({ timeZone: 'America/New_York', weeklySchedule: { SUNDAY: [{ start: '01:30', end: '01:45' }] } });
    expect(ny.isOpenAt(at('2026-11-01T05:35:00Z'))).toBe(true);
    expect(ny.isOpenAt(at('2026-11-01T06:35:00Z'))).toBe(false);
    expect(ny.businessMinutesBetween(at('2026-11-01T04:00:00Z'), at('2026-11-01T08:00:00Z'))).toBe(15);
  });

  it('a whole Sunday open is 23 hours in March and 25 hours in November', () => {
    const ny = calendar({ timeZone: 'America/New_York', weeklySchedule: { SUNDAY: allDay } });
    expect(ny.businessMinutesBetween(at('2026-03-08T05:00:00Z'), at('2026-03-09T04:00:00Z'))).toBe(23 * 60);
    expect(ny.businessMinutesBetween(at('2026-11-01T04:00:00Z'), at('2026-11-02T05:00:00Z'))).toBe(25 * 60);
  });
});

describe('southern-hemisphere DST in America/Santiago (changes at local midnight)', () => {
  const weekend = calendar({ timeZone: 'America/Santiago', weeklySchedule: { SATURDAY: allDay, SUNDAY: allDay } });

  it('Sat Apr 4 lasts 25 hours: midnight -03 to the next midnight -04', () => {
    const saturdayOnly = calendar({ timeZone: 'America/Santiago', weeklySchedule: { SATURDAY: allDay } });
    expect(saturdayOnly.businessMinutesBetween(at('2026-04-04T00:00:00Z'), at('2026-04-06T12:00:00Z'))).toBe(25 * 60);
    // The repeated 23:00 hour (-04) is still Saturday, so it is open.
    expect(saturdayOnly.isOpenAt(at('2026-04-05T03:30:00Z'))).toBe(true);
    expect(saturdayOnly.isOpenAt(at('2026-04-05T04:00:00Z'))).toBe(false);
  });

  it('Sun Sep 6 lasts 23 hours: 00:00 to 01:00 does not exist, the day opens at 01:00 -03', () => {
    const sundayOnly = calendar({ timeZone: 'America/Santiago', weeklySchedule: { SUNDAY: allDay } });
    expect(sundayOnly.businessMinutesBetween(at('2026-09-05T00:00:00Z'), at('2026-09-08T00:00:00Z'))).toBe(23 * 60);
    expect(sundayOnly.nextOpening(at('2026-09-05T12:00:00Z')).toISOString()).toBe('2026-09-06T04:00:00.000Z');
  });

  it('counts the whole weekend continuously across both changes', () => {
    expect(weekend.businessMinutesBetween(at('2026-04-04T03:00:00Z'), at('2026-04-06T04:00:00Z'))).toBe(49 * 60);
    expect(weekend.businessMinutesBetween(at('2026-09-05T04:00:00Z'), at('2026-09-07T03:00:00Z'))).toBe(47 * 60);
  });
});

describe('businessMinutesBetween on the default calendar in America/Santiago', () => {
  const santiago = defaultIn('America/Santiago');

  it.each([
    ['Thu 10:00 → Thu 11:00 is 60', '2026-10-15T13:00:00Z', '2026-10-15T14:00:00Z', 60],
    ['Thu 17:30 → Fri 09:30 is 60, the night does not count', '2026-10-15T20:30:00Z', '2026-10-16T12:30:00Z', 60],
    ['Fri 17:00 → Mon 10:00 is 120, the weekend does not count', '2026-10-16T20:00:00Z', '2026-10-19T13:00:00Z', 120],
    ['Sat 10:00 → Sun 20:00 is 0, both closed', '2026-10-17T13:00:00Z', '2026-10-18T23:00:00Z', 0],
    ['Mon 00:00 → next Mon 00:00 is 45 h, one full week', '2026-10-12T03:00:00Z', '2026-10-19T03:00:00Z', 45 * 60],
    ['Thu 10:00:00 → Thu 10:00:30 is half a minute', '2026-10-15T13:00:00Z', '2026-10-15T13:00:30Z', 0.5],
    ['an empty range is 0', '2026-10-15T13:00:00Z', '2026-10-15T13:00:00Z', 0],
    ['a reversed range is 0', '2026-10-15T14:00:00Z', '2026-10-15T13:00:00Z', 0],
  ])('%s', (_, from, to, minutes) => {
    expect(santiago.businessMinutesBetween(at(from), at(to))).toBe(minutes);
  });

  it('skips holidays', () => {
    const holidays = defaultIn('America/Santiago', ['2026-10-16']);
    expect(holidays.businessMinutesBetween(at('2026-10-15T20:30:00Z'), at('2026-10-19T12:30:00Z'))).toBe(60);
  });

  it('counts a whole year by days, not by minutes: 261 weekdays of 9 hours in 2026', () => {
    // 2026-01-01T00:00Z is Dec 31 2025 21:00 -03 and 2027-01-01T00:00Z is Dec 31 2026 21:00 -03: every weekday of 2026, whole.
    expect(santiago.businessMinutesBetween(at('2026-01-01T00:00:00Z'), at('2027-01-01T00:00:00Z'))).toBe(261 * 9 * 60);
  });
});

describe('isOpenAt and nextOpening', () => {
  const kolkata = defaultIn('Asia/Kolkata');

  it.each([
    ['Mon 08:59 IST is closed', '2026-10-12T03:29:00Z', false],
    ['Mon 09:00 IST is open (the opening is inclusive)', '2026-10-12T03:30:00Z', true],
    ['Mon 17:59 IST is open', '2026-10-12T12:29:00Z', true],
    ['Mon 18:00 IST is closed (the closing is exclusive)', '2026-10-12T12:30:00Z', false],
    ['Sat 12:00 IST is closed', '2026-10-17T06:30:00Z', false],
  ])('%s', (_, instant, open) => {
    expect(kolkata.isOpenAt(at(instant))).toBe(open);
  });

  it('the next opening of an open instant is the instant itself', () => {
    expect(kolkata.nextOpening(at('2026-10-12T05:00:00Z')).toISOString()).toBe('2026-10-12T05:00:00.000Z');
  });

  it('the next opening of a Saturday is Monday 09:00 IST', () => {
    expect(kolkata.nextOpening(at('2026-10-17T06:30:00Z')).toISOString()).toBe('2026-10-19T03:30:00.000Z');
  });
});

describe('programming errors are thrown, not returned (ADR-0014: targets are validated minutes)', () => {
  const santiago = defaultIn('America/Santiago');

  it.each([[-1], [1.5], [Number.NaN], [Number.POSITIVE_INFINITY]])('addBusinessMinutes refuses %s minutes', (minutes) => {
    expect(() => santiago.addBusinessMinutes(at('2026-10-15T13:00:00Z'), minutes)).toThrow(RangeError);
  });

  it('refuses an invalid date', () => {
    expect(() => santiago.isOpenAt(new Date(Number.NaN))).toThrow(RangeError);
    expect(() => santiago.businessMinutesBetween(new Date(Number.NaN), at('2026-10-15T13:00:00Z'))).toThrow(RangeError);
  });
});

describe('consistency: businessMinutesBetween(from, addBusinessMinutes(from, m)) === m', () => {
  const calendars: readonly [string, BusinessCalendar][] = [
    ['Santiago default with holidays', defaultIn('America/Santiago', ['2026-04-03', '2026-09-18', '2026-09-19'])],
    ['New York default', defaultIn('America/New_York')],
    ['St. John’s default', defaultIn('America/St_Johns')],
    ['Kolkata default', defaultIn('Asia/Kolkata')],
    [
      'New York nights and weekends touching the changes',
      calendar({
        timeZone: 'America/New_York',
        weeklySchedule: { SATURDAY: allDay, SUNDAY: [{ start: '00:30', end: '02:15' }, { start: '02:45', end: '03:30' }], WEDNESDAY: [{ start: '22:00', end: '24:00' }] },
      }),
    ],
    ['Santiago weekends at the midnight changes', calendar({ timeZone: 'America/Santiago', weeklySchedule: { SATURDAY: allDay, SUNDAY: [{ start: '00:00', end: '02:00' }] } })],
  ];
  const minutes = [0, 1, 59, 540, 541, 1500, 2700, 10_000];
  // Every 7 h 17 min through two windows that hold the 2026 changes of both hemispheres.
  const step = (7 * 60 + 17) * 60_000;
  const froms = [
    ...Array.from({ length: 40 }, (_, i) => new Date(Date.parse('2026-03-01T00:00:00Z') + i * step)),
    ...Array.from({ length: 40 }, (_, i) => new Date(Date.parse('2026-08-30T00:00:00Z') + i * step)),
    ...Array.from({ length: 40 }, (_, i) => new Date(Date.parse('2026-10-25T00:00:00Z') + i * step)),
  ];

  it.each(calendars)('%s', (_, subject) => {
    for (const from of froms) {
      let previous = -Infinity;
      for (const m of minutes) {
        const due = subject.addBusinessMinutes(from, m);
        expect(subject.businessMinutesBetween(from, due), `${from.toISOString()} + ${m}`).toBe(m);
        expect(due.getTime()).toBeGreaterThanOrEqual(from.getTime());
        expect(due.getTime()).toBeGreaterThanOrEqual(previous);
        previous = due.getTime();
        if (m > 0) expect(subject.isOpenAt(new Date(due.getTime() - 1)), `just before ${due.toISOString()}`).toBe(true);
      }
    }
  });
});

describe('businessMinutesBetween over far-apart dates (bounded: whole weeks are counted, not walked)', () => {
  const calendars: readonly [string, BusinessCalendar][] = [
    ['Santiago default with holidays', defaultIn('America/Santiago', ['2026-04-03', '2026-09-18', '2026-09-19', '2031-12-25', '2040-01-01'])],
    ['New York default', defaultIn('America/New_York')],
    [
      'New York nights and weekends touching the changes',
      calendar({
        timeZone: 'America/New_York',
        weeklySchedule: { SATURDAY: allDay, SUNDAY: [{ start: '00:30', end: '02:15' }, { start: '02:45', end: '03:30' }], WEDNESDAY: [{ start: '22:00', end: '24:00' }] },
      }),
    ],
    ['Santiago weekends at the midnight changes', calendar({ timeZone: 'America/Santiago', weeklySchedule: { SATURDAY: allDay, SUNDAY: [{ start: '00:00', end: '02:00' }] } })],
    ['Kolkata default', defaultIn('Asia/Kolkata')],
  ];

  // A chunk of 9 days or less is always walked day by day, so the sum of chunks is a reference the long path must match to the millisecond.
  function byShortChunks(subject: BusinessCalendar, from: Date, to: Date): number {
    const chunk = 9 * 86_400_000 + 7 * 60_000;
    let total = 0;
    for (let start = from.getTime(); start < to.getTime(); start += chunk) {
      total += subject.businessMinutesBetween(new Date(start), new Date(Math.min(start + chunk, to.getTime())));
    }
    return total;
  }

  it.each(calendars)('%s: a long span equals the sum of its short chunks, across years of offset changes and holidays', (_, subject) => {
    const starts = ['2025-12-29T13:17:00Z', '2026-03-07T05:31:00Z', '2026-09-05T23:59:00Z', '2026-11-01T06:00:00Z'];
    const lengths = [23, 61, 400, 2200];
    for (const start of starts) {
      for (const days of lengths) {
        const from = at(start);
        const to = new Date(from.getTime() + days * 86_400_000 + 3 * 60_000);
        expect(subject.businessMinutesBetween(from, to), `${start} + ${days} days`).toBe(byShortChunks(subject, from, to));
      }
    }
  });

  it('a century apart costs a bounded number of zone lookups, not one walk per day', () => {
    const santiago = defaultIn('America/Santiago', ['2030-09-18']);
    const from = at('2026-10-15T13:00:00Z');
    const to = at('2126-10-15T13:00:00Z');
    santiago.businessMinutesBetween(from, to); // warms the per-year offset changes of the zone
    const formatToParts = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    try {
      const startedAt = performance.now();
      const minutes = santiago.businessMinutesBetween(from, to);
      const elapsed = performance.now() - startedAt;
      expect(minutes).toBeGreaterThan(100 * 2000 * 60);
      // A day-by-day walk asks the zone about five times per day (over 200 000 times a century); counting weeks asks it about fifty times per offset
      // change (two a year in Santiago) and a few times per holiday.
      expect(formatToParts.mock.calls.length).toBeLessThan(15_000);
      expect(elapsed).toBeLessThan(500);
    } finally {
      formatToParts.mockRestore();
    }
  });
});
