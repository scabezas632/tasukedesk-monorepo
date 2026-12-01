import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { dayOfWall, firstInstantAtOrAfter, isKnownTimeZone, isoWeekdayOfDay, MS_PER_DAY, wallOf } from '../../shared/kernel/zoned-time.js';
import { InvalidTicketQueryError } from '../domain/ticketing.errors.js';
import type { CustomFieldFilterNeedsProductError, TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import { STATUS_COUNT_CAP } from './count-tickets-by-status.js';
import type { TicketCountCriteria, TicketCountDimension, TicketGroupCountRow } from './ports/ticket-list.reader.js';
import type { TicketListReader } from './ports/ticket-list.reader.js';
import { instantOf } from './ticket-list-filters.js';
import type { TicketListFilterQuery, TicketListFilters } from './ticket-list-filters.js';

/** ADR-0128 §3: every count of `count_tickets`, the total and each group, stops at the cap of the board's counts (`STATUS_COUNT_CAP`); past it the count says `capped`. */
export const TICKET_COUNT_CAP = STATUS_COUNT_CAP;
/** ADR-0128 §4: the most periods one answer holds, so that it is bounded: a year of weeks (an ISO year has 52 or 53) or two years of months. */
export const MAX_COUNT_WEEKS = 53;
export const MAX_COUNT_MONTHS = 24;

/** The dimensions of the ticket a count is grouped by; the period groups need the range of their own date. */
export const COUNT_DIMENSION_GROUPS = ['statusCategory', 'status', 'priority', 'topic', 'product', 'assignee'] as const;
export const COUNT_PERIOD_GROUPS = ['createdWeek', 'createdMonth', 'solvedWeek', 'solvedMonth'] as const;
export type CountDimensionGroup = (typeof COUNT_DIMENSION_GROUPS)[number];
export type CountPeriodGroup = (typeof COUNT_PERIOD_GROUPS)[number];
export type CountGroupBy = CountDimensionGroup | CountPeriodGroup;

const DIMENSION_OF: Readonly<Record<CountDimensionGroup, TicketCountDimension>> = {
  statusCategory: 'statusCategory',
  status: 'statusId',
  priority: 'priority',
  topic: 'topicId',
  product: 'productId',
  assignee: 'assigneeId',
};

/** ADR-0128 §3: the filters of the list as the board takes them, without what only a page or one ticket has (the exact numbers, one status, the columns of the inbox). */
export interface CountTicketsQuery extends Omit<TicketListFilterQuery, 'number' | 'zendeskNumber' | 'statusId' | 'customFieldColumns'> {
  /** An agent, authenticated with a Tasuke access token, like the list. */
  readonly actor: ActorRef;
  readonly groupBy?: CountGroupBy;
  /** The zone the periods are cut in: the agent's own (the caller reads it); UTC when it is not one `Intl` knows. */
  readonly timeZone: string;
}

/** One count: at most `TICKET_COUNT_CAP`, and whether it reached it (there may be more). */
export interface TicketCount {
  readonly count: number;
  readonly capped: boolean;
}

/**
 * One group. `key` is the value of a dimension (the category or priority word, or an id; `null` for a ticket without a topic or an assignee) or, for a period, its
 * start as a local date in the zone (`2026-11-02` for a week, `2026-11` for a month), with `start`, the instant it begins at. `productId` is the product a status or
 * a topic belongs to (their names repeat between products), `null` otherwise.
 */
export interface TicketCountGroup extends TicketCount {
  readonly key: string | null;
  readonly productId: string | null;
  readonly start?: Date;
}

export interface TicketCounts {
  readonly total: TicketCount;
  /** Only when a group was asked: the biggest first (ties by key, the empty one last) for a dimension, every period in order, zero included, for a period. */
  readonly groups?: readonly TicketCountGroup[];
  /** The zone the periods were cut in. */
  readonly timeZone: string;
}

export type CountTicketsError = TicketListNotAllowedError | InvalidTicketQueryError | CustomFieldFilterNeedsProductError;

const capped = (n: number): TicketCount => ({ count: Math.min(n, TICKET_COUNT_CAP), capped: n >= TICKET_COUNT_CAP });

/** The date a period group cuts, with its two range fields, its unit and the most periods of the answer. */
const PERIODS: Readonly<Record<CountPeriodGroup, { readonly date: 'createdAt' | 'solvedAt'; readonly from: 'createdFrom' | 'solvedFrom'; readonly to: 'createdTo' | 'solvedTo'; readonly unit: 'week' | 'month'; readonly max: number }>> = {
  createdWeek: { date: 'createdAt', from: 'createdFrom', to: 'createdTo', unit: 'week', max: MAX_COUNT_WEEKS },
  createdMonth: { date: 'createdAt', from: 'createdFrom', to: 'createdTo', unit: 'month', max: MAX_COUNT_MONTHS },
  solvedWeek: { date: 'solvedAt', from: 'solvedFrom', to: 'solvedTo', unit: 'week', max: MAX_COUNT_WEEKS },
  solvedMonth: { date: 'solvedAt', from: 'solvedFrom', to: 'solvedTo', unit: 'month', max: MAX_COUNT_MONTHS },
};

const isPeriodGroup = (groupBy: CountGroupBy): groupBy is CountPeriodGroup => groupBy in PERIODS;

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/**
 * The periods of a range in a zone: the instant each starts at, from the one that holds `from` to the first start at or after `to` (the end of the last period), and
 * the local date each is labelled with. Weeks start on Monday (ISO 8601). A start is the first instant of its local midnight (`firstInstantAtOrAfter`), so a change of
 * offset inside the range moves it, never the date. `undefined` when the range holds more than `max` periods.
 */
function periodsOf(unit: 'week' | 'month', timeZone: string, from: Date, to: Date, max: number): { readonly starts: readonly Date[]; readonly labels: readonly string[] } | undefined {
  const wall = wallOf(timeZone, from.getTime());
  const day = dayOfWall(wall);
  // The local calendar of each period start, as a wall value (local midnight read as UTC).
  const startWallOf = (index: number): number => {
    if (unit === 'week') return (day - (isoWeekdayOfDay(day) - 1) + 7 * index) * MS_PER_DAY;
    const first = new Date(wall);
    return Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + index, 1);
  };
  const labelOf = (startWall: number): string => {
    const local = new Date(startWall);
    const month = `${pad(local.getUTCFullYear(), 4)}-${pad(local.getUTCMonth() + 1)}`;
    return unit === 'week' ? `${month}-${pad(local.getUTCDate())}` : month;
  };
  const starts: Date[] = [];
  const labels: string[] = [];
  for (let index = 0; ; index += 1) {
    const startWall = startWallOf(index);
    const start = new Date(firstInstantAtOrAfter(timeZone, startWall));
    starts.push(start);
    if (start >= to) return starts.length - 1 > max ? undefined : { starts, labels }; // `start` ends the last period
    if (starts.length > max) return undefined;
    labels.push(labelOf(startWall));
  }
}

