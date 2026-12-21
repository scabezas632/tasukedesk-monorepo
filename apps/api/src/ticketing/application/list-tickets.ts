import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { PRIORITY_RANK } from '../domain/ticket-vocabulary.js';
import { InvalidTicketQueryError } from '../domain/ticketing.errors.js';
import type { CustomFieldFilterNeedsProductError, TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import type { OriginCustomers, OriginCustomerView } from './origin-customers.js';
import type { TicketListReader, TicketListRow } from './ports/ticket-list.reader.js';
import { decodeListCursor, decodeTicketCursor, encodeListCursor, isTicketSort } from './ticket-cursor.js';
import type { TicketCursor, TicketSort } from './ticket-cursor.js';
import { slaDueKeyOf } from '../domain/ticket-sla.js';
import type { TicketListFilterQuery, TicketListFilters } from './ticket-list-filters.js';
import type { TicketSlaReadout, TicketSlaView } from './ticket-sla-readout.js';

type ListCursorWithRank = TicketCursor & { readonly priorityRank?: number; readonly slaDueKey?: Date };

/**
 * Where a row sits in the order of `sort`: what a cursor carries and what a walk continues after. `triage` orders by the nearest due instant and the last activity, `due`
 * by the nearest due instant alone.
 */
const positionOf = (sort: TicketSort, row: TicketListRow): ListCursorWithRank => ({
  createdAt: sort === 'triage' ? row.lastMessageAt : row.createdAt,
  id: row.id,
  ...(sort === 'priority' || sort === 'triage' ? { priorityRank: PRIORITY_RANK[row.priority] } : {}),
  ...(sort === 'triage' || sort === 'due' ? { slaDueKey: slaDueKeyOf(row.sla) } : {}),
});

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

/** The filters (`TicketListFilterQuery`, shared with the counts of the board) and the page. */
export interface ListTicketsQuery extends TicketListFilterQuery {
  /** An agent, authenticated with a Tasuke access token. A list is for agents. */
  readonly actor: ActorRef;
  /** `newest` (the default), `oldest`, `priority` (URGENT first, the newest first within each) `triage` (URGENT first, the longest wait first within each) or `due` (the nearest SLA due instant first). Each has cursors of its own. */
  readonly sort?: string;
  /** Tickets per page, from 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

/** A row of the list as the agent gets it: the ticket, and its SLA read at the instant of the request (ADR-0058 §4) when it shows one. */
export type TicketListItem = Omit<TicketListRow, 'sla'> & {
  readonly sla?: TicketSlaView;
  /** ADR-0147: on an internal request, the customer of the ticket it came from; `contact` stays the agent who opened it. Absent on any other ticket. */
  readonly originCustomer?: OriginCustomerView;
};

export interface TicketPage {
  readonly items: readonly TicketListItem[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListTicketsError = TicketListNotAllowedError | InvalidTicketQueryError | CustomFieldFilterNeedsProductError;

/** The size of a page (1 to 100, 25 by default) and where it starts: the two things the list of the agents and "my tickets" of a customer share. */
export function pageOf(query: { readonly limit?: number; readonly cursor?: string }): Result<{ limit: number; after: TicketCursor | undefined }, InvalidTicketQueryError> {
  const limit = query.limit ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) return Err(new InvalidTicketQueryError('limit'));
  if (query.cursor === undefined) return Ok({ limit, after: undefined });
  const cursor = decodeTicketCursor(query.cursor);
  return cursor.isNone() ? Err(new InvalidTicketQueryError('cursor')) : Ok({ limit, after: cursor.unwrap() });
}

/**
 * "Consultas" of docs/04 (the personal inbox, the queue of a team): the tickets an agent may see, newest first, a page at a time. What an agent
 * may see is the rule of `TicketAccessPolicy` written as a scope (ADR-0017, ADR-0025) and it is part of the QUERY: what they may not see is never
 * read, so nothing is filtered afterwards and a page cannot leak by being short. The filters only take tickets away from that. The pages are keyset
 * pages on `(createdAt, id)`, which no write changes, so a ticket that is assigned or answered between two pages does not move them. A page is
 * at most 100 tickets and it asks the store for one more than it shows, to know whether there is a next page. It writes nothing.
 *
 * The order is `sort` (A5): `newest` by default, `oldest`, `priority`, or `triage` (priority, then the nearest due instant of a running SLA clock, then the longest wait,
 * ADR-0058 §4); each is its own keyset and its cursor carries it, so a cursor of one sort is refused under another. The
 * exact `number`, the `priority` and the `topic` (alone, or with its subtopics: `topicScope=subtree`, ADR-0042) only take tickets away; `discarded` lists the discarded tickets instead (ADR-0024), with the same scope.
 * `breached` keeps the tickets breached at the instant of the request, `slaAtRisk` the ones at risk or breached (ADR-0074 §1) and `slaAtRiskOnly` the ones at risk and not breached
 * (ADR-0159 §6); `syncRole` the ones in the holder of
 * that role in each product (ADR-0074 §1); `due` orders by the nearest due instant alone. Every row carries its SLA read at that instant (ADR-0058 §4), unless the product's SLA is off now.
 */
export class ListTickets {
  constructor(
    private readonly reader: TicketListReader,
    /** The scope and the filters, shared with the counts of the board (ADR-0064 §5) so both read the same tickets. */
    private readonly filters: TicketListFilters,
    /** ADR-0058 §4: the SLA of each row, read at the instant of the request. */
    private readonly sla: TicketSlaReadout,
    /** ADR-0147: who the internal requests of the page are about; without it, no row says so. */
    private readonly originCustomers?: OriginCustomers,
  ) {}

  async execute(query: ListTicketsQuery): Promise<Result<TicketPage, ListTicketsError>> {
    const granted = this.filters.scopeOf(query.actor);
    if (granted.isErr()) return granted;
    const paged = this.pageOf(query);
    if (paged.isErr()) return paged;
    const resolved = await this.filters.resolve(query, granted.unwrap());
    if (resolved.isErr()) return resolved;
    const filters = resolved.unwrap();
    if (filters === undefined) return Ok({ items: [], nextCursor: null });

    const { limit, sort, after } = paged.unwrap();
    const rows = await this.reader.page({ ...filters, sort, ...(after === undefined ? {} : { after }), limit: limit + 1 });
    const shown = rows.slice(0, limit);
    const last = shown[shown.length - 1];
    const slaOf = await this.sla.viewerFor(shown.flatMap((row) => (row.sla === null ? [] : [row.productId])));
    const customerOf = await this.originCustomers?.viewerFor(query.actor, shown);
    const items = shown.map(({ sla, ...row }): TicketListItem => {
      const view = slaOf(row.productId, sla);
      const originCustomer = customerOf?.(row.id);
      return { ...row, ...(view === undefined ? {} : { sla: view }), ...(originCustomer === undefined ? {} : { originCustomer }) };
    });
    return Ok({ items, nextCursor: rows.length > limit && last !== undefined ? encodeListCursor({ sort, ...positionOf(sort, last) }) : null });
  }

  /** The order, the size and the start of the page: a cursor of another sort is not this list's. */
  private pageOf(query: ListTicketsQuery): Result<{ limit: number; sort: TicketSort; after: ListCursorWithRank | undefined }, InvalidTicketQueryError> {
    if (query.sort !== undefined && !isTicketSort(query.sort)) return Err(new InvalidTicketQueryError('sort'));
    const sort: TicketSort = query.sort ?? 'newest';
    const paged = pageOf(query.limit === undefined ? {} : { limit: query.limit });
    if (paged.isErr()) return paged;
    const { limit } = paged.unwrap();
    if (query.cursor === undefined) return Ok({ limit, sort, after: undefined });
    const cursor = decodeListCursor(query.cursor);
    if (cursor.isNone() || cursor.unwrap().sort !== sort) return Err(new InvalidTicketQueryError('cursor')); // a cursor of another sort is not this list's
    const { createdAt, id, priorityRank, slaDueKey } = cursor.unwrap();
    return Ok({ limit, sort, after: { createdAt, id, ...(priorityRank === undefined ? {} : { priorityRank }), ...(slaDueKey === undefined ? {} : { slaDueKey }) } });
  }
}
