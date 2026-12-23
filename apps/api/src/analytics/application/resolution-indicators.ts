import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { TicketStatusMeasuredFact } from './ports/ticket-status-fact.store.js';
import { isResolution } from './support-indicators.js';
import type { TicketResolution } from './support-indicators.js';
import { measuredIntervals, statusIntervalsOf } from './ticket-status-intervals.js';

/** The categories a ticket spends time in before it is resolved, in the order they are answered. */
const WORK_CATEGORIES = [StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD] as const;
type WorkCategory = (typeof WORK_CATEGORIES)[number];

export type ResolutionSla = 'ON_TIME' | 'BREACHED' | null;

/** One ticket first resolved in the day, with all the counts need of it. */
export interface ResolvedTicket {
  readonly topicId: string | null;
  readonly sla: ResolutionSla;
  /** Whole seconds by category, only of the categories the ticket was in. */
  readonly secondsByCategory: ReadonlyMap<WorkCategory, number>;
}

export interface ResolutionTally {
  readonly resolvedCount: number;
  readonly sla: { readonly onTimeCount: number; readonly breachedCount: number };
  readonly timeInStatus: readonly { readonly category: WorkCategory; readonly ticketCount: number; readonly seconds: number }[];
}

export interface TopicResolutionTally extends ResolutionTally {
  readonly topicId: string | null;
}

/** The wall-clock time the ticket spent in each work category of the product from its creation until it was resolved. */
export const secondsBeforeResolution = (fact: TicketStatusMeasuredFact, resolution: TicketResolution, productId: string): ReadonlyMap<WorkCategory, number> => {
  const intervals = statusIntervalsOf(fact.marks, resolution.resolvedAt);
  const seconds = new Map<WorkCategory, number>();
  for (const { statusCategory, start, end } of measuredIntervals(intervals.slice(0, intervals.findIndex(isResolution)), productId, resolution.resolvedAt)) {
    const category = statusCategory as WorkCategory; // before the first resolution there is no SOLVED, and CLOSED is never measured
    seconds.set(category, (seconds.get(category) ?? 0) + Math.floor((end.getTime() - start.getTime()) / 1000));
  }
  return seconds;
};

export const resolvedTally = (tickets: readonly ResolvedTicket[]): ResolutionTally => ({
  resolvedCount: tickets.length,
  sla: {
    onTimeCount: tickets.filter(({ sla }) => sla === 'ON_TIME').length,
    breachedCount: tickets.filter(({ sla }) => sla === 'BREACHED').length,
  },
  timeInStatus: WORK_CATEGORIES.flatMap((category) => {
    const spent = tickets.flatMap(({ secondsByCategory }) => secondsByCategory.get(category) ?? []);
    return spent.length === 0 ? [] : [{ category, ticketCount: spent.length, seconds: spent.reduce((sum, value) => sum + value, 0) }];
  }),
});

/** One row per topic, the one with most resolutions first, then by id; the tickets without a topic come after the ones with as many. */
export const talliesByTopic = (tickets: readonly ResolvedTicket[]): readonly TopicResolutionTally[] =>
  [...Map.groupBy(tickets, ({ topicId }) => topicId)]
    .map(([topicId, ofTopic]) => ({ topicId, ...resolvedTally(ofTopic) }))
    .sort((a, b) => b.resolvedCount - a.resolvedCount || Number(a.topicId === null) - Number(b.topicId === null) || String(a.topicId).localeCompare(String(b.topicId)));