/**
 * ADR-0128 §3, §4: how many tickets the agent's list would show with the same filters, by a dimension of the ticket (category, status, priority, topic, product,
 * assignee) or by period (week or month of the creation or of the last resolution), exact, each count stopping at `TICKET_COUNT_CAP`. The scope and the filters are the
 * LIST's (`TicketListFilters`), resolved the same way and applied in the query, so an agent never counts a ticket they could not list. It carries no data of any ticket
 * and writes nothing.
 *
 * A period group needs both ends of the range of its own date and at most `MAX_COUNT_WEEKS` weeks or `MAX_COUNT_MONTHS` months, or the query is refused naming the
 * field to add or to bring in. The first period starts at the start of the one that holds `from` (nothing is clipped; the filter itself leaves out what is before `from`),
 * every period is in the answer with its start, empty ones with zero. The periods are cut in `timeZone`, UTC when it is not a zone `Intl` knows, and the answer says which.
 */
export class CountTickets {
  constructor(
    private readonly reader: TicketListReader,
    private readonly filters: TicketListFilters,
  ) {}

  async execute(query: CountTicketsQuery): Promise<Result<TicketCounts, CountTicketsError>> {
    const granted = this.filters.scopeOf(query.actor);
    if (granted.isErr()) return granted;
    const resolved = await this.filters.resolve(query, granted.unwrap()); // the list's filters; `groupBy` and `timeZone` are not among them
    if (resolved.isErr()) return resolved;
    const filters: TicketCountCriteria | undefined = resolved.unwrap();
    const timeZone = isKnownTimeZone(query.timeZone) ? query.timeZone : 'UTC';

    if (query.groupBy !== undefined && isPeriodGroup(query.groupBy)) return this.byPeriod(query.groupBy, query, filters, timeZone);
    if (filters === undefined) return Ok({ total: capped(0), ...(query.groupBy === undefined ? {} : { groups: [] }), timeZone }); // no role in any product: nothing to read
    // Every ticket has a category, so the groups of one add up to the total.
    const rows = await this.reader.countGrouped(filters, query.groupBy === undefined ? 'statusCategory' : DIMENSION_OF[query.groupBy]);
    const total = capped(rows.reduce((sum, row) => sum + row.count, 0));
    return Ok({ total, ...(query.groupBy === undefined ? {} : { groups: [...rows].sort(biggestFirst).map((row) => ({ key: row.key, productId: row.productId, ...capped(row.count) })) }), timeZone });
  }

  private async byPeriod(groupBy: CountPeriodGroup, query: CountTicketsQuery, filters: TicketCountCriteria | undefined, timeZone: string): Promise<Result<TicketCounts, InvalidTicketQueryError>> {
    const period = PERIODS[groupBy];
    // The list's own parse has accepted both ends, if they are given (`resolve` refused a value that is not an instant).
    const [from, to] = [query[period.from] === undefined ? undefined : instantOf(query[period.from] as string), query[period.to] === undefined ? undefined : instantOf(query[period.to] as string)];
    if (from === undefined) return Err(new InvalidTicketQueryError(period.from));
    if (to === undefined) return Err(new InvalidTicketQueryError(period.to));
    const periods = periodsOf(period.unit, timeZone, from, to, period.max);
    if (periods === undefined) return Err(new InvalidTicketQueryError(period.to));
    const counts = filters === undefined ? periods.labels.map(() => 0) : await this.reader.countByBuckets(filters, period.date, periods.starts);
    return Ok({
      total: capped(counts.reduce((sum, count) => sum + count, 0)),
      groups: periods.labels.map((label, index) => ({ key: label, productId: null, start: periods.starts[index] as Date, ...capped(counts[index] ?? 0) })),
      timeZone,
    });
  }
}

/** The biggest group first; a tie by the key, the empty one last, so the answer is the same every time. */
function biggestFirst(a: TicketGroupCountRow, b: TicketGroupCountRow): number {
  if (a.count !== b.count) return b.count - a.count;
  if (a.key === b.key) return (a.productId ?? '') < (b.productId ?? '') ? -1 : (a.productId ?? '') > (b.productId ?? '') ? 1 : 0;
  if (a.key === null) return 1;
  if (b.key === null) return -1;
  return a.key < b.key ? -1 : 1;
}
