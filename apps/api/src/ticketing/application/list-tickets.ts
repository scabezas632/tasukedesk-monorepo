import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { PRIORITY_RANK } from '../domain/ticket-vocabulary.js';
import { InvalidTicketQueryError } from '../domain/ticketing.errors.js';
import type { CustomFieldFilterNeedsProductError, TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import type { OriginCustomers, OriginCustomerView } from './origin-customers.js';
import type { TicketListReader, TicketListRow } from './ports/ticket-list.reader.js';
import { decodeColumnCursor, decodeListCursor, decodeTicketCursor, encodeColumnCursor, encodeListCursor, isColumnOrderSort, isColumnSort, isSortDirection, isTicketSort } from './ticket-cursor.js';
import type { ColumnOrderSort, SortDirection, TicketCursor, TicketSort } from './ticket-cursor.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentNamesDirectory } from './ports/agent.directory.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
import type { StatusBoardDirectory } from './ports/status-board.directory.js';
import type { TicketColumnOrder, TicketListCriteria } from './ports/ticket-list.reader.js';
import { assigneeGroupsOf, statusGroupsOf } from './ticket-column-order.js';
import type { ResolvedTicketFilters } from './ticket-list-filters.js';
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
  /**
   * ADR-0161 §5, §9: `asc` (the default of the orders of a column) or `desc`, for `priority` and `due` (which without it are what they were), `subject`, `status`, `assignee`,
   * `lastMessage` and `customField`: the tickets without a value last in both directions, a tie in the order of `triage`. For any other order it is refused (`direction`).
   */
  readonly direction?: string;
  /** ADR-0161 §9: the field `sort=customField` orders by: a field of the product asked, not archived. Refused (`sortCustomFieldId`) with another order. */
  readonly sortCustomFieldId?: string;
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

/** What the orders by status, assignee and custom field read, each through a port of its own so that the ones that read less stay narrow (ADR-0161 §5, §9). */
export interface ColumnOrderDirectories {
  readonly agentNames: AgentNamesDirectory;
  readonly statuses: StatusBoardDirectory;
  readonly customFields: Pick<CustomFieldFormDirectory, 'catalogOf'>;
}

/** An order by a column, validated: which, in which direction and, for `customField`, which field. */
interface ColumnRequest {
  readonly sort: ColumnOrderSort;
  readonly direction: SortDirection;
  readonly fieldId?: string;
}

/**
 * ADR-0161 §9: whether the query asks an order by a column, and whether what it gives is coherent. `direction` is only for `priority`, `due` and the orders of a column;
 * `sortCustomFieldId` only for `customField`, which needs a product. A 422 names what is wrong. `undefined`: the orders of before, untouched.
 */
function columnRequestOf(query: ListTicketsQuery): Result<ColumnRequest | undefined, InvalidTicketQueryError> {
  const { sort, direction, sortCustomFieldId } = query;
  if (sort !== undefined && !isTicketSort(sort) && !isColumnSort(sort)) return Err(new InvalidTicketQueryError('sort'));
  if (direction !== undefined && (!isSortDirection(direction) || sort === undefined || !isColumnOrderSort(sort))) return Err(new InvalidTicketQueryError('direction'));
  if (sortCustomFieldId !== undefined && sort !== 'customField') return Err(new InvalidTicketQueryError('sortCustomFieldId'));
  if (sort === undefined || !isColumnOrderSort(sort) || ((sort === 'priority' || sort === 'due') && direction === undefined)) return Ok(undefined);
  const way: SortDirection = direction !== undefined && isSortDirection(direction) ? direction : 'asc';
  if (sort !== 'customField') return Ok({ sort, direction: way });
  if (query.productId === undefined) return Err(new InvalidTicketQueryError('productId'));
  const fieldId = sortCustomFieldId === undefined ? undefined : canonicalUuid(sortCustomFieldId);
  return fieldId === undefined ? Err(new InvalidTicketQueryError('sortCustomFieldId')) : Ok({ sort, direction: way, fieldId });
}

/** The products whose statuses an order reads: the one asked, or every product the scope reaches. */
const productsOf = (filters: ResolvedTicketFilters): readonly string[] => (filters.productId === undefined ? [...new Set([...filters.scope.wholeProductIds, ...filters.scope.memberProductIds])] : [filters.productId]);

/** Both lists when both are given, else the one given: the statuses a ticket must be in to pass every filter on them. */
const intersect = (a: readonly string[] | undefined, b: readonly string[] | undefined): readonly string[] | undefined => (a === undefined ? b : b === undefined ? a : a.filter((id) => b.includes(id)));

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
    /** ADR-0161 §5, §9: what the orders by status, assignee and custom field resolve names and options with; without it those orders are refused (`sort`). */
    private readonly columns?: ColumnOrderDirectories,
  ) {}

  async execute(query: ListTicketsQuery): Promise<Result<TicketPage, ListTicketsError>> {
    const granted = this.filters.scopeOf(query.actor);
    if (granted.isErr()) return granted;
    const requested = columnRequestOf(query);
    if (requested.isErr()) return requested;
    if (requested.unwrap() !== undefined) return this.executeByColumn(query, requested.unwrap() as ColumnRequest, granted.unwrap());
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
    const items = await this.itemsOf(query.actor, shown);
    return Ok({ items, nextCursor: rows.length > limit && last !== undefined ? encodeListCursor({ sort, ...positionOf(sort, last) }) : null });
  }

  /** The rows of a page as the agent gets them: each with its SLA read now and, on an internal request, who it is about. */
  private async itemsOf(actor: ActorRef, shown: readonly TicketListRow[]): Promise<TicketListItem[]> {
    const slaOf = await this.sla.viewerFor(shown.flatMap((row) => (row.sla === null ? [] : [row.productId])));
    const customerOf = await this.originCustomers?.viewerFor(actor, shown);
    return shown.map(({ sla, ...row }): TicketListItem => {
      const view = slaOf(row.productId, sla);
      const originCustomer = customerOf?.(row.id);
      return { ...row, ...(view === undefined ? {} : { sla: view }), ...(originCustomer === undefined ? {} : { originCustomer }) };
    });
  }

  /**
   * ADR-0161 §5, §9: the page in the order of a column. The use case turns names, statuses and options into ordered ids (the reader knows no names), asks the store for one
   * row more than it shows and answers a cursor of the order, the direction and the id of the last row: its subject, name or value is read again, WITHIN the scope of
   * the agent, so the cursor tells nobody what a ticket they may not see holds, and a last row that is no longer visible is a cursor that is no longer valid (422).
   */
  private async executeByColumn(query: ListTicketsQuery, request: ColumnRequest, scope: Awaited<ReturnType<TicketListFilters['scopeOf']>> extends infer R ? (R extends { unwrap(): infer V } ? V : never) : never): Promise<Result<TicketPage, ListTicketsError>> {
    const paged = pageOf(query.limit === undefined ? {} : { limit: query.limit });
    if (paged.isErr()) return paged;
    const { limit } = paged.unwrap();
    let cursorId: string | undefined;
    if (query.cursor !== undefined) {
      const cursor = decodeColumnCursor(query.cursor);
      if (cursor.isNone() || cursor.unwrap().sort !== request.sort || cursor.unwrap().direction !== request.direction || cursor.unwrap().fieldId !== request.fieldId) return Err(new InvalidTicketQueryError('cursor')); // a cursor of another order is not this list's
      cursorId = cursor.unwrap().id;
    }
    const resolved = await this.filters.resolve(query, scope);
    if (resolved.isErr()) return resolved;
    const filters = resolved.unwrap();
    if (filters === undefined) return Ok({ items: [], nextCursor: null });
    const ordered = await this.orderOf(request, filters);
    if (ordered.isErr()) return ordered;
    const { order, criteria } = ordered.unwrap();
    let columnAfter: TicketListRow | undefined;
    if (cursorId !== undefined) {
      // The scope is part of this read too: the last row is read as any page reads, and what the agent may not see is not read.
      const found = await this.reader.rowsByIds({ scope: filters.scope, ...(filters.discarded === undefined ? {} : { discarded: filters.discarded }), ...(request.fieldId === undefined ? {} : { customFieldColumns: [request.fieldId] }) }, [cursorId]);
      columnAfter = found[0];
      if (columnAfter === undefined) return Err(new InvalidTicketQueryError('cursor'));
    }
    const rows = await this.reader.page({ ...criteria, columnOrder: order, ...(columnAfter === undefined ? {} : { columnAfter }), limit: limit + 1 });
    const shown = rows.slice(0, limit);
    const last = shown[shown.length - 1];
    const items = await this.itemsOf(query.actor, shown);
    const next = rows.length > limit && last !== undefined ? encodeColumnCursor({ sort: request.sort, direction: request.direction, ...(request.fieldId === undefined ? {} : { fieldId: request.fieldId }), id: last.id }) : null;
    return Ok({ items, nextCursor: next });
  }

  /** The order as data for the reader, and the criteria with what the order adds to the filters (never anything that widens them). */
  private async orderOf(request: ColumnRequest, filters: ResolvedTicketFilters): Promise<Result<{ order: TicketColumnOrder; criteria: Omit<TicketListCriteria, 'limit'> }, InvalidTicketQueryError>> {
    const { sort, direction } = request;
    if (sort === 'priority' || sort === 'subject' || sort === 'due' || sort === 'lastMessage') {
      // The `es` collation of the subject cannot bound the TEXT condition by category with an index of the store; the same condition by the ids of those statuses (binary) can.
      return Ok({ order: { by: sort, direction }, criteria: sort === 'subject' ? await this.withStatusIdsOfCategories(filters) : filters });
    }
    if (sort === 'status') {
      if (this.columns === undefined) return Err(new InvalidTicketQueryError('sort'));
      const places = await this.columns.statuses.statusesOf(productsOf(filters));
      const statusIds = intersect(filters.statusIds, filters.statusId === undefined ? undefined : [filters.statusId]);
      return Ok({ order: { by: 'status', groups: statusGroupsOf(places, { direction, ...(filters.statusCategories === undefined ? {} : { categories: filters.statusCategories }), ...(statusIds === undefined ? {} : { statusIds }) }) }, criteria: filters });
    }
    if (sort === 'assignee') {
      if (this.columns === undefined) return Err(new InvalidTicketQueryError('sort'));
      const inUse = await this.reader.assigneeIdsInUse(); // who holds tickets: a distinct over an index, so only their names are asked
      const asked = filters.assignees === undefined ? undefined : filters.assignees.flatMap((assignee) => (assignee === 'UNASSIGNED' ? [] : [assignee.agentId]));
      const agents = asked === undefined ? inUse : inUse.filter((id) => asked.includes(id));
      const names = await this.columns.agentNames.displayNamesOf(agents);
      return Ok({ order: { by: 'assignee', groups: assigneeGroupsOf(agents, names, direction) }, criteria: filters });
    }
    if (this.columns === undefined || filters.productId === undefined || request.fieldId === undefined) return Err(new InvalidTicketQueryError('sortCustomFieldId'));
    const field = (await this.columns.customFields.catalogOf(filters.productId)).find((candidate) => candidate.fieldId === request.fieldId);
    if (field === undefined || field.archived) return Err(new InvalidTicketQueryError('sortCustomFieldId'));
    const order: TicketColumnOrder = { by: 'customField', direction, field: { fieldId: field.fieldId, type: field.type, options: (field.options ?? []).map((option) => option.value) } };
    return Ok({ order, criteria: field.type === 'TEXT' ? await this.withStatusIdsOfCategories(filters) : filters });
  }

  /** The criteria with the statuses of the categories asked as ids too (an intersection with any statuses already asked): the same tickets, a condition the collation does not blunt. */
  private async withStatusIdsOfCategories(filters: ResolvedTicketFilters): Promise<ResolvedTicketFilters> {
    if (this.columns === undefined || filters.statusCategories === undefined) return filters;
    const places = await this.columns.statuses.statusesOf(productsOf(filters));
    const ofCategories = places.filter((place) => (filters.statusCategories as readonly string[]).includes(place.category)).map((place) => place.statusId);
    return { ...filters, statusIds: intersect(filters.statusIds, ofCategories) ?? ofCategories };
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
