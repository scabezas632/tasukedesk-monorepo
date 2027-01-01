import type { BusinessCalendar } from '../../shared/kernel/business-calendar.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { reportMeasureOf } from '../domain/report-card.js';
import type { ReportCardDefinition, ReportFilter, ReportGrouping, ReportMeasure } from '../domain/report-card.js';
import { ReportPeriodTooLargeError } from '../domain/report-dashboard.errors.js';
import { MAX_TIME_IN_STATUS_FACTS } from './get-time-in-status-metrics.js';
import type { ProductCalendarReader } from './ports/product-calendar.reader.js';
import type { ReportCatalogReader, ReportFieldDefinition, ReportNamedDimension } from './ports/report-catalog.reader.js';
import type { ReportEscalationsReader } from './ports/report-escalations.reader.js';
import type { ReportTicket, ReportTicketsReader } from './ports/report-tickets.reader.js';
import type { TicketDependencyFactStore } from './ports/ticket-dependency-fact.store.js';
import type { TicketStatusFactStore, TicketStatusMeasuredFact } from './ports/ticket-status-fact.store.js';
import { figuresOfReport } from './report-figures.js';
import type { ReportFiguresComputed, ReportFiguresInput } from './report-figures.js';
import type { ReportObservation } from './report-observation.js';
import {
  createdTickets,
  escalationsClosed,
  escalationsOpened,
  firstResponseTargets,
  firstResponseTimes,
  matchesFilters,
  openTickets,
  reopenedTickets,
  requestsReceived,
  requestsSent,
  requestWaits,
  resolutionTargets,
  resolutionTimes,
  timesInStatus,
} from './report-observations.js';
import type { ReportPeriod } from './report-observations.js';
import { timeSlicesOf } from './report-time-slices.js';
import type { ReportedProducts } from './reported-products.js';
import { localDayOf } from './support-indicators.js';
import { businessSecondsBetween } from './time-in-status-metrics.js';

/** ADR-0192, «Valores propuestos»: the most tickets, escalations or requests one card reads. Above it the period is refused, never answered with a partial figure. */
export const MAX_REPORT_SUBJECTS = 20_000;
/** What a chart draws before it joins the rest: groups, and series of the second grouping (more than five lines cannot be told apart). */
export const MAX_REPORT_CHART_GROUPS = 10;
export const MAX_REPORT_CHART_SERIES = 5;
export const MAX_REPORT_TABLE_GROUPS = 500;

export interface ReportLimits {
  readonly subjects: number;
  /** Of a card in business hours or by the time in each status, which are slow to compute (ADR-0114, Open Question 6). */
  readonly slowSubjects: number;
}

/** The days of a report, both included, in the time zone of the product (of the first one, over several): `YYYY-MM-DD`. */
export interface ReportDays {
  readonly from: string;
  readonly to: string;
}

/** Something a card names that is no longer in the product. */
export interface ReportMissing {
  readonly part: 'GROUPING' | 'FILTER';
  readonly by: ReportGrouping['by'];
  readonly fieldId?: string;
}

export interface ReportCalculation {
  readonly timeZone: string;
  /** Not empty: there are no figures, because one without that filter would look right and be wrong (ADR-0192 §3). */
  readonly missing: readonly ReportMissing[];
  readonly fields: ReadonlyMap<string, ReportFieldDefinition>;
  readonly figures: (ReportFiguresComputed & Pick<Seen, 'importedLeftOut' | 'tickets'>) | null;
}

export interface ReportCalculatorDeps {
  readonly statuses: Pick<TicketStatusFactStore, 'streamActiveBetween' | 'streamMeasuredBetween'>;
  readonly requests: Pick<TicketDependencyFactStore, 'listWaitingBetween' | 'listReceivedBetween'>;
  readonly tickets: ReportTicketsReader;
  readonly escalations: ReportEscalationsReader;
  readonly catalog: ReportCatalogReader;
  readonly calendars: ProductCalendarReader;
  readonly clock: Clock;
  readonly limits?: ReportLimits;
}

/** What a measure saw. */
interface Seen {
  readonly observations: Iterable<ReportObservation>;
  /** How many tickets, escalations or requests it read, which is what the cap is of. */
  readonly size: number;
  /** The tickets it read, which carry the names of the options only the product knows. */
  readonly tickets: Iterable<ReportTicket>;
  /** The period has tickets imported from another help desk that this measure cannot count (ADR-0192 §2). */
  readonly importedLeftOut: boolean;
}

