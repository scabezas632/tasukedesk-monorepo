import { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { BusinessCalendar } from '../../shared/kernel/business-calendar.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductCalendarReader } from './ports/product-calendar.reader.js';
import type { ProductNameReader } from './ports/product-name.reader.js';
import type { StatusNamesLookup } from './ports/status-names.lookup.js';
import type { TicketStatusFact, TicketStatusFactStore } from './ports/ticket-status-fact.store.js';
import type { TicketTimeInStatusAccess } from './ports/ticket-time-in-status.access.js';
import { businessSecondsBetween } from './time-in-status-metrics.js';
import { measuredIntervals, statusIntervalsOf } from './ticket-status-intervals.js';
import type { StatusInterval } from './ticket-status-intervals.js';

/** What the view reads of the status projection: one fact by ticket. */
export type TicketStatusFactReader = Pick<TicketStatusFactStore, 'factOf'>;

export interface GetTicketTimeInStatusQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
}

/** `MEASURED`: the ticket has intervals; `IMPORTED`: excluded for good (decision 7); `PENDING`: the projection has not seen the ticket yet. */
export type TicketMeasurement = 'MEASURED' | 'IMPORTED' | 'PENDING';

/** One stretch of a ticket in a state. `seconds` and `businessSeconds` are null for a stretch nothing measures (CLOSED, a discard nothing ended); business is also null with no product (triage). */
export interface TimeInStatusIntervalView {
  readonly kind: 'STATUS' | 'TRIAGE' | 'DISCARDED';
  readonly statusId: string | null;
  readonly statusName: string | null;
  readonly statusCategory: StatusCategory | null;
  readonly enteredAt: string;
  readonly exitedAt: string | null;
  readonly seconds: number | null;
  readonly businessSeconds: number | null;
}

export interface TimeInStatusTotalView {
  readonly statusId: string;
  readonly statusName: string | null;
  readonly statusCategory: StatusCategory;
  readonly seconds: number;
  readonly businessSeconds: number;
}

/** The section of the ticket a move came from (decisions 9 and 14): its number, its product and its intervals, never any other field of the ticket. */
export interface TimeInStatusOriginView {
  readonly kind: 'MOVE';
  readonly ticketId: string;
  readonly number: string;
  readonly productId: string;
  readonly productName: string | null;
  readonly intervals: readonly TimeInStatusIntervalView[];
}

export interface TicketTimeInStatusView {
  readonly ticketId: string;
  readonly measurement: TicketMeasurement;
  readonly intervals: readonly TimeInStatusIntervalView[];
  readonly totals: readonly TimeInStatusTotalView[];
  readonly origin: TimeInStatusOriginView | null;
}

/** What a view reads of a product: the names of its statuses and its calendar, once per product however many intervals it has. */
interface ProductFigures {
  readonly names: ReadonlyMap<string, string>;
  readonly calendar: BusinessCalendar | undefined;
}

/**
 * ADR-0114: the time a ticket spent in each status, for whoever may read the ticket (ADR-0063, decided by the access port, never by a role of the report): the
 * intervals in order with their status names, the total per status, in wall-clock and in business seconds with the calendar the product has now (decision 13,
 * also with its SLA off). A ticket made by a move also carries its direct origin's intervals, with the fields of decision 9 only and with no role asked in the
 * origin's product (decision 14: one level; the origin of the origin is reached by opening the origin). It writes nothing and holds no personal data.
 */
export class GetTicketTimeInStatus {
  constructor(
    private readonly facts: TicketStatusFactReader,
    private readonly access: TicketTimeInStatusAccess,
    private readonly statusNames: StatusNamesLookup,
    private readonly calendars: ProductCalendarReader,
    private readonly productNames: ProductNameReader,
    private readonly clock: Clock,
  ) {}

