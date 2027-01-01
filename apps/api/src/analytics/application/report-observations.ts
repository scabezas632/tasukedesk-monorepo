import type { ReportFilter, ReportValue } from '../domain/report-card.js';
import { openIntervalsOf } from './internal-request-metrics.js';
import type { ReportEscalation } from './ports/report-escalations.reader.js';
import type { ImportedReportTicket, ReportSlaClock, ReportTicket } from './ports/report-tickets.reader.js';
import type { TicketDependencyFact } from './ports/ticket-dependency-fact.store.js';
import type { TicketStatusMeasuredFact } from './ports/ticket-status-fact.store.js';
import type { ReportObservation, ReportSpan } from './report-observation.js';
import type { ReportTimeSlice } from './report-time-slices.js';
import { firstResolutionsBetween, isOpen, isResolution } from './support-indicators.js';
import type { TicketResolution } from './support-indicators.js';
import { measuredIntervals, statusIntervalsOf } from './ticket-status-intervals.js';

/** The period of a card, `[from, to)`, never past `now`, and its slices when the card is grouped by time. */
export interface ReportPeriod {
  readonly productId: string;
  readonly from: Date;
  readonly to: Date;
  readonly now: Date;
  readonly slices: readonly ReportTimeSlice[];
}

type Tickets = ReadonlyMap<string, ReportTicket>;
type ValuesOf = ReportObservation['values'];

const NONE: readonly ReportValue[] = [null];
const orNone = (values: readonly string[] | undefined): readonly ReportValue[] => (values === undefined || values.length === 0 ? NONE : values);

/** The values a ticket has now (ADR-0192 §3). A team and a product are of escalations and requests: no measure of tickets is grouped by them. */
const valuesOfTicket =
  (ticket: ReportTicket): ValuesOf =>
  (grouping) => {
    switch (grouping.by) {
      case 'STATUS':
        return [ticket.statusId];
      case 'STATUS_CATEGORY':
        return [ticket.statusCategory];
      case 'PRIORITY':
        return [ticket.priority];
      case 'TOPIC':
        return [ticket.topicId];
      case 'ASSIGNEE':
        return [ticket.assigneeId];
      case 'COMPANY':
        return [ticket.companyId];
      case 'SOURCE':
        return [ticket.source];
      case 'TAG':
        return orNone(ticket.tagIds);
      case 'PRODUCT_GROUP':
        return [ticket.groupId];
      case 'ALIAS':
        return [ticket.aliasId];
      case 'CUSTOM_FIELD':
        return orNone(ticket.options.get(grouping.fieldId)?.map(({ value }) => value));
      case 'TEAM':
      case 'PRODUCT':
      case 'OWN_PRODUCT': // the calculator knows it: it reads one product at a time
        return NONE;
    }
  };

const seen = (ticket: ReportTicket, at: Date, over: Partial<Pick<ReportObservation, 'span' | 'met' | 'values'>> = {}): ReportObservation => ({
  subjectId: ticket.ticketId,
  ticketIds: [ticket.ticketId],
  at,
  values: valuesOfTicket(ticket),
  ...over,
});

const within = (instant: Date, { from, to }: ReportPeriod): boolean => instant >= from && instant < to;

/** The part of a stretch that is in the period, cut at each slice: every piece is placed at its start. */
function* piecesOf(start: Date, end: Date, { from, to, slices }: ReportPeriod): Generator<ReportSpan> {
  for (const slice of slices.length > 0 ? slices : [{ from, to }]) {
    if (slice.from > end) return;
    const piece = { start: start > slice.from ? start : slice.from, end: end < slice.to ? end : slice.to };
    if (piece.end > piece.start) yield piece;
  }
}

/** The tickets that count: neither discarded today nor gone. */
const counted = (tickets: Tickets, ticketId: string): ReportTicket | undefined => {
  const ticket = tickets.get(ticketId);
  return ticket === undefined || ticket.discarded ? undefined : ticket;
};

export function* createdTickets(tickets: Iterable<ReportTicket>): Generator<ReportObservation> {
  for (const ticket of tickets) if (!ticket.discarded) yield seen(ticket, ticket.createdAt);
}

