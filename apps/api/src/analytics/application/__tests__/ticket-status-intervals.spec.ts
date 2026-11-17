import { describe, expect, it } from 'vitest';
import type { TicketStatusMark } from '../ports/ticket-status-fact.store.js';
import { measuredBoundsOf, measuredIntervals, statusIntervalsOf } from '../ticket-status-intervals.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const STATUS_A = '00000000-0000-7000-8000-0000000000b1';
const STATUS_B = '00000000-0000-7000-8000-0000000000b2';
const STATUS_CLOSED = '00000000-0000-7000-8000-0000000000b3';
const ORIGIN = new Date('2026-10-01T00:00:00.000Z');
const NOW = at(100);
const HOUR = 3600;

function at(hours: number): Date {
  return new Date(ORIGIN.getTime() + hours * 3_600_000);
}

const status = (version: number, hours: number, statusId: string, statusCategory: StatusCategory | null, productId = PRODUCT): TicketStatusMark => ({
  version,
  at: at(hours),
  kind: 'STATUS',
  productId,
  statusId,
  statusCategory,
  final: false,
});
const triage = (version: number, hours: number): TicketStatusMark => ({ version, at: at(hours), kind: 'TRIAGE', productId: null, statusId: null, statusCategory: null, final: false });
const discarded = (version: number, hours: number, final = false): TicketStatusMark => ({ version, at: at(hours), kind: 'DISCARDED', productId: null, statusId: null, statusCategory: null, final });

const permutations = <T>(items: readonly T[]): T[][] =>
  items.length <= 1 ? [[...items]] : items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));