  async execute(query: GetTicketTimeInStatusQuery): Promise<Result<TicketTimeInStatusView, TicketNotFoundError>> {
    const ticketId = canonicalUuid(query.ticketId);
    const readable = ticketId === undefined ? undefined : await this.access.readable(query.actor, ticketId);
    if (readable === undefined || readable.isNone()) return Err(new TicketNotFoundError());
    const id = readable.unwrap().ticketId;

    const found = await this.facts.factOf(id);
    if (found.isNone()) return Ok({ ticketId: id, measurement: 'PENDING', intervals: [], totals: [], origin: null });
    const fact = found.unwrap();
    if (fact.excluded) return Ok({ ticketId: id, measurement: 'IMPORTED', intervals: [], totals: [], origin: null });

    const now = this.clock.now();
    const intervals = statusIntervalsOf(fact.marks, now);
    const products = await this.figuresOf(intervals.map((interval) => interval.productId));
    return Ok({
      ticketId: id,
      measurement: 'MEASURED',
      intervals: intervals.map((interval) => intervalView(interval, products, now)),
      totals: totalsOf(fact, intervals, products, now),
      origin: await this.originOf(fact, now),
    });
  }

  /** Decision 14: the direct origin only. Its number and product come from the access port with no check on the actor, because the actor may read the destination. */
  private async originOf(fact: TicketStatusFact, now: Date) {
    if (fact.origin === null) return null;
    const originId = canonicalUuid(fact.origin.ticketId) ?? fact.origin.ticketId;
    const summary = await this.access.summaryOf(originId);
    if (summary.isNone()) return null;
    const { number, productId } = summary.unwrap();
    const found = await this.facts.factOf(originId);
    const originFact = found.isSome() && !found.unwrap().excluded ? found.unwrap() : undefined;
    const intervals = originFact === undefined ? [] : statusIntervalsOf(originFact.marks, now);
    const products = await this.figuresOf(intervals.map((interval) => interval.productId));
    const productName = (await this.productNames.namesOf([productId])).get(productId) ?? null;
    return { kind: 'MOVE' as const, ticketId: originId, number, productId, productName, intervals: intervals.map((interval) => intervalView(interval, products, now)) };
  }

  private async figuresOf(productIds: readonly (string | null)[]): Promise<ReadonlyMap<string, ProductFigures>> {
    const figures = new Map<string, ProductFigures>();
    for (const productId of new Set(productIds)) {
      if (productId === null) continue;
      const [names, calendar] = await Promise.all([this.statusNames.namesOf(productId), this.calendars.calendarOf(productId)]);
      figures.set(productId, { names, calendar: calendar.isSome() ? calendar.unwrap() : undefined });
    }
    return figures;
  }
}

/** The end an open interval is measured to: now, never before it started. */
const endOf = (interval: StatusInterval, now: Date): Date => interval.exitedAt ?? new Date(Math.max(now.getTime(), interval.enteredAt.getTime()));

const intervalView = (interval: StatusInterval, products: ReadonlyMap<string, ProductFigures>, now: Date): TimeInStatusIntervalView => {
  const figures = interval.productId === null ? undefined : products.get(interval.productId);
  const calendar = figures?.calendar;
  return {
    kind: interval.kind,
    statusId: interval.statusId,
    statusName: interval.statusId === null ? null : (figures?.names.get(interval.statusId) ?? null),
    statusCategory: interval.statusCategory,
    enteredAt: interval.enteredAt.toISOString(),
    exitedAt: interval.exitedAt === null ? null : interval.exitedAt.toISOString(),
    seconds: interval.seconds,
    businessSeconds: interval.seconds !== null && calendar !== undefined ? businessSecondsBetween(calendar, interval.enteredAt, endOf(interval, now)) : null,
  };
};

/** The total of each status the ticket spent measured time in (`measuredIntervals`: never triage, a discard, CLOSED or a status with no category), in first-seen order. */
const totalsOf = (fact: TicketStatusFact, intervals: readonly StatusInterval[], products: ReadonlyMap<string, ProductFigures>, now: Date): TimeInStatusTotalView[] => {
  if (fact.productId === null) return [];
  const figures = products.get(fact.productId);
  const totals = new Map<string, { statusCategory: StatusCategory; seconds: number; businessSeconds: number }>();
  for (const interval of measuredIntervals(intervals, fact.productId, now)) {
    const total = totals.get(interval.statusId) ?? { statusCategory: interval.statusCategory, seconds: 0, businessSeconds: 0 };
    total.seconds += Math.floor((interval.end.getTime() - interval.start.getTime()) / 1000);
    total.businessSeconds += figures?.calendar === undefined ? 0 : businessSecondsBetween(figures.calendar, interval.start, interval.end);
    totals.set(interval.statusId, total);
  }
  return [...totals].map(([statusId, total]) => ({ statusId, statusName: figures?.names.get(statusId) ?? null, ...total }));
};