/** Of the tickets created in the period: placed at their creation, so that a slice tells how what came in then was answered. */
export function* firstResponseTimes(tickets: Iterable<ReportTicket>): Generator<ReportObservation> {
  for (const ticket of tickets) {
    if (ticket.discarded || ticket.imported || ticket.firstResponseAt === null) continue;
    yield seen(ticket, ticket.createdAt, { span: { start: ticket.createdAt, end: ticket.firstResponseAt } });
  }
}

/** ADR-0165 §3: a breach stays, a met clock was on time, and any other one is neither yet. */
const metBy = (clock: ReportSlaClock | null): boolean | undefined => {
  if (clock === null) return undefined;
  if (clock.breachedAt !== null) return false;
  return clock.metAt === null ? undefined : true;
};

/** A ticket nobody answered breached its target once it passed, whether or not its clock was written again since. */
export function* firstResponseTargets(tickets: Iterable<ReportTicket>, now: Date): Generator<ReportObservation> {
  for (const ticket of tickets) {
    if (ticket.discarded || ticket.imported) continue;
    const clock = ticket.firstResponseClock;
    const met = metBy(clock) ?? (clock?.dueAt != null && clock.dueAt <= now ? false : undefined);
    if (met !== undefined) yield seen(ticket, ticket.createdAt, { met });
  }
}

function* resolutions(facts: readonly TicketStatusMeasuredFact[], tickets: Tickets, period: ReportPeriod): Generator<{ readonly ticket: ReportTicket; readonly resolution: TicketResolution }> {
  for (const resolution of firstResolutionsBetween(facts, period.productId, period.from, period.to)) {
    const ticket = counted(tickets, resolution.ticketId);
    if (ticket !== undefined) yield { ticket, resolution };
  }
}

/** The tickets first resolved in the period, with the time each one took from its creation (ADR-0164). */
export function* resolutionTimes(facts: readonly TicketStatusMeasuredFact[], tickets: Tickets, period: ReportPeriod): Generator<ReportObservation> {
  for (const { ticket, resolution } of resolutions(facts, tickets, period)) yield seen(ticket, resolution.resolvedAt, { span: { start: resolution.startedAt, end: resolution.resolvedAt } });
}

/** Of the tickets first resolved in the period, the ones that met or breached their target (ADR-0165 §3). */
export function* resolutionTargets(facts: readonly TicketStatusMeasuredFact[], tickets: Tickets, period: ReportPeriod): Generator<ReportObservation> {
  for (const { ticket, resolution } of resolutions(facts, tickets, period)) {
    const met = metBy(ticket.resolutionClock);
    if (met !== undefined) yield seen(ticket, resolution.resolvedAt, { met });
  }
}

export function* reopenedTickets(facts: readonly TicketStatusMeasuredFact[], tickets: Tickets, period: ReportPeriod): Generator<ReportObservation> {
  for (const fact of facts) {
    const ticket = counted(tickets, fact.ticketId);
    if (ticket === undefined) continue;
    const intervals = statusIntervalsOf(fact.marks, period.now);
    for (const [index, interval] of intervals.entries()) {
      const before = intervals[index - 1];
      if (before !== undefined && isResolution(before) && isOpen(interval) && interval.productId === period.productId && within(interval.enteredAt, period)) yield seen(ticket, interval.enteredAt);
    }
  }
}

/** The tickets that were open at each cut: the end of every slice, or of the period. Each is placed an instant before it, inside the slice it closes. */
export function* openTickets(facts: readonly TicketStatusMeasuredFact[], imported: readonly ImportedReportTicket[], tickets: Tickets, period: ReportPeriod): Generator<ReportObservation> {
  const cuts = (period.slices.length > 0 ? period.slices : [period]).map(({ to }) => to);
  const during = function* (ticket: ReportTicket, start: Date, end: Date | null): Generator<ReportObservation> {
    for (const cut of cuts) if (start < cut && (end === null || end >= cut)) yield seen(ticket, new Date(cut.getTime() - 1));
  };
  for (const fact of facts) {
    const ticket = counted(tickets, fact.ticketId);
    if (ticket === undefined) continue;
    for (const interval of statusIntervalsOf(fact.marks, period.now)) if (isOpen(interval) && interval.productId === period.productId) yield* during(ticket, interval.enteredAt, interval.exitedAt);
  }
  for (const { ticket, leftAt } of imported) if (!ticket.discarded) yield* during(ticket, ticket.createdAt, leftAt);
}

