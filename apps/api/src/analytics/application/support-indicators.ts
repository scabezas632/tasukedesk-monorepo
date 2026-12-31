import { StatusCategory } from '../../shared/kernel/status-category.js';
import { firstInstantAtOrAfter, MS_PER_DAY } from '../../shared/kernel/zoned-time.js';
import { computeInternalRequestMetrics, openIntervalsOf } from './internal-request-metrics.js';
import type { TicketDependencyFact } from './ports/ticket-dependency-fact.store.js';
import type { TicketStatusMeasuredFact } from './ports/ticket-status-fact.store.js';
import { statusIntervalsOf } from './ticket-status-intervals.js';
import type { StatusInterval } from './ticket-status-intervals.js';

const MS_PER_HOUR = 3_600_000;

/** Something that was resolved: when its clock started and when it was resolved. */
export interface Resolution {
  readonly startedAt: Date;
  readonly resolvedAt: Date;
}

export interface TicketResolution extends Resolution {
  readonly ticketId: string;
}

export interface ResolutionTally {
  readonly resolvedCount: number;
  readonly resolvedWithinTargetCount: number;
}

export interface OpenTickets {
  readonly openCount: number;
  readonly olderCount: number;
}

export interface InternalRequestCounts extends ResolutionTally {
  readonly openedCount: number;
  readonly pendingCount: number;
  readonly waitingSeconds: number;
}

export interface InternalRequestCountsByProduct extends InternalRequestCounts {
  readonly productId: string;
}

export interface InternalRequestsOfDay extends InternalRequestCounts {
  readonly byProduct: readonly InternalRequestCountsByProduct[];
}

const within = (instant: Date, from: Date, to: Date): boolean => instant >= from && instant < to;

/** The two instants of a local day (`YYYY-MM-DD`) in a zone, `[from, to)`: a day in which the offset changes lasts 23 or 25 hours. */
export const localDayOf = (timeZone: string, date: string): { readonly from: Date; readonly to: Date } => {
  const wall = Date.parse(`${date}T00:00:00.000Z`);
  return { from: new Date(firstInstantAtOrAfter(timeZone, wall)), to: new Date(firstInstantAtOrAfter(timeZone, wall + MS_PER_DAY)) };
};

export const isResolution = (interval: StatusInterval): boolean =>
  interval.kind === 'STATUS' && (interval.statusCategory === StatusCategory.SOLVED || interval.statusCategory === StatusCategory.CLOSED);

/** A status of a known category that still asks for work. A status whose category could not be resolved is not counted (ADR-0114 §4). */
export const isOpen = (interval: StatusInterval): boolean => interval.kind === 'STATUS' && interval.statusCategory !== null && !isResolution(interval);

/**
 * The tickets whose FIRST resolution (the first entry into a SOLVED or CLOSED status) was in the product and in `[from, to)`, each from its creation: its first
 * mark, triage included. A ticket counts on one day only, so days add up and a later reopening never changes a past one. Read from the marks because the ticket
 * forgets when it was solved once it is closed or reopened.
 */
export const firstResolutionsBetween = (facts: readonly TicketStatusMeasuredFact[], productId: string, from: Date, to: Date): TicketResolution[] =>
  facts.flatMap((fact) => {
    const intervals = statusIntervalsOf(fact.marks, to);
    const created = intervals[0];
    const resolution = intervals.find(isResolution);
    if (created === undefined || resolution === undefined || resolution.productId !== productId || !within(resolution.enteredAt, from, to)) return [];
    return [{ ticketId: fact.ticketId, startedAt: created.enteredAt, resolvedAt: resolution.enteredAt }];
  });

/** How many resolutions there are and how many took less than the target, in calendar hours (ADR-0164 §3): never the business hours of the product. */
export const resolutionTally = (resolutions: readonly Resolution[], targetHours: number): ResolutionTally => ({
  resolvedCount: resolutions.length,
  resolvedWithinTargetCount: resolutions.filter(({ startedAt, resolvedAt }) => resolvedAt.getTime() - startedAt.getTime() < targetHours * MS_PER_HOUR).length,
});

/** The tickets that were in an open status of the product when `instant` came, and how many of them were created before `olderThan`. */
export const openTicketsAt = (facts: readonly TicketStatusMeasuredFact[], productId: string, instant: Date, olderThan: Date, now: Date): OpenTickets => {
  let openCount = 0;
  let olderCount = 0;
  for (const fact of facts) {
    const intervals = statusIntervalsOf(fact.marks, now);
    const current = intervals.findLast((interval) => interval.enteredAt < instant && (interval.exitedAt === null || interval.exitedAt >= instant));
    if (current === undefined || current.productId !== productId || !isOpen(current)) continue;
    openCount += 1;
    if ((intervals[0] as StatusInterval).enteredAt < olderThan) olderCount += 1;
  }
  return { openCount, olderCount };
};

/** The counts of some requests, without the waiting time. Opened and resolved are the first time each; pending is open when the day ends, reopened or not. */
const countsOf = (facts: readonly TicketDependencyFact[], from: Date, to: Date, targetHours: number): Omit<InternalRequestCounts, 'waitingSeconds'> => {
  const intervals = facts.map((fact) => openIntervalsOf(fact.transitions));
  const firsts = intervals.flatMap(([first]) => first ?? []);
  const resolutions = firsts.flatMap(({ start, end }) => (end !== null && within(end, from, to) ? [{ startedAt: start, resolvedAt: end }] : []));
  return {
    openedCount: firsts.filter(({ start }) => within(start, from, to)).length,
    ...resolutionTally(resolutions, targetHours),
    pendingCount: intervals.filter((spans) => spans.some(({ start, end }) => start < to && (end === null || end >= to))).length,
  };
};

/**
 * The internal requests of the product in the day (ADR-0110), in total and by destination product, the longest wait first. The waiting time is the one of the
 * internal request metrics (ADR-0110 §6), clipped to the day: a ticket that waits on two products at once counts once in the total, so the sum by product may
 * exceed it. A destination with nothing in the day is left out.
 */
export const internalRequestsOfDay = (facts: readonly TicketDependencyFact[], productId: string, from: Date, to: Date, now: Date, targetHours: number): InternalRequestsOfDay => {
  const own = facts.filter((fact) => fact.originProductId === productId);
  const waiting = computeInternalRequestMetrics(own, productId, from, to, now);
  const waitingOf = new Map(waiting.byProduct.map((row) => [row.productId, row.waitingSeconds]));
  const byProduct = [...new Set(own.map((fact) => fact.dependentProductId))]
    .map((destination) => ({
      productId: destination,
      ...countsOf(own.filter((fact) => fact.dependentProductId === destination), from, to, targetHours),
      waitingSeconds: waitingOf.get(destination) ?? 0,
    }))
    .filter((row) => row.openedCount + row.resolvedCount + row.pendingCount + row.waitingSeconds > 0)
    .sort((a, b) => b.waitingSeconds - a.waitingSeconds || (a.productId < b.productId ? -1 : 1));
  return { ...countsOf(own, from, to, targetHours), waitingSeconds: waiting.waitingSeconds, byProduct };
};