/** The same of every product of the report. */
interface SeenInAll extends Pick<Seen, 'importedLeftOut'> {
  readonly observations: readonly ReportObservation[];
  readonly tickets: readonly ReportTicket[];
}

/** Undefined: there is more than the cap. */
type Read<T> = Promise<T | undefined>;

const MEASURES_OF_THE_CREATED: ReadonlySet<ReportMeasure> = new Set(['TICKETS_CREATED', 'FIRST_RESPONSE_TIME', 'FIRST_RESPONSE_SLA']);
const NAMED: ReadonlySet<ReportGrouping['by']> = new Set<ReportNamedDimension>(['STATUS', 'TOPIC', 'TAG', 'ASSIGNEE', 'COMPANY', 'PRODUCT_GROUP', 'ALIAS', 'TEAM', 'PRODUCT', 'OWN_PRODUCT']);
export const isNamed = (by: ReportGrouping['by']): by is ReportNamedDimension => NAMED.has(by);

const elapsedSecondsBetween = (start: Date, end: Date): number => Math.floor((end.getTime() - start.getTime()) / 1000);
const within = <T>(rows: readonly T[], cap: number): readonly T[] | undefined => (rows.length > cap ? undefined : rows);
const seen = (observations: Iterable<ReportObservation>, size: number, over: Partial<Omit<Seen, 'observations' | 'size'>> = {}): Seen => ({ observations, size, tickets: [], importedLeftOut: false, ...over });

/** An observation that says the product it was made in: what it is grouped by over several, and whose calendar measures its time. */
const madeIn = (productId: string, { span, values, ...observation }: ReportObservation): ReportObservation => ({
  ...observation,
  ...(span === undefined ? {} : { span: { ...span, productId } }),
  values: (grouping) => (grouping.by === 'OWN_PRODUCT' ? [productId] : values(grouping)),
});

/**
 * ADR-0192 §5: computes a card when it is asked for, from the projections of `analytics` and what the other contexts answer through their ports. The same
 * calculation gives the chart, its table and the tickets behind each figure.
 */
export class ReportCalculator {
  private readonly limits: ReportLimits;

  constructor(private readonly deps: ReportCalculatorDeps) {
    this.limits = deps.limits ?? { subjects: MAX_REPORT_SUBJECTS, slowSubjects: MAX_TIME_IN_STATUS_FACTS };
  }

  async calculate(products: ReportedProducts, card: ReportCardDefinition, days: ReportDays): Promise<Result<ReportCalculation, ProductNotFoundError | ReportPeriodTooLargeError>> {
    const calendars = new Map<string, BusinessCalendar>();
    for (const productId of products.productIds) {
      const found = await this.deps.calendars.calendarOf(productId);
      if (found.isNone()) return Err(new ProductNotFoundError(productId));
      calendars.set(productId, found.unwrap());
    }
    const [first] = calendars.values();
    if (first === undefined) throw new Error('A report is computed over one product at least');
    const { timeZone } = first;

    const fields = await this.fieldsOf(products, card);
    const missing = await this.missingOf(products, card, fields);
    if (missing.length > 0) return Ok({ timeZone, missing, fields, figures: null });

    const period = this.periodOf(card, days, timeZone);
    const read = await this.readEach(products, card, period);
    if (read === undefined) return Err(new ReportPeriodTooLargeError());

    const computed = figuresOfReport({
      observations: read.observations.filter((observation) => matchesFilters(observation, card.filters)),
      kind: reportMeasureOf(card.measure).kind,
      groupings: card.groupings,
      slices: period.slices,
      seconds: this.secondsIn(card, calendars, first),
      chartGroups: MAX_REPORT_CHART_GROUPS,
      chartSeries: MAX_REPORT_CHART_SERIES,
      maxGroups: MAX_REPORT_TABLE_GROUPS,
    });
    return Ok({ timeZone, missing, fields, figures: { ...computed, importedLeftOut: read.importedLeftOut, tickets: read.tickets } });
  }

  private secondsIn(card: ReportCardDefinition, calendars: ReadonlyMap<string, BusinessCalendar>, first: BusinessCalendar): ReportFiguresInput['seconds'] {
    if (card.hours !== 'BUSINESS') return elapsedSecondsBetween;
    return (start, end, productId) => businessSecondsBetween((productId === undefined ? undefined : calendars.get(productId)) ?? first, start, end);
  }

