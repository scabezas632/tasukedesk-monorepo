import { describe, expect, it } from 'vitest';
import type { ReportGrouping, ReportMeasureKind } from '../../domain/report-card.js';
import { figuresOfReport, groupIdOf, OTHERS } from '../report-figures.js';
import type { ReportFiguresInput } from '../report-figures.js';
import type { ReportObservation } from '../report-observation.js';
import { timeSlicesOf } from '../report-time-slices.js';

const at = (hours: number): Date => new Date(Date.parse('2026-10-05T00:00:00Z') + hours * 3_600_000);
const wallSeconds = (start: Date, end: Date): number => Math.floor((end.getTime() - start.getTime()) / 1000);

let made = 0;
/** One observation of a ticket of its own, unless it says which. */
const seen = (over: Partial<ReportObservation> = {}): ReportObservation => {
  made += 1;
  const subjectId = over.subjectId ?? `ticket-${String(made)}`;
  return { subjectId, ticketIds: [subjectId], at: at(1), values: () => [null], ...over };
};
const having = (values: Record<string, readonly (string | null)[]>): ReportObservation['values'] => ({ by }) => values[by] ?? [null];

const compute = (observations: ReportObservation[], kind: ReportMeasureKind, groupings: ReportGrouping[] = [], over: Partial<ReportFiguresInput> = {}) =>
  figuresOfReport({ observations, kind, groupings, slices: [], seconds: wallSeconds, chartGroups: 10, chartSeries: 5, maxGroups: 500, ...over });