/** ADR-0114 §4: the measured stretches, each with the status it was spent in and not the one the ticket has now. */
export function* timesInStatus(facts: readonly TicketStatusMeasuredFact[], tickets: Tickets, period: ReportPeriod): Generator<ReportObservation> {
  for (const fact of facts) {
    const ticket = counted(tickets, fact.ticketId);
    if (ticket === undefined) continue;
    const ofTicket = valuesOfTicket(ticket);
    for (const { statusId, statusCategory, start, end } of measuredIntervals(statusIntervalsOf(fact.marks, period.now), period.productId, period.now)) {
      const values: ValuesOf = (grouping) => (grouping.by === 'STATUS' ? [statusId] : grouping.by === 'STATUS_CATEGORY' ? [statusCategory] : ofTicket(grouping));
      for (const span of piecesOf(start, end, period)) yield seen(ticket, span.start, { span, values });
    }
  }
}

const ofEscalation = ({ escalationId, ticketIds, teamId }: ReportEscalation, at: Date): ReportObservation => ({
  subjectId: escalationId,
  ticketIds,
  at,
  values: ({ by }) => (by === 'TEAM' ? [teamId] : NONE),
});

export function* escalationsOpened(escalations: Iterable<ReportEscalation>): Generator<ReportObservation> {
  for (const escalation of escalations) yield ofEscalation(escalation, escalation.openedAt);
}

/** The ones a team resolved, or gave back, with the time each one was open. */
export function* escalationsClosed(escalations: Iterable<ReportEscalation>, kind: 'RESOLVED' | 'RETURNED'): Generator<ReportObservation> {
  for (const escalation of escalations) {
    if (escalation.closure?.kind !== kind) continue;
    yield { ...ofEscalation(escalation, escalation.closure.at), span: { start: escalation.openedAt, end: escalation.closure.at } };
  }
}

/** The ticket of the product and the other product: what a figure opens is always the product's own ticket (ADR-0192 §6). */
const sides = (fact: TicketDependencyFact, side: 'ORIGIN' | 'DEPENDENT'): { readonly ticketId: string; readonly values: ValuesOf } => {
  const [ticketId, other] = side === 'ORIGIN' ? [fact.originTicketId, fact.dependentProductId] : [fact.dependentTicketId, fact.originProductId];
  return { ticketId, values: ({ by }) => (by === 'PRODUCT' ? [other] : NONE) };
};

function* requests(facts: Iterable<TicketDependencyFact>, side: 'ORIGIN' | 'DEPENDENT', period: ReportPeriod): Generator<ReportObservation> {
  for (const fact of facts) {
    const opened = openIntervalsOf(fact.transitions)[0]?.start;
    if (opened === undefined || !within(opened, period)) continue;
    const { ticketId, values } = sides(fact, side);
    yield { subjectId: fact.dependencyId, ticketIds: [ticketId], at: opened, values };
  }
}

export const requestsSent = (facts: Iterable<TicketDependencyFact>, period: ReportPeriod): Generator<ReportObservation> => requests(facts, 'ORIGIN', period);
export const requestsReceived = (facts: Iterable<TicketDependencyFact>, period: ReportPeriod): Generator<ReportObservation> => requests(facts, 'DEPENDENT', period);

/** ADR-0110 §6: the time the tickets of the product waited for another one, clipped to the period. A ticket that waits on two at once waits once in the total. */
export function* requestWaits(facts: Iterable<TicketDependencyFact>, period: ReportPeriod): Generator<ReportObservation> {
  for (const fact of facts) {
    const { ticketId, values } = sides(fact, 'ORIGIN');
    for (const { start, end } of openIntervalsOf(fact.transitions)) {
      for (const span of piecesOf(start, end ?? period.now, period)) yield { subjectId: ticketId, ticketIds: [ticketId], at: span.start, span, values };
    }
  }
}

/** Every filter of the card is met, each by any of its values. */
export const matchesFilters = (observation: ReportObservation, filters: readonly ReportFilter[]): boolean =>
  filters.every((filter) => observation.values(filter).some((value) => filter.values.includes(value)));