describe('statusIntervalsOf (ADR-0114 §1: each mark opens an interval that the next mark closes)', () => {
  it('opens an interval in the status of a ticket opened in a product, running until now', () => {
    expect(statusIntervalsOf([status(1, 10, STATUS_A, StatusCategory.NEW)], NOW)).toEqual([
      { kind: 'STATUS', productId: PRODUCT, statusId: STATUS_A, statusCategory: StatusCategory.NEW, enteredAt: at(10), exitedAt: null, seconds: 90 * HOUR },
    ]);
  });

  it('closes the interval of a status when the next status is entered, and keeps the new one open', () => {
    expect(statusIntervalsOf([status(1, 10, STATUS_A, StatusCategory.NEW), status(2, 12, STATUS_B, StatusCategory.OPEN)], NOW)).toEqual([
      { kind: 'STATUS', productId: PRODUCT, statusId: STATUS_A, statusCategory: StatusCategory.NEW, enteredAt: at(10), exitedAt: at(12), seconds: 2 * HOUR },
      { kind: 'STATUS', productId: PRODUCT, statusId: STATUS_B, statusCategory: StatusCategory.OPEN, enteredAt: at(12), exitedAt: null, seconds: 88 * HOUR },
    ]);
  });

  it('counts whole seconds, flooring the rest', () => {
    const [interval] = statusIntervalsOf([{ ...status(1, 10, STATUS_A, StatusCategory.NEW), at: new Date(at(10).getTime() + 999) }], new Date(at(10).getTime() + 2_999));
    expect(interval?.seconds).toBe(2);
  });

  it('treats a ticket opened in triage as a system interval without product, status or category', () => {
    expect(statusIntervalsOf([triage(1, 10)], NOW)).toEqual([
      { kind: 'TRIAGE', productId: null, statusId: null, statusCategory: null, enteredAt: at(10), exitedAt: null, seconds: 90 * HOUR },
    ]);
  });

  it('closes the triage interval when the ticket is triaged into a status', () => {
    expect(statusIntervalsOf([triage(1, 10), status(2, 12, STATUS_A, StatusCategory.NEW)], NOW)).toEqual([
      { kind: 'TRIAGE', productId: null, statusId: null, statusCategory: null, enteredAt: at(10), exitedAt: at(12), seconds: 2 * HOUR },
      { kind: 'STATUS', productId: PRODUCT, statusId: STATUS_A, statusCategory: StatusCategory.NEW, enteredAt: at(12), exitedAt: null, seconds: 88 * HOUR },
    ]);
  });

  it('keeps the interval of a status whose category is unknown, with its duration and a null category', () => {
    const [interval] = statusIntervalsOf([status(1, 10, STATUS_A, null), status(2, 11, STATUS_B, StatusCategory.OPEN)], NOW);
    expect(interval).toMatchObject({ kind: 'STATUS', statusId: STATUS_A, statusCategory: null, seconds: HOUR });
  });

  describe('discard and restore', () => {
    it('closes the open interval on a discard and keeps a DISCARDED interval that a restore closes, without reopening the earlier one', () => {
      const intervals = statusIntervalsOf([status(1, 10, STATUS_A, StatusCategory.OPEN), discarded(2, 11), status(3, 16, STATUS_B, StatusCategory.OPEN)], NOW);
      expect(intervals).toEqual([
        { kind: 'STATUS', productId: PRODUCT, statusId: STATUS_A, statusCategory: StatusCategory.OPEN, enteredAt: at(10), exitedAt: at(11), seconds: HOUR },
        { kind: 'DISCARDED', productId: null, statusId: null, statusCategory: null, enteredAt: at(11), exitedAt: at(16), seconds: 5 * HOUR },
        { kind: 'STATUS', productId: PRODUCT, statusId: STATUS_B, statusCategory: StatusCategory.OPEN, enteredAt: at(16), exitedAt: null, seconds: 84 * HOUR },
      ]);
    });

    it('leaves a discard that was never restored open and without duration: the measured time ended at the discard', () => {
      const intervals = statusIntervalsOf([status(1, 10, STATUS_A, StatusCategory.OPEN), discarded(2, 11)], NOW);
      expect(intervals[1]).toEqual({ kind: 'DISCARDED', productId: null, statusId: null, statusCategory: null, enteredAt: at(11), exitedAt: null, seconds: null });
    });

    it('keeps a MOVED discard final: no later mark ends it or adds an interval', () => {
      const intervals = statusIntervalsOf([status(1, 10, STATUS_A, StatusCategory.OPEN), discarded(2, 11, true), status(3, 16, STATUS_B, StatusCategory.OPEN)], NOW);
      expect(intervals).toEqual([
        { kind: 'STATUS', productId: PRODUCT, statusId: STATUS_A, statusCategory: StatusCategory.OPEN, enteredAt: at(10), exitedAt: at(11), seconds: HOUR },
        { kind: 'DISCARDED', productId: null, statusId: null, statusCategory: null, enteredAt: at(11), exitedAt: null, seconds: null },
      ]);
    });
  });

  describe('CLOSED ends the measured time (decision 11)', () => {
    it('keeps the CLOSED interval open and without duration', () => {
      const intervals = statusIntervalsOf([status(1, 10, STATUS_A, StatusCategory.OPEN), status(2, 12, STATUS_CLOSED, StatusCategory.CLOSED)], NOW);
      expect(intervals[0]).toMatchObject({ statusId: STATUS_A, seconds: 2 * HOUR });
      expect(intervals[1]).toEqual({ kind: 'STATUS', productId: PRODUCT, statusId: STATUS_CLOSED, statusCategory: StatusCategory.CLOSED, enteredAt: at(12), exitedAt: null, seconds: null });
    });

    it('shows when a CLOSED interval ended by a reopen exited, still without duration, and measures the reopened status from the reopen', () => {
      const intervals = statusIntervalsOf(
        [status(1, 10, STATUS_A, StatusCategory.OPEN), status(2, 12, STATUS_CLOSED, StatusCategory.CLOSED), status(3, 22, STATUS_B, StatusCategory.OPEN)],
        at(23),
      );
      expect(intervals.map((interval) => [interval.statusId, interval.exitedAt, interval.seconds])).toEqual([
        [STATUS_A, at(12), 2 * HOUR],
        [STATUS_CLOSED, at(22), null],
        [STATUS_B, null, HOUR],
      ]);
    });
  });

  describe('ordering (ADR-0114 §1: by aggregateVersion, never by instant or arrival)', () => {
    it('closes an interval at the instant of the next version even when that instant is earlier (clock skew), so it lasts zero', () => {
      const intervals = statusIntervalsOf([status(1, 12, STATUS_A, StatusCategory.NEW), status(2, 10, STATUS_B, StatusCategory.OPEN)], NOW);
      expect(intervals[0]).toMatchObject({ statusId: STATUS_A, enteredAt: at(12), exitedAt: at(12), seconds: 0 });
      expect(intervals[1]).toMatchObject({ statusId: STATUS_B, enteredAt: at(10), exitedAt: null });
    });

    it('never gives an open interval a negative duration when the clock is behind its entry', () => {
      const [interval] = statusIntervalsOf([status(1, 120, STATUS_A, StatusCategory.NEW)], NOW);
      expect(interval).toMatchObject({ exitedAt: null, seconds: 0 });
    });

    it('widens the previous interval over a version that has not arrived, and splits it when it does', () => {
      const first = status(1, 10, STATUS_A, StatusCategory.NEW);
      const third = status(3, 14, STATUS_B, StatusCategory.OPEN);
      const second = status(2, 12, STATUS_A, StatusCategory.NEW);
      expect(statusIntervalsOf([first, third], NOW).map((interval) => interval.seconds)).toEqual([4 * HOUR, 86 * HOUR]);
      expect(statusIntervalsOf([first, second, third], NOW).map((interval) => interval.seconds)).toEqual([2 * HOUR, 2 * HOUR, 86 * HOUR]);
    });

    it('does not treat a gap in versions as missing data', () => {
      expect(statusIntervalsOf([status(1, 10, STATUS_A, StatusCategory.NEW), status(4, 12, STATUS_B, StatusCategory.OPEN)], NOW).map((interval) => interval.seconds)).toEqual([
        2 * HOUR,
        88 * HOUR,
      ]);
    });

    it('gives the same intervals for every delivery order of the marks', () => {
      const marks = [
        triage(1, 10),
        status(2, 11, STATUS_A, StatusCategory.OPEN),
        discarded(3, 13),
        status(4, 14, STATUS_CLOSED, StatusCategory.CLOSED),
      ];
      const expected = statusIntervalsOf(marks, NOW);
      expect(expected).toHaveLength(4);
      const orders = permutations(marks);
      expect(orders).toHaveLength(24);
      for (const order of orders) expect(statusIntervalsOf(order, NOW)).toEqual(expected);
    });

    it('does not reorder or change the marks it is given', () => {
      const marks = [status(2, 12, STATUS_B, StatusCategory.OPEN), status(1, 10, STATUS_A, StatusCategory.NEW)];
      statusIntervalsOf(marks, NOW);
      expect(marks.map((mark) => mark.version)).toEqual([2, 1]);
    });
  });

  it('answers no intervals for no marks', () => {
    expect(statusIntervalsOf([status(1, 10, STATUS_A, StatusCategory.NEW)], NOW)).toHaveLength(1);
    expect(statusIntervalsOf([], NOW)).toEqual([]);
  });
});