describe('the figures of a report card (ADR-0192 §2, §3)', () => {
  it('counts each thing once, in total and in its group, the largest group first', () => {
    const result = compute(
      [seen({ values: having({ TOPIC: ['a'] }) }), seen({ values: having({ TOPIC: ['b'] }) }), seen({ values: having({ TOPIC: ['b'] }) }), seen({ values: having({ TOPIC: [null] }) })],
      'COUNT',
      [{ by: 'TOPIC' }],
    );

    expect(result.total).toEqual({ count: 4 });
    expect(result.groups).toEqual([
      { keys: ['b'], figures: { count: 2 } },
      { keys: ['a'], figures: { count: 1 } },
      { keys: [null], figures: { count: 1 } },
    ]);
    expect(result.overlaps).toBe(false);
  });

  it('counts a ticket in each of its tags, and says that the rows add up to more than the total', () => {
    const result = compute([seen({ values: having({ TAG: ['urgent', 'vip'] }) }), seen({ values: having({ TAG: ['vip'] }) })], 'COUNT', [{ by: 'TAG' }]);

    expect(result.total).toEqual({ count: 2 });
    expect(result.groups.map(({ keys, figures }) => [keys[0], figures.count])).toEqual([['vip', 2], ['urgent', 1]]);
    expect(result.overlaps).toBe(true);
  });

  it('gives every slice of time in order, the empty ones too', () => {
    const slices = timeSlicesOf('UTC', 'DAY', at(0), at(72));
    const result = compute([seen({ at: at(50) }), seen({ at: at(1) }), seen({ at: at(2) })], 'COUNT', [{ by: 'TIME', step: 'DAY' }], { slices });

    expect(result.groups).toEqual([
      { keys: ['2026-10-05'], figures: { count: 2 } },
      { keys: ['2026-10-06'], figures: { count: 0 } },
      { keys: ['2026-10-07'], figures: { count: 1 } },
    ]);
  });

  it('crosses two groupings, with every slice for each series', () => {
    const slices = timeSlicesOf('UTC', 'DAY', at(0), at(48));
    const result = compute(
      [seen({ at: at(1), values: having({ PRIORITY: ['HIGH'] }) }), seen({ at: at(30), values: having({ PRIORITY: ['LOW'] }) })],
      'COUNT',
      [{ by: 'TIME', step: 'DAY' }, { by: 'PRIORITY' }],
      { slices },
    );

    expect(result.groups.map(({ keys, figures }) => [...keys, figures.count])).toEqual([
      ['2026-10-05', 'HIGH', 1],
      ['2026-10-05', 'LOW', 0],
      ['2026-10-06', 'HIGH', 0],
      ['2026-10-06', 'LOW', 1],
    ]);
  });

  describe('times', () => {
    const lasting = (hours: number, over: Partial<ReportObservation> = {}): ReportObservation => seen({ span: { start: at(0), end: at(hours) }, ...over });

    it('tells the median and the average, so that one very long ticket is seen for what it is', () => {
      expect(compute([lasting(1), lasting(2), lasting(99)], 'DURATION').total).toEqual({ count: 3, medianSeconds: 7200, averageSeconds: 122_400, totalSeconds: 367_200 });
      expect(compute([lasting(1), lasting(3)], 'DURATION').total).toEqual({ count: 2, medianSeconds: 7200, averageSeconds: 7200, totalSeconds: 14_400 });
    });

    it('has none without anything to measure: never a zero, which would read as «at once»', () => {
      expect(compute([], 'DURATION').total).toEqual({ count: 0, medianSeconds: null, averageSeconds: null, totalSeconds: null });
    });

    it('adds the stretches of one ticket, and counts the time they share only once', () => {
      const ticket = 'ticket-waiting';
      const result = compute(
        [seen({ subjectId: ticket, span: { start: at(0), end: at(4) } }), seen({ subjectId: ticket, span: { start: at(2), end: at(6) } }), seen({ subjectId: ticket, span: { start: at(10), end: at(11) } })],
        'DURATION',
      );

      expect(result.total).toEqual({ count: 1, medianSeconds: 7 * 3600, averageSeconds: 7 * 3600, totalSeconds: 7 * 3600 });
    });

    it('measures with the hours it is given', () => {
      expect(compute([lasting(4)], 'DURATION', [], { seconds: () => 60 }).total).toEqual({ count: 1, medianSeconds: 60, averageSeconds: 60, totalSeconds: 60 });
    });
  });

  it('tells which part met its target, and nothing when none could', () => {
    expect(compute([seen({ met: true }), seen({ met: true }), seen({ met: false })], 'RATIO').total).toEqual({ count: 3, met: 2, breached: 1, percentage: 66.7 });
    expect(compute([], 'RATIO').total).toEqual({ count: 0, met: 0, breached: 0, percentage: null });
  });

  it('never adds the open tickets of one cut to the ones of another: the total is the last cut', () => {
    const slices = timeSlicesOf('UTC', 'DAY', at(0), at(48));
    const open = (id: string, day: number): ReportObservation => seen({ subjectId: id, at: new Date(at(day * 24).getTime() - 1) });
    const result = compute([open('a', 1), open('b', 1), open('a', 2)], 'STOCK', [{ by: 'TIME', step: 'DAY' }], { slices });

    expect(result.groups.map(({ figures }) => figures.count)).toEqual([2, 1]);
    expect(result.total).toEqual({ count: 1 });
  });

  describe('a chart', () => {
    const many = Array.from({ length: 12 }, (_, index) => Array.from({ length: 12 - index }, () => seen({ values: having({ TOPIC: [`t${String(index).padStart(2, '0')}`] }) }))).flat();

    it('draws the largest groups and joins the rest, which the table still has one by one', () => {
      const result = compute(many, 'COUNT', [{ by: 'TOPIC' }]);

      expect(result.groups).toHaveLength(12);
      expect(result.chart).toHaveLength(11);
      expect(result.chart.at(-1)).toEqual({ keys: [OTHERS], figures: { count: 2 + 1 } });
    });

    it('computes the median of the rest from its tickets, never from the medians of its groups', () => {
      const lasting = (topic: string, hours: number): ReportObservation => seen({ span: { start: at(0), end: at(hours) }, values: having({ TOPIC: [topic] }) });
      const result = compute([lasting('big', 9), lasting('big', 9), lasting('big', 9), lasting('b', 1), lasting('b', 2), lasting('c', 6)], 'DURATION', [{ by: 'TOPIC' }], { chartGroups: 1 });

      expect(result.chart).toEqual([
        { keys: ['big'], figures: { count: 3, medianSeconds: 9 * 3600, averageSeconds: 9 * 3600, totalSeconds: 27 * 3600 } },
        { keys: [OTHERS], figures: { count: 3, medianSeconds: 2 * 3600, averageSeconds: 3 * 3600, totalSeconds: 9 * 3600 } },
      ]);
    });

    it('joins nothing when a single group would be joined: it is drawn as itself', () => {
      expect(compute(many, 'COUNT', [{ by: 'TOPIC' }], { chartGroups: 11 }).chart).toHaveLength(12);
    });

    it('draws a series for each of the largest values of the second grouping, never fewer slices of time', () => {
      const slices = timeSlicesOf('UTC', 'DAY', at(0), at(24 * 15));
      const observations = ['a', 'a', 'a', 'b', 'b', 'c', 'd'].map((topic) => seen({ values: having({ TOPIC: [topic] }) }));
      const result = compute(observations, 'COUNT', [{ by: 'TIME', step: 'DAY' }, { by: 'TOPIC' }], { slices, chartSeries: 2 });

      expect(new Set(result.chart.map(({ keys }) => keys[0])).size).toBe(15);
      expect(result.chart.filter(({ keys }) => keys[0] === '2026-10-05').map(({ keys, figures }) => [keys[1], figures.count])).toEqual([['a', 3], ['b', 2], [OTHERS, 2]]);
    });
  });

  it('cuts a table that is too long and says how many groups it leaves out; the total keeps them all', () => {
    const result = compute([seen({ values: having({ TOPIC: ['a'] }) }), seen({ values: having({ TOPIC: ['a'] }) }), seen({ values: having({ TOPIC: ['b'] }) }), seen({ values: having({ TOPIC: ['c'] }) })], 'COUNT', [{ by: 'TOPIC' }], { maxGroups: 1 });

    expect(result.groups).toEqual([{ keys: ['a'], figures: { count: 2 } }]);
    expect(result.groupsLeftOut).toBe(2);
    expect(result.total).toEqual({ count: 4 });
  });

  it('keeps what has data when a table over time is too long, and never loses its last days', () => {
    const slices = timeSlicesOf('UTC', 'DAY', at(0), at(24 * 30));
    const today = Array.from({ length: 20 }, (_, topic) => seen({ at: at(24 * 29 + 1), values: having({ TOPIC: [`topic-${String(topic)}`] }) }));
    const result = compute(today, 'COUNT', [{ by: 'TIME', step: 'DAY' }, { by: 'TOPIC' }], { slices });

    expect(result.groups).toHaveLength(20);
    expect(new Set(result.groups.map(({ keys }) => keys[0]))).toEqual(new Set(['2026-11-03']));
    expect(result.groups.reduce((sum, { figures }) => sum + figures.count, 0)).toBe(result.total.count);
    expect(result.groupsLeftOut).toBe(0); // only empty rows are gone: nothing to say
  });

  it('then leaves out the smallest groups, of two alike the oldest, and keeps the order they are read in', () => {
    const slices = timeSlicesOf('UTC', 'DAY', at(0), at(72));
    const created = (day: number, topic: string, tickets: number) => Array.from({ length: tickets }, () => seen({ at: at(24 * day + 1), values: having({ TOPIC: [topic] }) }));
    const result = compute([...created(0, 'a', 1), ...created(1, 'a', 3), ...created(2, 'b', 1)], 'COUNT', [{ by: 'TIME', step: 'DAY' }, { by: 'TOPIC' }], { slices, maxGroups: 2 });

    expect(result.groups).toEqual([
      { keys: ['2026-10-06', 'a'], figures: { count: 3 } },
      { keys: ['2026-10-07', 'b'], figures: { count: 1 } },
    ]);
    expect(result.groupsLeftOut).toBe(1);
  });

  it('leaves out the smallest groups of a crossed table too, not the last ones it would read', () => {
    const of = (topic: string, company: string, tickets: number) => Array.from({ length: tickets }, () => seen({ values: having({ TOPIC: [topic], COMPANY: [company] }) }));
    const result = compute([...of('a', 'x', 5), ...of('a', 'y', 1), ...of('b', 'x', 3)], 'COUNT', [{ by: 'TOPIC' }, { by: 'COMPANY' }], { maxGroups: 2 });

    expect(result.groups.map(({ keys, figures }) => [...keys, figures.count])).toEqual([['a', 'x', 5], ['b', 'x', 3]]);
    expect(result.groupsLeftOut).toBe(1);
  });

  it('names the tickets behind a figure with the same calculation: of a group, of the joined rest, of the total', () => {
    const observations = [
      seen({ subjectId: 'e1', ticketIds: ['t1', 't2'], values: having({ TEAM: ['a'] }) }),
      seen({ subjectId: 'e2', ticketIds: ['t2'], values: having({ TEAM: ['a'] }) }),
      seen({ subjectId: 'e3', ticketIds: ['t3'], values: having({ TEAM: ['b'] }) }),
      seen({ subjectId: 'e4', ticketIds: ['t4'], values: having({ TEAM: ['c'] }) }),
    ];
    const result = compute(observations, 'COUNT', [{ by: 'TEAM' }], { chartGroups: 1 });

    expect(result.ticketsOf(groupIdOf(['a']))).toEqual(['t1', 't2']);
    expect(result.ticketsOf(groupIdOf([OTHERS]))).toEqual(['t3', 't4']);
    expect(result.ticketsOf()).toEqual(['t1', 't2', 't3', 't4']);
    expect(result.ticketsOf(groupIdOf(['nobody']))).toEqual([]);
  });
});
