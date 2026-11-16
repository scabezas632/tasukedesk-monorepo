import { describe, expect, it } from 'vitest';
import type { TicketStatusMark } from '../ports/ticket-status-fact.store.js';
import { computeTimeInStatusMetrics } from '../time-in-status-metrics.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const STATUS_A = '00000000-0000-7000-8000-0000000000b1';
const STATUS_B = '00000000-0000-7000-8000-0000000000b2';
const STATUS_WAITING = '00000000-0000-7000-8000-0000000000b3';
const STATUS_CLOSED = '00000000-0000-7000-8000-0000000000b4';
const HOUR = 3600;

/** 2026-10-05 is a Monday; the calendars below are in UTC. */
const MONDAY = new Date('2026-10-05T00:00:00.000Z');
const at = (hours: number): Date => new Date(MONDAY.getTime() + hours * 3_600_000);

const ALL_DAY = [{ start: '00:00', end: '24:00' }];
const EVERY_MINUTE = BusinessCalendar.create({
  timeZone: 'UTC',
  weeklySchedule: { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY },
}).unwrap();
const OFFICE_09_17 = BusinessCalendar.create({
  timeZone: 'UTC',
  weeklySchedule: Object.fromEntries(['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((day) => [day, [{ start: '09:00', end: '17:00' }]])),
}).unwrap();
const DEFAULT_CALENDAR = BusinessCalendar.defaultIn('UTC').unwrap();

const status = (version: number, hours: number, statusId: string, statusCategory: StatusCategory | null, productId = PRODUCT): TicketStatusMark => ({
  version,
  at: at(hours),
  kind: 'STATUS',
  productId,
  statusId,
  statusCategory,
  final: false,
});
const discarded = (version: number, hours: number): TicketStatusMark => ({ version, at: at(hours), kind: 'DISCARDED', productId: null, statusId: null, statusCategory: null, final: false });
const triage = (version: number, hours: number): TicketStatusMark => ({ version, at: at(hours), kind: 'TRIAGE', productId: null, statusId: null, statusCategory: null, final: false });

let tickets = 0;
const fact = (marks: readonly TicketStatusMark[]) => {
  tickets += 1;
  return { ticketId: `00000000-0000-7000-8000-0000000001${tickets.toString(16).padStart(2, '0')}`, productId: PRODUCT, marks };
};

const clock = new FakeClock(at(1000));
const compute = (facts: readonly ReturnType<typeof fact>[], from: Date, to: Date, calendar = EVERY_MINUTE, productId = PRODUCT, now = clock.now()) =>
  computeTimeInStatusMetrics(facts, productId, from, to, now, calendar);

describe('computeTimeInStatusMetrics (ADR-0114 §4)', () => {
  it('answers no categories without facts', () => {
    expect(compute([], at(0), at(100))).toEqual({ categories: [] });
  });

  it('adds up per category and per status, with the number of tickets and the average per ticket, in both units', () => {
    const first = fact([status(1, 0, STATUS_A, StatusCategory.OPEN), status(2, 2, STATUS_B, StatusCategory.OPEN), status(3, 3, STATUS_CLOSED, StatusCategory.CLOSED)]);
    const second = fact([status(1, 10, STATUS_A, StatusCategory.OPEN), status(2, 14, STATUS_CLOSED, StatusCategory.CLOSED)]);
    expect(compute([first, second], at(0), at(100))).toEqual({
      categories: [
        {
          category: StatusCategory.OPEN,
          ticketCount: 2,
          totalSeconds: 7 * HOUR,
          averageSeconds: 3.5 * HOUR,
          totalBusinessSeconds: 7 * HOUR,
          averageBusinessSeconds: 3.5 * HOUR,
          statuses: [
            { statusId: STATUS_A, ticketCount: 2, totalSeconds: 6 * HOUR, averageSeconds: 3 * HOUR, totalBusinessSeconds: 6 * HOUR, averageBusinessSeconds: 3 * HOUR },
            { statusId: STATUS_B, ticketCount: 1, totalSeconds: HOUR, averageSeconds: HOUR, totalBusinessSeconds: HOUR, averageBusinessSeconds: HOUR },
          ],
        },
      ],
    });
  });

  it('lists the categories in the order a ticket lives through them and counts a ticket once per category and once per status', () => {
    const result = compute(
      [fact([status(1, 0, STATUS_WAITING, StatusCategory.WAITING_CUSTOMER), status(2, 1, STATUS_A, StatusCategory.OPEN), status(3, 2, STATUS_B, StatusCategory.OPEN), status(4, 3, STATUS_A, StatusCategory.OPEN), status(5, 5, STATUS_CLOSED, StatusCategory.CLOSED)])],
      at(0),
      at(100),
    );
    expect(result.categories.map((category) => [category.category, category.ticketCount, category.totalSeconds])).toEqual([
      [StatusCategory.OPEN, 1, 4 * HOUR],
      [StatusCategory.WAITING_CUSTOMER, 1, HOUR],
    ]);
    expect(result.categories[0]?.statuses.map((entry) => [entry.statusId, entry.ticketCount, entry.totalSeconds])).toEqual([
      [STATUS_A, 1, 3 * HOUR],
      [STATUS_B, 1, HOUR],
    ]);
  });

  describe('period clipping (decision 6)', () => {
    it('counts only the part of an interval inside the period', () => {
      const interval = fact([status(1, 10, STATUS_A, StatusCategory.OPEN), status(2, 58, STATUS_CLOSED, StatusCategory.CLOSED)]);
      expect(compute([interval], at(24), at(100)).categories[0]?.totalSeconds).toBe(34 * HOUR);
      expect(compute([interval], at(0), at(20)).categories[0]?.totalSeconds).toBe(10 * HOUR);
    });

    it('runs an open interval to now when the period ends after it, and to the end of a period that ends before it', () => {
      const open = fact([status(1, 995, STATUS_A, StatusCategory.OPEN)]);
      expect(compute([open], at(0), at(2000)).categories[0]?.totalSeconds).toBe(5 * HOUR);
      expect(compute([open], at(0), at(998)).categories[0]?.totalSeconds).toBe(3 * HOUR);
    });

    it('does not count an interval outside the period, nor its ticket, but counts the ones that overlap', () => {
      const before = fact([status(1, 0, STATUS_A, StatusCategory.OPEN), status(2, 5, STATUS_CLOSED, StatusCategory.CLOSED)]);
      const inside = fact([status(1, 20, STATUS_A, StatusCategory.OPEN), status(2, 22, STATUS_CLOSED, StatusCategory.CLOSED)]);
      const result = compute([before, inside], at(10), at(30));
      expect(result.categories[0]).toMatchObject({ ticketCount: 1, totalSeconds: 2 * HOUR });
    });

    it('contributes nothing for an open interval entered after the end of a past period', () => {
      expect(compute([fact([status(1, 50, STATUS_A, StatusCategory.OPEN)])], at(0), at(40)).categories).toEqual([]);
    });

    it('contributes nothing for the time after now, even in a period that reaches the future', () => {
      expect(compute([fact([status(1, 1005, STATUS_A, StatusCategory.OPEN)])], at(0), at(2000)).categories).toEqual([]);
    });

    it('counts a ticket only with a positive clipped overlap: an interval that touches the period start or has no length is not counted', () => {
      const touching = fact([status(1, 0, STATUS_A, StatusCategory.OPEN), status(2, 10, STATUS_B, StatusCategory.OPEN), status(3, 10, STATUS_CLOSED, StatusCategory.CLOSED)]);
      const result = compute([touching], at(10), at(30));
      expect(result.categories).toEqual([]);
      expect(compute([touching], at(9), at(30)).categories[0]).toMatchObject({ ticketCount: 1, totalSeconds: HOUR });
    });
  });

  describe('whole seconds and averages', () => {
    it('floors every interval to whole seconds before adding them up', () => {
      const marks = [
        { ...status(1, 0, STATUS_A, StatusCategory.OPEN), at: new Date(at(0).getTime()) },
        { ...status(2, 0, STATUS_B, StatusCategory.OPEN), at: new Date(at(0).getTime() + 1500) },
        { ...status(3, 0, STATUS_A, StatusCategory.OPEN), at: new Date(at(0).getTime() + 4000) },
        { ...status(4, 0, STATUS_CLOSED, StatusCategory.CLOSED), at: new Date(at(0).getTime() + 5500) },
      ];
      const [open] = compute([fact(marks)], at(0), at(1)).categories;
      // 1.5 s + 2.5 s + 1.5 s is 5.5 s in all, but each interval counts its whole seconds: 1 + 2 + 1.
      expect(open?.totalSeconds).toBe(4);
      expect(open?.statuses.map((entry) => [entry.statusId, entry.totalSeconds])).toEqual([
        [STATUS_A, 2],
        [STATUS_B, 2],
      ]);
    });

    it('floors the average per ticket', () => {
      const facts = [
        fact([status(1, 0, STATUS_A, StatusCategory.OPEN), status(2, 1, STATUS_CLOSED, StatusCategory.CLOSED)]),
        fact([status(1, 0, STATUS_A, StatusCategory.OPEN), status(2, 1, STATUS_CLOSED, StatusCategory.CLOSED)]),
        fact([status(1, 0, STATUS_A, StatusCategory.OPEN), status(2, 1, STATUS_CLOSED, StatusCategory.CLOSED)]),
        fact([status(1, 0, STATUS_A, StatusCategory.OPEN), { ...status(2, 0, STATUS_CLOSED, StatusCategory.CLOSED), at: new Date(at(0).getTime() + 1000) }]),
      ];
      expect(compute(facts, at(0), at(10)).categories[0]).toMatchObject({ ticketCount: 4, totalSeconds: 3 * HOUR + 1, averageSeconds: Math.floor((3 * HOUR + 1) / 4) });
    });
  });

  describe('exclusions (decisions 8 and 11)', () => {
    it('never sums triage, discarded, CLOSED, unknown-category or other-product time', () => {
      const marks = [
        triage(1, 0),
        status(2, 2, STATUS_A, StatusCategory.OPEN),
        discarded(3, 3),
        status(4, 8, STATUS_B, null),
        status(5, 9, STATUS_CLOSED, StatusCategory.CLOSED),
        status(6, 19, STATUS_WAITING, StatusCategory.WAITING_CUSTOMER, OTHER_PRODUCT),
      ];
      const result = compute([fact(marks)], at(0), at(100));
      expect(result.categories).toEqual([
        expect.objectContaining({ category: StatusCategory.OPEN, ticketCount: 1, totalSeconds: HOUR, statuses: [expect.objectContaining({ statusId: STATUS_A, totalSeconds: HOUR })] }),
      ]);
      expect(compute([fact(marks)], at(0), at(100), EVERY_MINUTE, OTHER_PRODUCT, at(30)).categories).toEqual([
        expect.objectContaining({ category: StatusCategory.WAITING_CUSTOMER, totalSeconds: 11 * HOUR }),
      ]);
    });

    it('carries no CLOSED row and no time for a ticket that entered CLOSED before the period and stayed', () => {
      const closed = fact([status(1, 0, STATUS_A, StatusCategory.OPEN), status(2, 5, STATUS_CLOSED, StatusCategory.CLOSED)]);
      expect(compute([closed], at(10), at(100)).categories).toEqual([]);
    });

    it('resumes counting from a reopen after CLOSED and counts nothing in between', () => {
      const reopened = fact([status(1, 0, STATUS_A, StatusCategory.OPEN), status(2, 24, STATUS_CLOSED, StatusCategory.CLOSED), status(3, 120, STATUS_B, StatusCategory.OPEN)]);
      const result = compute([reopened], at(0), at(144), EVERY_MINUTE, PRODUCT, at(130));
      expect(result.categories[0]?.statuses.map((entry) => [entry.statusId, entry.totalSeconds])).toEqual([
        [STATUS_A, 24 * HOUR],
        [STATUS_B, 10 * HOUR],
      ]);
    });
  });

  describe('business hours (decisions 4 and 13)', () => {
    it('counts only the open hours of the calendar, next to the wall-clock time', () => {
      // 2026-10-02 (Friday) 16:00 to Monday 10:00 is 66 hours; the calendar is open 09:00-17:00 on weekdays: 1 h on Friday and 1 h on Monday.
      const weekend = fact([
        { ...status(1, 0, STATUS_A, StatusCategory.OPEN), at: new Date('2026-10-02T16:00:00.000Z') },
        { ...status(2, 0, STATUS_CLOSED, StatusCategory.CLOSED), at: new Date('2026-10-05T10:00:00.000Z') },
      ]);
      const [open] = compute([weekend], at(-100), at(100), OFFICE_09_17).categories;
      expect(open).toMatchObject({ totalSeconds: 66 * HOUR, totalBusinessSeconds: 2 * HOUR, averageBusinessSeconds: 2 * HOUR });
    });

    it('answers business hours with the default calendar of a product whose SLA is off', () => {
      const morning = fact([status(1, 8, STATUS_A, StatusCategory.OPEN), status(2, 12, STATUS_CLOSED, StatusCategory.CLOSED)]);
      expect(compute([morning], at(0), at(100), DEFAULT_CALENDAR).categories[0]).toMatchObject({ totalSeconds: 4 * HOUR, totalBusinessSeconds: 3 * HOUR });
    });

    it('changes business hours with the calendar and never the wall-clock time', () => {
      const morning = fact([status(1, 8, STATUS_A, StatusCategory.OPEN), status(2, 12, STATUS_CLOSED, StatusCategory.CLOSED)]);
      const withDefault = compute([morning], at(0), at(100), DEFAULT_CALENDAR).categories[0];
      const withOffice = compute([morning], at(0), at(100), OFFICE_09_17).categories[0];
      expect(withOffice?.totalSeconds).toBe(withDefault?.totalSeconds);
      expect(withOffice?.totalBusinessSeconds).toBe(3 * HOUR);
      const allDay = compute([morning], at(0), at(100), EVERY_MINUTE).categories[0];
      expect(allDay?.totalBusinessSeconds).toBe(4 * HOUR);
    });

    it('measures the business time of the clipped interval, and gives zero for time with the calendar closed', () => {
      const night = fact([status(1, 1, STATUS_A, StatusCategory.OPEN), status(2, 5, STATUS_CLOSED, StatusCategory.CLOSED)]);
      expect(compute([night], at(0), at(100), DEFAULT_CALENDAR).categories[0]).toMatchObject({ totalSeconds: 4 * HOUR, totalBusinessSeconds: 0, averageBusinessSeconds: 0 });
      const shift = fact([status(1, 5, STATUS_A, StatusCategory.OPEN), status(2, 14, STATUS_CLOSED, StatusCategory.CLOSED)]);
      expect(compute([shift], at(7), at(12), DEFAULT_CALENDAR).categories[0]).toMatchObject({ totalSeconds: 5 * HOUR, totalBusinessSeconds: 3 * HOUR });
    });

    it('floors the business seconds of an interval that does not start on a whole second', () => {
      const marks = [{ ...status(1, 9, STATUS_A, StatusCategory.OPEN), at: new Date(at(9).getTime() + 250) }, { ...status(2, 9, STATUS_CLOSED, StatusCategory.CLOSED), at: new Date(at(9).getTime() + 2750) }];
      expect(compute([fact(marks)], at(0), at(100), DEFAULT_CALENDAR).categories[0]).toMatchObject({ totalSeconds: 2, totalBusinessSeconds: 2 });
    });
  });
});