describe('measuredIntervals (the only intervals any total sums)', () => {
  const measured = (marks: readonly TicketStatusMark[], productId = PRODUCT, now = NOW) => measuredIntervals(statusIntervalsOf(marks, now), productId, now);

  it('keeps product status intervals with a category, an open one running until now', () => {
    expect(measured([status(1, 10, STATUS_A, StatusCategory.NEW), status(2, 12, STATUS_B, StatusCategory.OPEN)])).toEqual([
      { statusId: STATUS_A, statusCategory: StatusCategory.NEW, start: at(10), end: at(12) },
      { statusId: STATUS_B, statusCategory: StatusCategory.OPEN, start: at(12), end: NOW },
    ]);
  });

  it('never sums triage, discarded, CLOSED, unknown-category or other-product intervals', () => {
    const marks = [
      triage(1, 10),
      status(2, 11, STATUS_A, StatusCategory.OPEN),
      discarded(3, 12),
      status(4, 13, STATUS_B, null),
      status(5, 14, STATUS_CLOSED, StatusCategory.CLOSED),
      status(6, 15, STATUS_A, StatusCategory.OPEN, OTHER_PRODUCT),
      status(7, 16, STATUS_B, StatusCategory.OPEN),
    ];
    expect(measured(marks)).toEqual([
      { statusId: STATUS_A, statusCategory: StatusCategory.OPEN, start: at(11), end: at(12) },
      { statusId: STATUS_B, statusCategory: StatusCategory.OPEN, start: at(16), end: NOW },
    ]);
    expect(measured(marks, OTHER_PRODUCT)).toEqual([{ statusId: STATUS_A, statusCategory: StatusCategory.OPEN, start: at(15), end: at(16) }]);
  });

  it('resumes measuring from a reopen after CLOSED and from a restore after a discard', () => {
    expect(
      measured([
        status(1, 10, STATUS_A, StatusCategory.OPEN),
        status(2, 12, STATUS_CLOSED, StatusCategory.CLOSED),
        status(3, 22, STATUS_B, StatusCategory.OPEN),
        discarded(4, 23),
        status(5, 30, STATUS_A, StatusCategory.OPEN),
      ]),
    ).toEqual([
      { statusId: STATUS_A, statusCategory: StatusCategory.OPEN, start: at(10), end: at(12) },
      { statusId: STATUS_B, statusCategory: StatusCategory.OPEN, start: at(22), end: at(23) },
      { statusId: STATUS_A, statusCategory: StatusCategory.OPEN, start: at(30), end: NOW },
    ]);
  });

  it('gives an open interval entered after now a zero length, never a negative one', () => {
    expect(measured([status(1, 120, STATUS_A, StatusCategory.OPEN)])).toEqual([{ statusId: STATUS_A, statusCategory: StatusCategory.OPEN, start: at(120), end: at(120) }]);
  });
});