  /** What the measure saw in each product, one after the other: they share the cap, so each one may read what the ones before it left. */
  private async readEach({ productIds }: ReportedProducts, card: ReportCardDefinition, period: Omit<ReportPeriod, 'productId'>): Read<SeenInAll> {
    const all = { observations: [] as ReportObservation[], tickets: [] as ReportTicket[], importedLeftOut: false };
    let left = card.hours === 'BUSINESS' || card.measure === 'TIME_IN_STATUS' ? this.limits.slowSubjects : this.limits.subjects;
    for (const productId of productIds) {
      const read = await this.read(card, { ...period, productId }, left);
      if (read === undefined) return undefined;
      left -= read.size;
      for (const observation of read.observations) all.observations.push(madeIn(productId, observation));
      for (const ticket of read.tickets) all.tickets.push(ticket);
      all.importedLeftOut ||= read.importedLeftOut;
    }
    return all;
  }

  /** The days asked for as instants, never past now. A period that has not started is empty. */
  private periodOf({ groupings }: ReportCardDefinition, days: ReportDays, timeZone: string): Omit<ReportPeriod, 'productId'> {
    const now = this.deps.clock.now();
    const { from } = localDayOf(timeZone, days.from);
    const ends = localDayOf(timeZone, days.to).to;
    const to = ends < now ? ends : now;
    const time = groupings.find((grouping) => grouping.by === 'TIME');
    return { from, to: to < from ? from : to, now, slices: time === undefined ? [] : timeSlicesOf(timeZone, time.step, from, to) };
  }

  private async fieldsOf(products: ReportedProducts, { groupings, filters }: ReportCardDefinition): Promise<ReadonlyMap<string, ReportFieldDefinition>> {
    const ids = new Set([...groupings, ...filters].flatMap((part) => (part.by === 'CUSTOM_FIELD' ? [part.fieldId] : [])));
    const found = await Promise.all([...ids].map(async (fieldId) => [fieldId, await this.deps.catalog.fieldOf(products, fieldId)] as const));
    return new Map(found.flatMap(([fieldId, field]) => (field.isSome() ? [[fieldId, field.unwrap()] as const] : [])));
  }

  private async missingOf(products: ReportedProducts, { groupings, filters }: ReportCardDefinition, fields: ReadonlyMap<string, ReportFieldDefinition>): Promise<readonly ReportMissing[]> {
    const lost: ReportMissing[] = [];
    for (const grouping of groupings) if (grouping.by === 'CUSTOM_FIELD' && !fields.has(grouping.fieldId)) lost.push({ part: 'GROUPING', by: grouping.by, fieldId: grouping.fieldId });
    const known = await Promise.all(filters.map((filter) => this.stillExists(products, filter, fields)));
    for (const [index, filter] of filters.entries()) {
      if (known[index] === false) lost.push({ part: 'FILTER', by: filter.by, ...(filter.by === 'CUSTOM_FIELD' ? { fieldId: filter.fieldId } : {}) });
    }
    return lost;
  }

  /** Whether every value of a filter is still there. «Without» always is; the options only the product knows cannot be told. */
  private async stillExists(products: ReportedProducts, filter: ReportFilter, fields: ReadonlyMap<string, ReportFieldDefinition>): Promise<boolean> {
    const values = filter.values.filter((value) => value !== null);
    if (filter.by === 'CUSTOM_FIELD') {
      const field = fields.get(filter.fieldId);
      if (field === undefined) return false;
      if (field.type === 'CHECKBOX') return values.every((value) => value === 'true' || value === 'false');
      return values.every((value) => field.options?.has(value) ?? true);
    }
    if (!isNamed(filter.by) || values.length === 0) return true;
    const names = await this.deps.catalog.namesOf(products, filter.by, values);
    return values.every((value) => names.has(value));
  }

  private async read(card: ReportCardDefinition, period: ReportPeriod, cap: number): Read<Seen> {
    if (period.from >= period.to) return seen([], 0);
    const { subject } = reportMeasureOf(card.measure);
    if (subject === 'ESCALATIONS') return this.readEscalations(card.measure, period, cap);
    if (subject === 'REQUESTS') return this.readRequests(card.measure, period, cap);
    if (MEASURES_OF_THE_CREATED.has(card.measure)) return this.readCreated(card.measure, period, cap);
    return card.measure === 'TICKETS_OPEN' ? this.readOpen(period, cap) : this.readHistory(card.measure, period, cap);
  }

