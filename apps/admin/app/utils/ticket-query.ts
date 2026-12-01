import type { SearchTicketsRequest, TicketsListParams } from '@tasuke/sdk';
import type { View } from './navigation';

export const STATUS_CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] as const;
export const PRIORITIES = ['URGENT', 'HIGH', 'NORMAL', 'LOW'] as const;
/** Where a ticket came from (`Ticket.source`): the widget, an e-mail, the API of a product or an internal request from another ticket (ADR-0110 §2). */
export const SOURCES = ['WEB', 'EMAIL', 'API', 'INTERNAL'] as const;
/** The orders of the inbox, in the order the select lists them: the one it opens by first. */
export const SORTS = ['triage', 'newest', 'oldest', 'priority'] as const;

export type StatusCategoryName = (typeof STATUS_CATEGORIES)[number];
export type PriorityName = (typeof PRIORITIES)[number];
export type SourceName = (typeof SOURCES)[number];
export type Sort = (typeof SORTS)[number];

/** The most values one filter takes: what the API takes (`MAX_LIST_FILTER_VALUES` of the contracts). */
export const MAX_FILTER_VALUES = 20;

/**
 * ADR-0118 §10, Q9: the operators of a filter by custom field value: `is` (a SELECT's option, a CHECKBOX's `true`/`false`), `includes` (a MULTI_SELECT that holds any of
 * the options, one clause per option) and `gte`/`lte` (from and to of a NUMBER or a DATE). Which field takes which is the API's rule; the panel only offers those.
 */
export const CUSTOM_FIELD_OPS = ['is', 'includes', 'gte', 'lte'] as const;
export type CustomFieldOp = (typeof CUSTOM_FIELD_OPS)[number];
/** One clause on a custom field of the product: the field by id, the operator and the value as text (a number or a date as typed). */
export interface CustomFieldClause {
  readonly fieldId: string;
  readonly op: CustomFieldOp;
  readonly value: string;
}
/** The longest value a clause takes (the API's bound). */
export const MAX_CLAUSE_VALUE = 100;
/** A clause as the address and the API write it: `<fieldId>:<op>:<value>`. */
export const clauseText = (clause: CustomFieldClause): string => `${clause.fieldId}:${clause.op}:${clause.value}`;

/**
 * What the filter bar holds. Status, assignee, priority, source, topic, team and the two tag filters take several values each: a ticket with any of the values of a filter, and every filter given (the API
 * decides). A filter that is off is absent, never an empty list. An assignee is `me`, `unassigned` or an agent id; the ids of the rest are the ones of the directory.
 */
export interface Filters {
  readonly statuses?: readonly StatusCategoryName[];
  readonly assignees?: readonly string[];
  readonly priorities?: readonly PriorityName[];
  /** Where the tickets came from: any of these sources. Kept in the address as `source`. */
  readonly sources?: readonly SourceName[];
  readonly topicIds?: readonly string[];
  /** ADR-0042: `subtree` also lists the tickets of every topic under each of `topicIds`. Only meaningful with a topic. */
  readonly topicScope?: 'subtree';
  readonly teamIds?: readonly string[];
  /** ADR-0091 §4: tickets with any of these tags; `companyTagIds`, tickets whose company has any of these tags in the product. Kept in the address as `tag` and `companyTag`. */
  readonly tagIds?: readonly string[];
  readonly companyTagIds?: readonly string[];
  readonly sort: Sort;
  /** The search: a Tasuke number (`IBU-1042`) or the Zendesk number of an imported ticket (`Zendesk #12345`, ADR-0078 §5), as `normalizeSearch` keeps it. */
  readonly number?: string;
  /** The customer of the history (ADR-0032, updated): an id the agent got from a ticket, kept in the address as `customer`. */
  readonly contactId?: string;
  /** ADR-0058 §4: «Vencidos», the tickets whose SLA is breached by now. Kept in the address as `breached=true`. */
  readonly breached?: true;
  /**
   * ADR-0128 §4: the ranges of creation and of the last resolution, ISO 8601 instants with their offset, `from` included and `to` excluded. Kept in the address under the
   * API's names, so the link «ver todo en el panel» of an AI assistant opens the same list.
   */
  readonly createdFrom?: string;
  readonly createdTo?: string;
  readonly solvedFrom?: string;
  readonly solvedTo?: string;
  /** ADR-0118 §10: clauses on the product's custom fields, every one applies. Kept in the address as `field` (repeated). */
  readonly customFields?: readonly CustomFieldClause[];
  /** ADR-0118 §10: the custom fields shown as columns of the table, by id, in the order chosen. Not a filter. Kept in the address as `column` (repeated). */
  readonly columns?: readonly string[];
}

