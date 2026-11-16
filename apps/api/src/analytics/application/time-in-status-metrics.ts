import type { TicketStatusMeasuredFact } from './ports/ticket-status-fact.store.js';
import { measuredIntervals, statusIntervalsOf } from './ticket-status-intervals.js';
import type { BusinessCalendar } from '../../shared/kernel/business-calendar.js';
import { STATUS_CATEGORIES, type StatusCategory } from '../../shared/kernel/status-category.js';

/** The figures of a group: the tickets that spent time in it, the time they spent and the average per ticket, in wall-clock and business seconds. */
export interface TimeInStatusFigures {
  readonly ticketCount: number;
  readonly totalSeconds: number;
  readonly averageSeconds: number;
  readonly totalBusinessSeconds: number;
  readonly averageBusinessSeconds: number;
}

export interface TimeInStatusByStatus extends TimeInStatusFigures {
  readonly statusId: string;
}

export interface TimeInStatusByCategory extends TimeInStatusFigures {
  readonly category: StatusCategory;
  readonly statuses: readonly TimeInStatusByStatus[];
}

export interface TimeInStatusMetricsComputed {
  readonly categories: readonly TimeInStatusByCategory[];
}

/** A group while it is added up: the tickets that overlapped the period in it, and the whole seconds of every interval. */
interface Tally {
  readonly tickets: Set<number>;
  seconds: number;
  businessSeconds: number;
}

const newTally = (): Tally => ({ tickets: new Set(), seconds: 0, businessSeconds: 0 });

const tallyOf = <K>(groups: Map<K, Tally>, key: K): Tally => {
  const existing = groups.get(key);
  if (existing !== undefined) return existing;
  const created = newTally();
  groups.set(key, created);
  return created;
};

const figuresOf = (tally: Tally): TimeInStatusFigures => ({
  ticketCount: tally.tickets.size,
  totalSeconds: tally.seconds,
  averageSeconds: Math.floor(tally.seconds / tally.tickets.size),
  totalBusinessSeconds: tally.businessSeconds,
  averageBusinessSeconds: Math.floor(tally.businessSeconds / tally.tickets.size),
});

/** Business seconds of a span. The calendar answers fractional minutes: rounding to the millisecond removes the float noise before the floor. */
export const businessSecondsBetween = (calendar: BusinessCalendar, start: Date, end: Date): number => Math.floor(Math.round(calendar.businessMinutesBetween(start, end) * 60_000) / 1000);

const BY_TIME_THEN_ID = (a: TimeInStatusByStatus, b: TimeInStatusByStatus): number => b.totalSeconds - a.totalSeconds || (a.statusId < b.statusId ? -1 : a.statusId > b.statusId ? 1 : 0);

/**
 * ADR-0114 §4, for a product: the time its tickets spent in each status in `[from, to)`, grouped by category with the drill-down by status. Only measured
 * intervals count (`measuredIntervals`: never triage, a discard, `CLOSED` or a status without a category) and each is clipped to the period and to `now`, so an
 * open one never counts the future. A ticket counts in a group only with a positive clipped overlap there, once however many intervals it had in it, and a group
 * without any is left out. Every interval adds its whole seconds (`floor(ms / 1000)`); the average is the total over those tickets, floored. Business seconds
 * use the calendar passed, which the caller reads at request time: a calendar change moves them and never the wall-clock figures.
 */
export const computeTimeInStatusMetrics = (
  facts: readonly Pick<TicketStatusMeasuredFact, 'marks'>[],
  productId: string,
  from: Date,
  to: Date,
  now: Date,
  calendar: BusinessCalendar,
): TimeInStatusMetricsComputed => {
  const periodEnd = Math.min(to.getTime(), now.getTime());
  const byCategory = new Map<StatusCategory, Tally>();
  const byStatus = new Map<StatusCategory, Map<string, Tally>>();

  facts.forEach((fact, ticket) => {
    for (const interval of measuredIntervals(statusIntervalsOf(fact.marks, now), productId, now)) {
      const start = Math.max(interval.start.getTime(), from.getTime());
      const end = Math.min(interval.end.getTime(), periodEnd);
      if (end <= start) continue;
      const seconds = Math.floor((end - start) / 1000);
      const businessSeconds = businessSecondsBetween(calendar, new Date(start), new Date(end));
      const statuses = byStatus.get(interval.statusCategory) ?? new Map<string, Tally>();
      byStatus.set(interval.statusCategory, statuses);
      for (const tally of [tallyOf(byCategory, interval.statusCategory), tallyOf(statuses, interval.statusId)]) {
        tally.tickets.add(ticket);
        tally.seconds += seconds;
        tally.businessSeconds += businessSeconds;
      }
    }
  });

  return {
    categories: STATUS_CATEGORIES.flatMap((category) => {
      const tally = byCategory.get(category);
      if (tally === undefined) return [];
      const statuses = [...(byStatus.get(category) ?? [])].map(([statusId, statusTally]) => ({ statusId, ...figuresOf(statusTally) })).sort(BY_TIME_THEN_ID);
      return [{ category, ...figuresOf(tally), statuses }];
    }),
  };
};