  private async readCreated(measure: ReportMeasure, { productId, from, to, now }: ReportPeriod, cap: number): Read<Seen> {
    const tickets = within(await this.deps.tickets.createdBetween(productId, from, to, cap + 1), cap);
    if (tickets === undefined) return undefined;
    if (measure === 'TICKETS_CREATED') return seen(createdTickets(tickets), tickets.length, { tickets });
    const importedLeftOut = tickets.some(({ imported }) => imported);
    return seen(measure === 'FIRST_RESPONSE_TIME' ? firstResponseTimes(tickets) : firstResponseTargets(tickets, now), tickets.length, { tickets, importedLeftOut });
  }

  private async readOpen(asked: ReportPeriod, cap: number): Read<Seen> {
    // Without a time grouping the only cut is the end of the period: what closed before it does not have to be read.
    const period = asked.slices.length > 0 ? asked : { ...asked, from: new Date(asked.to.getTime() - 1) };
    const [facts, imported] = await Promise.all([
      this.factsOf(this.deps.statuses.streamActiveBetween(period.productId, period.from, period.to, cap + 1), cap),
      this.deps.tickets.importedOpenBetween(period.productId, period.from, period.to, cap + 1),
    ]);
    if (facts === undefined || facts.length + imported.length > cap) return undefined;
    const tickets = await this.deps.tickets.ticketsOf(facts.map(({ ticketId }) => ticketId));
    return seen(openTickets(facts, imported, tickets, period), facts.length + imported.length, { tickets: [...tickets.values(), ...imported.map(({ ticket }) => ticket)] });
  }

  private async readHistory(measure: ReportMeasure, period: ReportPeriod, cap: number): Read<Seen> {
    const { productId, from, to } = period;
    const { statuses } = this.deps;
    const facts = await this.factsOf(measure === 'TIME_IN_STATUS' ? statuses.streamMeasuredBetween(productId, from, to, cap + 1) : statuses.streamActiveBetween(productId, from, to, cap + 1), cap);
    if (facts === undefined) return undefined;
    const [tickets, imported] = await Promise.all([this.deps.tickets.ticketsOf(facts.map(({ ticketId }) => ticketId)), this.deps.tickets.importedOpenBetween(productId, from, to, 1)]);
    const over = { tickets: tickets.values(), importedLeftOut: imported.length > 0 };
    switch (measure) {
      case 'TICKETS_REOPENED':
        return seen(reopenedTickets(facts, tickets, period), facts.length, over);
      case 'RESOLUTION_SLA':
        return seen(resolutionTargets(facts, tickets, period), facts.length, over);
      case 'TIME_IN_STATUS':
        return seen(timesInStatus(facts, tickets, period), facts.length, over);
      default:
        // How many were resolved and how long each one took are the same tickets.
        return seen(resolutionTimes(facts, tickets, period), facts.length, over);
    }
  }

  private async readEscalations(measure: ReportMeasure, { productId, from, to }: ReportPeriod, cap: number): Read<Seen> {
    const { escalations } = this.deps;
    if (measure === 'ESCALATIONS_OPENED') {
      const opened = within(await escalations.openedBetween(productId, from, to, cap + 1), cap);
      return opened && seen(escalationsOpened(opened), opened.length);
    }
    const closed = within(await escalations.closedBetween(productId, from, to, cap + 1), cap);
    return closed && seen(escalationsClosed(closed, measure === 'ESCALATIONS_RETURNED' ? 'RETURNED' : 'RESOLVED'), closed.length);
  }

  private async readRequests(measure: ReportMeasure, period: ReportPeriod, cap: number): Read<Seen> {
    const { productId, from, to } = period;
    if (measure === 'REQUESTS_RECEIVED') {
      const received = within(await this.deps.requests.listReceivedBetween(productId, from, to, cap + 1), cap);
      return received && seen(requestsReceived(received, period), received.length);
    }
    const waiting = within(await this.deps.requests.listWaitingBetween(productId, from, to), cap);
    return waiting && seen(measure === 'REQUESTS_SENT' ? requestsSent(waiting, period) : requestWaits(waiting, period), waiting.length);
  }

  /** The facts of a stream, or undefined when there are more than the cap: one beyond it tells, without reading them all. */
  private async factsOf(stream: AsyncIterable<TicketStatusMeasuredFact>, cap: number): Read<readonly TicketStatusMeasuredFact[]> {
    const facts: TicketStatusMeasuredFact[] = [];
    for await (const fact of stream) {
      facts.push(fact);
      if (facts.length > cap) return undefined;
    }
    return facts;
  }
}
