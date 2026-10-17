import type { TicketsListParams } from '@tasuke/sdk';
import type { View } from './navigation';

export const STATUS_CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] as const;
export const PRIORITIES = ['URGENT', 'HIGH', 'NORMAL', 'LOW'] as const;
/** The orders of the inbox, in the order the select lists them: the one it opens by first. */
export const SORTS = ['triage', 'newest', 'oldest', 'priority'] as const;

export type StatusCategoryName = (typeof STATUS_CATEGORIES)[number];
export type PriorityName = (typeof PRIORITIES)[number];
export type Sort = (typeof SORTS)[number];

/** What the filter bar holds. `assignee` is `me`, `unassigned` or an agent id; the ids of the rest are the ones of the directory. */
export interface Filters {
  readonly status?: StatusCategoryName;
  readonly assignee?: string;
  readonly priority?: PriorityName;
  readonly topicId?: string;
  /** ADR-0042: `subtree` also lists the tickets of every topic under `topicId`. Only meaningful with a topic. */
  readonly topicScope?: 'subtree';
  readonly teamId?: string;
  readonly sort: Sort;
  readonly number?: string;
  /** The customer of the history (ADR-0032, updated): an id the agent got from a ticket, kept in the address as `customer`. */
  readonly contactId?: string;
  /** ADR-0058 §4: «Vencidos», the tickets whose SLA is breached by now. Kept in the address as `breached=true`. */
  readonly breached?: true;
}

/** The inbox opens by triage (user decision, 2026-10-08): by priority and, within each, the SLA due first (ADR-0058 §4), then the ticket that has waited longest. The API orders it. */
export const DEFAULT_SORT: Sort = 'triage';
export const DEFAULT_FILTERS: Filters = { sort: DEFAULT_SORT };
export const PAGE_SIZE = 30;

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** The ticket number as the API wants it (`IBU-1042`) from what the agent typed (`ibu 1042`, `IBU1042`); `undefined` when it is not one. */
export function normalizeNumber(typed: string): string | undefined {
  const match = /^([A-Za-z]{2,5})[\s-]*([1-9][0-9]{0,14})$/.exec(typed.trim());
  return match === null ? undefined : `${(match[1] ?? '').toUpperCase()}-${match[2] ?? ''}`;
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const oneOf = <T extends string>(value: unknown, options: readonly T[]): T | undefined => options.find((option) => option === value);
const id = (value: unknown): string | undefined => {
  const candidate = text(value);
  return candidate !== undefined && UUID.test(candidate) ? candidate : undefined;
};

/** Reads the filters from the address. A value it does not know is dropped, not passed on, and so is «Vencidos» on the discarded list, where no clock runs. */
export function filtersFromRoute(query: Record<string, unknown>, view?: View): Filters {
  const assignee = oneOf(query.assignee, ['me', 'unassigned'] as const) ?? id(query.assignee);
  const typedNumber = text(query.q);
  const status = oneOf(query.status, STATUS_CATEGORIES);
  const priority = oneOf(query.priority, PRIORITIES);
  const topicId = id(query.topic);
  const topicScope = topicId === undefined ? undefined : oneOf(query.topicScope, ['subtree'] as const);
  const teamId = id(query.team);
  const number = typedNumber === undefined ? undefined : normalizeNumber(typedNumber);
  const contactId = id(query.customer);
  const breached = query.breached === 'true' && view !== 'discarded' ? true : undefined;
  return {
    sort: oneOf(query.sort, SORTS) ?? DEFAULT_SORT,
    ...(status === undefined ? {} : { status }),
    ...(assignee === undefined ? {} : { assignee }),
    ...(priority === undefined ? {} : { priority }),
    ...(topicId === undefined ? {} : { topicId }),
    ...(topicScope === undefined ? {} : { topicScope }),
    ...(teamId === undefined ? {} : { teamId }),
    ...(number === undefined ? {} : { number }),
    ...(contactId === undefined ? {} : { contactId }),
    ...(breached === undefined ? {} : { breached }),
  };
}

/** Writes only what differs from the defaults. */
export function filtersToRoute(filters: Filters): Record<string, string> {
  return {
    ...(filters.sort === DEFAULT_SORT ? {} : { sort: filters.sort }),
    ...(filters.status === undefined ? {} : { status: filters.status }),
    ...(filters.assignee === undefined ? {} : { assignee: filters.assignee }),
    ...(filters.priority === undefined ? {} : { priority: filters.priority }),
    ...(filters.topicId === undefined ? {} : { topic: filters.topicId }),
    ...(filters.topicId === undefined || filters.topicScope === undefined ? {} : { topicScope: filters.topicScope }),
    ...(filters.teamId === undefined ? {} : { team: filters.teamId }),
    ...(filters.number === undefined ? {} : { q: filters.number }),
    ...(filters.contactId === undefined ? {} : { customer: filters.contactId }),
    ...(filters.breached === true ? { breached: 'true' } : {}),
  };
}

/** Whether any filter narrows the list. The sort is not a filter. */
export const hasFilters = (filters: Filters): boolean => Object.keys(filtersToRoute({ ...filters, sort: DEFAULT_SORT })).length > 0;

/** The filters the API takes several values of (`?priority=HIGH&priority=URGENT`). */
type MultiValueFilter = 'ownerTeamId' | 'statusCategory' | 'assignee' | 'priority' | 'topicId';
/** What the panel asks `GET /api/tickets` for: the parameters of the API, one value of each multi-value filter for now; the BFF passes it on as a list of one. */
export type TicketListQuery = Omit<TicketsListParams, MultiValueFilter> & { readonly [K in MultiValueFilter]?: NonNullable<TicketsListParams[K]>[number] };

/** The query of `GET /api/tickets` for a view of the queue. The views that are about the assignee fix it; the discarded view lists the discarded tickets instead. */
export function listParams(view: View, filters: Filters, productId: string, cursor?: string): TicketListQuery {
  const assignee = view === 'assigned' ? 'me' : view === 'unassigned' ? 'unassigned' : filters.assignee;
  return {
    productId,
    sort: filters.sort,
    limit: PAGE_SIZE,
    ...(filters.status === undefined ? {} : { statusCategory: filters.status }),
    ...(assignee === undefined ? {} : { assignee }),
    ...(filters.priority === undefined ? {} : { priority: filters.priority }),
    ...(filters.topicId === undefined ? {} : { topicId: filters.topicId }),
    ...(filters.topicId === undefined || filters.topicScope === undefined ? {} : { topicScope: filters.topicScope }),
    ...(filters.teamId === undefined ? {} : { ownerTeamId: filters.teamId }),
    ...(filters.number === undefined ? {} : { number: filters.number }),
    ...(filters.contactId === undefined ? {} : { contactId: filters.contactId }),
    ...(filters.breached === true && view !== 'discarded' ? { breached: 'true' as const } : {}),
    ...(view === 'discarded' ? { discarded: 'true' as const } : {}),
    ...(cursor === undefined ? {} : { cursor }),
  };
}