describe('measuredBoundsOf (the two instants the report index stores)', () => {
  it('starts at the first product status and has no end while the last mark is an ordinary status', () => {
    expect(measuredBoundsOf([triage(1, 10), status(2, 12, STATUS_A, StatusCategory.NEW), status(3, 14, STATUS_B, StatusCategory.OPEN)])).toEqual({ measuredFrom: at(12), measuredUntil: null });
  });

  it('ends at the last mark when it is CLOSED or a discard, and starts over after a reopen or a restore removes it', () => {
    const open = status(1, 10, STATUS_A, StatusCategory.OPEN);
    expect(measuredBoundsOf([open, status(2, 12, STATUS_CLOSED, StatusCategory.CLOSED)])).toEqual({ measuredFrom: at(10), measuredUntil: at(12) });
    expect(measuredBoundsOf([open, discarded(2, 13)])).toEqual({ measuredFrom: at(10), measuredUntil: at(13) });
    expect(measuredBoundsOf([open, discarded(2, 13), status(3, 15, STATUS_B, StatusCategory.OPEN)])).toEqual({ measuredFrom: at(10), measuredUntil: null });
  });

  it('is empty for a ticket still in triage or without marks', () => {
    expect(measuredBoundsOf([triage(1, 10)])).toEqual({ measuredFrom: null, measuredUntil: null });
    expect(measuredBoundsOf([])).toEqual({ measuredFrom: null, measuredUntil: null });
  });

  it('follows the version order, not the order the marks were given in', () => {
    expect(measuredBoundsOf([status(2, 12, STATUS_CLOSED, StatusCategory.CLOSED), status(1, 10, STATUS_A, StatusCategory.OPEN)])).toEqual({ measuredFrom: at(10), measuredUntil: at(12) });
  });
});
