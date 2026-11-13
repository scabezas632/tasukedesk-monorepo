import type { TicketDependencyFact, TicketDependencyTransition } from './ports/ticket-dependency-fact.store.js';

/** A stretch of time a dependency was open; `end` is null while it still is. */
export interface OpenInterval {
  readonly start: Date;
  readonly end: Date | null;
}

export interface InternalRequestMetricsByProduct {
  readonly productId: string;
  readonly ticketCount: number;
  readonly waitingSeconds: number;
}

export interface InternalRequestMetricsComputed {
  readonly ticketCount: number;
  readonly waitingSeconds: number;
  readonly byProduct: readonly InternalRequestMetricsByProduct[];
}

/**
 * The open intervals of a dependency from its transitions in version order: the request or a reopening opens it, a resolution closes it. A transition that does not
 * change the state (a resolution whose opening has not arrived yet) changes nothing, so a late event only adds what it says once it arrives.
 */
export const openIntervalsOf = (transitions: readonly TicketDependencyTransition[]): OpenInterval[] => {
  const intervals: OpenInterval[] = [];
  let start: Date | null = null;
  for (const transition of [...transitions].sort((a, b) => a.version - b.version)) {
    if (transition.kind === 'RESOLVED') {
      if (start !== null) intervals.push({ start, end: transition.at });
      start = null;
    } else start ??= transition.at;
  }
  if (start !== null) intervals.push({ start, end: null });
  return intervals;
};

interface Span {
  readonly start: number;
  readonly end: number;
}

/** The length of the union of spans, in milliseconds: overlapping time counts once. */
const unionLength = (spans: readonly Span[]): number => {
  let total = 0;
  let current: Span | null = null;
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    if (current !== null && span.start <= current.end) current = { start: current.start, end: Math.max(current.end, span.end) };
    else {
      if (current !== null) total += current.end - current.start;
      current = span;
    }
  }
  return current === null ? total : total + current.end - current.start;
};

const BY_WAITING = (a: InternalRequestMetricsByProduct, b: InternalRequestMetricsByProduct): number =>
  b.waitingSeconds - a.waitingSeconds || b.ticketCount - a.ticketCount || (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0);

/**
 * ADR-0110 §6, for the origin product: the tickets that depended on another product in `[from, to)` (a dependency open at some moment of the period, or opened in
 * it) and the time they waited, in total and by destination product. The total is the time a ticket had at least one open dependency; each destination's is the
 * time it had at least one open dependency to that product, so a stretch waiting on two products counts in both and the sum by product may exceed the total.
 * A dependency still open waits until `now` (or the end of the period). Whole seconds.
 */
export const computeInternalRequestMetrics = (facts: readonly TicketDependencyFact[], productId: string, from: Date, to: Date, now: Date): InternalRequestMetricsComputed => {
  const start = from.getTime();
  const end = to.getTime();
  // The spans of each origin ticket that depended on another product in the period, in total and by destination: a ticket is counted even with no span (zero length).
  const byTicket = new Map<string, Span[]>();
  const byDestination = new Map<string, Map<string, Span[]>>();
  const add = (map: Map<string, Span[]>, ticketId: string, span: Span): void => {
    const spans = map.get(ticketId) ?? [];
    if (span.end > span.start) spans.push(span);
    map.set(ticketId, spans);
  };

  for (const fact of facts) {
    if (fact.originProductId !== productId) continue;
    for (const interval of openIntervalsOf(fact.transitions)) {
      const opened = interval.start.getTime();
      const closed = Math.max(interval.end?.getTime() ?? now.getTime(), opened);
      // Open at some moment of the period, or opened inside it (an interval that opened and closed at the same instant).
      if (!(opened < end && (closed > start || opened >= start))) continue;
      const span = { start: Math.max(opened, start), end: Math.min(closed, end) };
      add(byTicket, fact.originTicketId, span);
      let destination = byDestination.get(fact.dependentProductId);
      if (destination === undefined) {
        destination = new Map();
        byDestination.set(fact.dependentProductId, destination);
      }
      add(destination, fact.originTicketId, span);
    }
  }

  const summary = (tickets: ReadonlyMap<string, readonly Span[]>): { ticketCount: number; waitingSeconds: number } => {
    let waitingMs = 0;
    for (const spans of tickets.values()) waitingMs += unionLength(spans);
    return { ticketCount: tickets.size, waitingSeconds: Math.floor(waitingMs / 1000) };
  };

  return {
    ...summary(byTicket),
    byProduct: [...byDestination.entries()].map(([destinationId, tickets]) => ({ productId: destinationId, ...summary(tickets) })).sort(BY_WAITING),
  };
};