/** The inbox opens by triage (user decision, 2026-10-08): by priority and, within each, the SLA due first (ADR-0058 §4), then the ticket that has waited longest. The API orders it. */
export const DEFAULT_SORT: Sort = 'triage';
export const DEFAULT_FILTERS: Filters = { sort: DEFAULT_SORT };
export const PAGE_SIZE = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The ticket number as the API wants it (`IBU-1042`) from what the agent typed (`ibu 1042`, `IBU1042`); `undefined` when it is not one. */
export function normalizeNumber(typed: string): string | undefined {
  const match = /^([A-Za-z]{2,5})[\s-]*([1-9][0-9]{0,14})$/.exec(typed.trim());
  return match === null ? undefined : `${(match[1] ?? '').toUpperCase()}-${match[2] ?? ''}`;
}

/**
 * ADR-0078 §5: the number an imported ticket had in Zendesk, typed with the word «zendesk» in front (`zendesk 12345`, `Zendesk #12345`, `zendesk:12345`, in any case). The word is
 * longer than any ticket prefix (two to five letters) and a bare number is no search, so the two forms never collide.
 */
const ZENDESK_NUMBER = /^zendesk\s*[#:-]?\s*([1-9][0-9]{0,18})$/i;
/** The Zendesk number of a search as the panel keeps it (`Zendesk #12345`), `undefined` for a Tasuke number. */
const zendeskNumberOf = (search: string): string | undefined => ZENDESK_NUMBER.exec(search.trim())?.[1];

/** What the search box finds: a Tasuke number (`IBU-1042`) or the Zendesk number of an imported ticket, kept as the header shows it (`Zendesk #12345`); `undefined` for neither. */
export function normalizeSearch(typed: string): string | undefined {
  const zendesk = zendeskNumberOf(typed);
  return normalizeNumber(typed) ?? (zendesk === undefined ? undefined : `Zendesk #${zendesk}`);
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const oneOf = <T extends string>(value: unknown, options: readonly T[]): T | undefined => options.find((option) => option === value);
/** An id as the directory has it: UUID text is case insensitive, so an id in capitals is the same id. */
const id = (value: unknown): string | undefined => {
  const candidate = text(value);
  return candidate !== undefined && UUID.test(candidate) ? candidate.toLowerCase() : undefined;
};
const assignee = (value: unknown): string | undefined => oneOf(value, ['me', 'unassigned'] as const) ?? id(value);

/** A clause of the address in its canonical text (the id in lower case), or `undefined` when it is not `<fieldId>:<op>:<value>` with a known operator and a value of 1 to 100 characters. */
const clause = (value: unknown): string | undefined => {
  const candidate = text(value);
  if (candidate === undefined) return undefined;
  const [fieldId, op] = candidate.split(':', 2);
  const known = id(fieldId);
  const operator = oneOf(op, CUSTOM_FIELD_OPS);
  const rest = candidate.slice((fieldId ?? '').length + (op ?? '').length + 2);
  return known === undefined || operator === undefined || rest.length === 0 || rest.length > MAX_CLAUSE_VALUE ? undefined : clauseText({ fieldId: known, op: operator, value: rest });
};
const clauseOf = (canonical: string): CustomFieldClause => {
  const [fieldId = '', op = 'is'] = canonical.split(':', 2);
  return { fieldId, op: op as CustomFieldOp, value: canonical.slice(fieldId.length + op.length + 2) };
};

/**
 * The values of a filter in the address: the parameter repeated is a list, one parameter a list of one (an address of before the lists still works). Each value is read by `read`,
 * a value it does not know is dropped, a repeated one kept once, and at most `MAX_FILTER_VALUES` are kept. `undefined` when none is left.
 */
function many<T>(value: unknown, read: (value: unknown) => T | undefined): readonly T[] | undefined {
  const values: T[] = [];
  for (const raw of Array.isArray(value) ? value : [value]) {
    const known = read(raw);
    if (known !== undefined && !values.includes(known) && values.length < MAX_FILTER_VALUES) values.push(known);
  }
  return values.length === 0 ? undefined : values;
}

/** A list of values on: not absent, not empty. */
const on = <T>(values: readonly T[] | undefined): values is readonly T[] => values !== undefined && values.length > 0;

/** ADR-0128 §4: an ISO 8601 date and time with its offset, as the API takes it; a date alone names no instant. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const instant = (value: unknown): string | undefined => (typeof value === 'string' && ISO_INSTANT.test(value) && !Number.isNaN(Date.parse(value)) ? value : undefined);
export const RANGE_KEYS = ['createdFrom', 'createdTo', 'solvedFrom', 'solvedTo'] as const;
export type RangeKey = (typeof RANGE_KEYS)[number];

/**
 * ADR-0128 §4: the date ranges that hold an instant, under the same names in the address, the filters and the API. An end at or before its start is dropped (the API
 * refuses it): the start stays, as the wider of the two readings.
 */
function rangesOf(from: Partial<Record<RangeKey, unknown>>): Partial<Record<RangeKey, string>> {
  const kept: Partial<Record<RangeKey, string>> = Object.fromEntries(RANGE_KEYS.flatMap((key) => {
    const value = instant(from[key]);
    return value === undefined ? [] : [[key, value]];
  }));
  for (const [start, end] of [['createdFrom', 'createdTo'], ['solvedFrom', 'solvedTo']] as const) {
    const [a, b] = [kept[start], kept[end]];
    if (a !== undefined && b !== undefined && Date.parse(b) <= Date.parse(a)) delete kept[end];
  }
  return kept;
}

/** Reads the filters from the address. A value it does not know is dropped, not passed on, and so is «Vencidos» on the discarded list, where no clock runs. */
export function filtersFromRoute(query: Record<string, unknown>, view?: View): Filters {
  const typedNumber = text(query.q);
  const statuses = many(query.status, (value) => oneOf(value, STATUS_CATEGORIES));
  const assignees = many(query.assignee, assignee);
  const priorities = many(query.priority, (value) => oneOf(value, PRIORITIES));
  const sources = many(query.source, (value) => oneOf(value, SOURCES));
  const topicIds = many(query.topic, id);
  const topicScope = topicIds === undefined ? undefined : oneOf(query.topicScope, ['subtree'] as const);
  const teamIds = many(query.team, id);
  const tagIds = many(query.tag, id);
  const companyTagIds = many(query.companyTag, id);
  const number = typedNumber === undefined ? undefined : normalizeSearch(typedNumber);
  const contactId = id(query.customer);
  const breached = query.breached === 'true' && view !== 'discarded' ? true : undefined;
  const ranges = rangesOf(query);
  const customFields = many(query.field, clause)?.map(clauseOf);
  const columns = many(query.column, id);
  return {
    sort: oneOf(query.sort, SORTS) ?? DEFAULT_SORT,
    ...(statuses === undefined ? {} : { statuses }),
    ...(assignees === undefined ? {} : { assignees }),
    ...(priorities === undefined ? {} : { priorities }),
    ...(sources === undefined ? {} : { sources }),
    ...(topicIds === undefined ? {} : { topicIds }),
    ...(topicScope === undefined ? {} : { topicScope }),
    ...(teamIds === undefined ? {} : { teamIds }),
    ...(tagIds === undefined ? {} : { tagIds }),
    ...(companyTagIds === undefined ? {} : { companyTagIds }),
    ...(number === undefined ? {} : { number }),
    ...(contactId === undefined ? {} : { contactId }),
    ...(breached === undefined ? {} : { breached }),
    ...ranges,
    ...(customFields === undefined ? {} : { customFields }),
    ...(columns === undefined ? {} : { columns }),
  };
}

/** A filter in the address: one value as the parameter, several as the parameter repeated (the router writes a list so); nothing when it is off. */
const routeValue = (name: string, values: readonly string[] | undefined): Record<string, string | string[]> =>
  !on(values) ? {} : { [name]: values.length === 1 ? (values[0] as string) : [...values] };

/** Writes only what differs from the defaults. */
export function filtersToRoute(filters: Filters): Record<string, string | string[]> {
  return {
    ...(filters.sort === DEFAULT_SORT ? {} : { sort: filters.sort }),
    ...routeValue('status', filters.statuses),
    ...routeValue('assignee', filters.assignees),
    ...routeValue('priority', filters.priorities),
    ...routeValue('source', filters.sources),
    ...routeValue('topic', filters.topicIds),
    ...(!on(filters.topicIds) || filters.topicScope === undefined ? {} : { topicScope: filters.topicScope }),
    ...routeValue('team', filters.teamIds),
    ...routeValue('tag', filters.tagIds),
    ...routeValue('companyTag', filters.companyTagIds),
    ...(filters.number === undefined ? {} : { q: filters.number }),
    ...(filters.contactId === undefined ? {} : { customer: filters.contactId }),
    ...(filters.breached === true ? { breached: 'true' } : {}),
    ...rangesOf(filters),
    ...routeValue('field', filters.customFields?.map(clauseText)),
    ...routeValue('column', filters.columns),
  };
}

/** Whether any filter narrows the list. The sort is not a filter, nor are the columns. */
export const hasFilters = (filters: Filters): boolean => Object.keys(filtersToRoute({ ...filters, sort: DEFAULT_SORT, columns: [] })).length > 0;

/** ADR-0118 §10: the clauses and the columns as the API takes them (`customField`, `customFieldColumn`), for the list and the search alike. */
const customFieldParams = (filters: Filters) => ({
  ...(on(filters.customFields) ? { customField: filters.customFields.map(clauseText) } : {}),
  ...(on(filters.columns) ? { customFieldColumn: [...filters.columns] } : {}),
});

/** The search as the API takes it: a Tasuke number as `number`, the Zendesk number of an imported ticket as `zendeskNumber` (ADR-0078 §5). */
function searchParam(search: string | undefined): { number?: string; zendeskNumber?: string } {
  if (search === undefined) return {};
  const zendeskNumber = zendeskNumberOf(search);
  return zendeskNumber === undefined ? { number: search } : { zendeskNumber };
}

/**
 * The query of `GET /api/tickets` for a view of the queue: the parameters of the API, each multi-value filter as a list (the BFF passes it on as the parameter repeated,
 * `?priority=HIGH&priority=URGENT`). The views that are about the assignee fix it; the discarded view lists the discarded tickets instead.
 */
export function listParams(view: View, filters: Filters, productId: string, cursor?: string): TicketsListParams {
  const assignees = view === 'assigned' ? ['me'] : view === 'unassigned' ? ['unassigned'] : filters.assignees;
  return {
    productId,
    sort: filters.sort,
    limit: PAGE_SIZE,
    ...(on(filters.statuses) ? { statusCategory: [...filters.statuses] } : {}),
    ...(on(assignees) ? { assignee: [...assignees] } : {}),
    ...(on(filters.priorities) ? { priority: [...filters.priorities] } : {}),
    ...(on(filters.sources) ? { source: [...filters.sources] } : {}),
    ...(on(filters.topicIds) ? { topicId: [...filters.topicIds] } : {}),
    ...(!on(filters.topicIds) || filters.topicScope === undefined ? {} : { topicScope: filters.topicScope }),
    ...(on(filters.teamIds) ? { ownerTeamId: [...filters.teamIds] } : {}),
    ...(on(filters.tagIds) ? { tagId: [...filters.tagIds] } : {}),
    ...(on(filters.companyTagIds) ? { companyTagId: [...filters.companyTagIds] } : {}),
    ...searchParam(filters.number),
    ...(filters.contactId === undefined ? {} : { contactId: filters.contactId }),
    ...(filters.breached === true && view !== 'discarded' ? { breached: 'true' as const } : {}),
    ...rangesOf(filters),
    ...(view === 'discarded' ? { discarded: 'true' as const } : {}),
    ...customFieldParams(filters),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

/** ADR-0082 §5: the length of a text search, in characters (code points) of its NFC form once trimmed. The API decides again. */
export const MIN_SEARCH_TEXT = 3;
export const MAX_SEARCH_TEXT = 200;

/**
 * What the search box asks for (ADR-0082 §5): a Tasuke or Zendesk number keeps today's exact path (the number in the address); any other text of 3 to 200 characters is a text
 * search, which lives in the page only; `none` for an empty box. PERSONAL DATA: the text of a search never goes into the address, the history, the browser's storage or a log.
 */
export type SearchInput = { readonly kind: 'none' } | { readonly kind: 'number'; readonly number: string } | { readonly kind: 'text'; readonly text: string } | { readonly kind: 'tooShort' } | { readonly kind: 'tooLong' };

export function searchOf(typed: string): SearchInput {
  const text = typed.normalize('NFC').trim();
  if (text === '') return { kind: 'none' };
  const number = normalizeSearch(text);
  if (number !== undefined) return { kind: 'number', number };
  const length = [...text].length;
  if (length < MIN_SEARCH_TEXT) return { kind: 'tooShort' };
  return length > MAX_SEARCH_TEXT ? { kind: 'tooLong' } : { kind: 'text', text };
}

/**
 * The body of `POST /api/tickets/search` for a view of the queue (ADR-0082 §5): the text and the same filters as `listParams`, as JSON values (lists, booleans). Not the sort (a
 * search is by relevance) nor a number (the exact path is its own). Pages of `PAGE_SIZE`, the next one from the `nextCursor` the last answered.
 */
export function searchBody(view: View, filters: Filters, productId: string, text: string, cursor?: string): SearchTicketsRequest {
  const assignees = view === 'assigned' ? ['me'] : view === 'unassigned' ? ['unassigned'] : filters.assignees;
  return {
    q: text,
    productId,
    ...(on(filters.statuses) ? { statusCategory: [...filters.statuses] } : {}),
    ...(on(assignees) ? { assignee: [...assignees] } : {}),
    ...(on(filters.priorities) ? { priority: [...filters.priorities] } : {}),
    ...(on(filters.sources) ? { source: [...filters.sources] } : {}),
    ...(on(filters.topicIds) ? { topicId: [...filters.topicIds] } : {}),
    ...(!on(filters.topicIds) || filters.topicScope === undefined ? {} : { topicScope: filters.topicScope }),
    ...(on(filters.teamIds) ? { ownerTeamId: [...filters.teamIds] } : {}),
    ...(on(filters.tagIds) ? { tagId: [...filters.tagIds] } : {}),
    ...(on(filters.companyTagIds) ? { companyTagId: [...filters.companyTagIds] } : {}),
    ...(filters.contactId === undefined ? {} : { contactId: filters.contactId }),
    ...(filters.breached === true && view !== 'discarded' ? { breached: true } : {}),
    ...rangesOf(filters),
    ...(view === 'discarded' ? { discarded: true } : {}),
    ...customFieldParams(filters),
    pageSize: PAGE_SIZE,
    ...(cursor === undefined ? {} : { cursor }),
  };
}
