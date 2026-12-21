import type { CustomField, TicketsListParams } from '@tasuke/sdk';
import { optionsOf, splitOrder } from './column-order';
import type { OrderColumn, OrderHome, OrderOption } from './column-order';

/**
 * ADR-0161 §5: the orders of the inbox. `triage` is the one it opens by (the priority, then the nearest due SLA, then who has waited longest) and `newest` and `oldest` are by creation, which has no
 * column. The rest is a column of the table: its word is the `sort` of the API, with `-desc` when it is turned around; a custom field is `field:` and its id.
 */
const COLUMNS = ['priority', 'subject', 'due', 'status', 'assignee', 'lastMessage'] as const;
type ColumnId = (typeof COLUMNS)[number] | `field:${string}`;
export type Sort = 'triage' | 'newest' | 'oldest' | ColumnId | `${ColumnId}-desc`;

/** The inbox opens by triage (user decision, 2026-10-08): by priority and, within each, the SLA due first (ADR-0058 §4), then the ticket that has waited longest. The API orders it. */
export const DEFAULT_SORT = 'triage' satisfies Sort;
/** The inbox opens by priority already, so that column shows as the one that orders it. */
export const INBOX_HOME: OrderHome = { home: DEFAULT_SORT, homeAs: 'priority' };

const FIELD = 'field:';
const OWN: readonly string[] = ['triage', 'newest', 'oldest'];
const FIELD_COLUMN = /^field:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The order an address names, or `undefined` for one this panel does not know. */
export function sortOf(value: unknown): Sort | undefined {
  if (typeof value !== 'string') return undefined;
  if (OWN.includes(value)) return value as Sort;
  if (value === INBOX_HOME.homeAs) return DEFAULT_SORT;
  const { column } = splitOrder(value);
  return (COLUMNS as readonly string[]).includes(column) || FIELD_COLUMN.test(column) ? (value as Sort) : undefined;
}

/** The parameters of `GET /api/tickets` of an order. */
export function apiOrder(sort: Sort): Pick<TicketsListParams, 'sort' | 'direction' | 'sortCustomFieldId'> {
  if (sort === 'triage' || sort === 'newest' || sort === 'oldest') return { sort };
  const { column, direction } = splitOrder(sort);
  return column.startsWith(FIELD) ? { sort: 'customField', sortCustomFieldId: column.slice(FIELD.length), direction } : { sort: column as (typeof COLUMNS)[number], direction };
}

/** What the list on screen has to order by: the custom fields shown as columns, whether it lists only solved or closed tickets (no clock runs in them) and whether it is the table. */
export interface OrderContext {
  readonly fields: readonly CustomField[];
  readonly closed: boolean;
  readonly table: boolean;
}

type Say = (key: string, params?: Record<string, unknown>) => string;

/** The words of both directions of a custom field, by its type. A FILE only has files or not, and a ticket without a value goes last both ways: it has one direction. */
const FIELD_WORDS: Readonly<Record<CustomField['type'], readonly [asc: string, desc?: string]>> = {
  TEXT: ['az', 'za'],
  NUMBER: ['small', 'large'],
  DATE: ['earliest', 'latest'],
  CHECKBOX: ['no', 'yes'],
  SELECT: ['listed', 'unlisted'],
  MULTI_SELECT: ['listed', 'unlisted'],
  FILE: ['withFiles'],
};

export const fieldColumnId = (field: Pick<CustomField, 'id'>): `field:${string}` => `${FIELD}${field.id}`;

const offered = (context: OrderContext): Array<(typeof COLUMNS)[number]> => COLUMNS.filter((id) => (id !== 'due' || !context.closed) && (id !== 'status' || context.table));

/** The columns that can order the list on screen, in the order of the table. */
export function inboxColumns(context: OrderContext, t: Say): OrderColumn[] {
  const words = (first: 'asc' | 'desc', asc: string, desc?: string) => ({ first, asc: t(`common.order.${asc}`), ...(desc === undefined ? {} : { desc: t(`common.order.${desc}`) }) });
  const known: Record<(typeof COLUMNS)[number], OrderColumn> = {
    priority: { id: 'priority', label: t('inbox.table.priority'), ...words('asc', 'urgent', 'low') },
    subject: { id: 'subject', label: t('inbox.sort.subject'), ...words('asc', 'az', 'za') },
    due: { id: 'due', label: t('inbox.table.sla'), ...words('asc', 'dueFirst', 'dueLast') },
    status: { id: 'status', label: t('inbox.table.status'), ...words('asc', 'firstToLast', 'lastToFirst') },
    assignee: { id: 'assignee', label: t('inbox.table.assignee'), ...words('asc', 'az', 'za') },
    lastMessage: { id: 'lastMessage', label: t('inbox.table.lastMessage'), ...words('desc', 'old', 'recent') },
  };
  return [...offered(context).map((id) => known[id]), ...context.fields.map((field) => ({ id: fieldColumnId(field), label: field.label, ...words('asc', ...FIELD_WORDS[field.type]) }))];
}

/** The options of the «Orden» select: what the headers do, and the creation of the ticket. */
export function inboxSorts(context: OrderContext, t: Say): OrderOption[] {
  return [
    ...optionsOf(inboxColumns(context, t), INBOX_HOME, (column, order) => t('common.order.option', { column, order })),
    { value: 'newest', label: t('inbox.sort.newest') },
    { value: 'oldest', label: t('inbox.sort.oldest') },
  ];
}

/** The order the list on screen has: the one of the address, or the inbox's own while the address names one that this list does not offer. The address keeps it for the list that does. */
export function shownSort(sort: Sort, context: OrderContext): Sort {
  if (OWN.includes(sort)) return sort;
  const { column } = splitOrder(sort);
  const orders = [...offered(context), ...context.fields.map(fieldColumnId)] as string[];
  return orders.includes(column) ? sort : DEFAULT_SORT;
}

