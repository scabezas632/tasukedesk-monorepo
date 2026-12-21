import { optionsOf, splitOrder } from './column-order';
import type { OrderColumn, OrderHome, OrderOption } from './column-order';
import type { EscalationScreen, EscalationStateFilter } from './escalation-query';

/**
 * ADR-0161 §5: the orders of the escalations. Each is a column of the table, by the `sort` of the API, with `-desc` when it is turned around; `opened` has no column. `default` is the order each screen
 * opens by, the API's own when it is asked for none.
 */
const COLUMNS = ['priority', 'subject', 'due', 'state', 'team', 'assignee'] as const;
type ColumnId = (typeof COLUMNS)[number];
type Ordering = ColumnId | 'opened';
export type EscalationSort = Ordering | `${Ordering}-desc`;
export const DEFAULT_ESCALATION_SORT = 'default';
type ShownSort = EscalationSort | typeof DEFAULT_ESCALATION_SORT;

export function isEscalationSort(value: unknown): value is EscalationSort {
  if (typeof value !== 'string') return false;
  const { column } = splitOrder(value);
  return column === 'opened' || (COLUMNS as readonly string[]).includes(column);
}

/** What the list on screen has to order by. */
export interface EscalationOrderContext {
  readonly screen: EscalationScreen;
  /** The state of the table; the board shows every one. */
  readonly state: EscalationStateFilter;
  readonly table: boolean;
  /** The list is of one team only. */
  readonly oneTeam: boolean;
  /** «Asignadas a mí»: the viewer holds every one. */
  readonly own: boolean;
}

type Say = (key: string, params?: Record<string, unknown>) => string;

const isClosed = (state: EscalationStateFilter): boolean => state === 'closed' || state === 'RESOLVED' || state === 'RETURNED';
/** No clock runs in a closed one. The board always has open columns. */
const onlyClosed = (context: EscalationOrderContext): boolean => context.table && isClosed(context.state);

/** A column that reads the same in every row orders nothing. */
const offered = (context: EscalationOrderContext): ColumnId[] =>
  COLUMNS.filter((id) => {
    if (id === 'due') return !onlyClosed(context);
    if (id === 'state') return context.table && (context.state === 'open' || context.state === 'closed');
    if (id === 'team') return !context.oneTeam;
    return id !== 'assignee' || !context.own;
  });

/** The open ones go by the nearest due clock, but «Mis derivaciones» leads with those that wait for the help desk, and the closed ones go by when they closed: neither is a column. */
export function escalationHome(context: EscalationOrderContext): OrderHome {
  const byDue = !onlyClosed(context) && (context.screen === 'queue' || !context.table || context.state !== 'open');
  return byDue ? { home: DEFAULT_ESCALATION_SORT, homeAs: 'due' } : { home: DEFAULT_ESCALATION_SORT };
}

/** The columns that can order the list on screen, in the order of the table. */
export function escalationColumns(context: EscalationOrderContext, t: Say): OrderColumn[] {
  const words = (asc: string, desc: string) => ({ first: 'asc', asc: t(`common.order.${asc}`), desc: t(`common.order.${desc}`) }) as const;
  const known: Record<ColumnId, OrderColumn> = {
    priority: { id: 'priority', label: t('escalations.table.priority'), ...words('urgent', 'low') },
    subject: { id: 'subject', label: t('inbox.sort.subject'), ...words('az', 'za') },
    due: { id: 'due', label: t('escalations.table.sla'), ...words('dueFirst', 'dueLast') },
    state: { id: 'state', label: t('escalations.table.state'), ...words('firstToLast', 'lastToFirst') },
    team: { id: 'team', label: t('escalations.table.team'), ...words('az', 'za') },
    assignee: { id: 'assignee', label: t('escalations.table.holder'), ...words('az', 'za') },
  };
  return offered(context).map((id) => known[id]);
}

/** The options of the «Orden» select: the order of the screen when no column has it, what the headers do, and the opening. */
export function escalationSorts(context: EscalationOrderContext, t: Say): OrderOption[] {
  const home = escalationHome(context);
  return [
    ...(home.homeAs === undefined ? [{ value: home.home, label: t(onlyClosed(context) ? 'escalations.sort.closed' : 'escalations.sort.awaiting') }] : []),
    ...optionsOf(escalationColumns(context, t), home, (column, order) => t('common.order.option', { column, order })),
    { value: 'opened-desc', label: t('escalations.sort.newest') },
    { value: 'opened', label: t('escalations.sort.oldest') },
  ];
}

/** The order the list on screen has: the one of the address, or the screen's own while the address names one this list does not offer. The address keeps it for the list that does. */
export function shownEscalationSort(sort: EscalationSort | undefined, context: EscalationOrderContext): ShownSort {
  if (sort === undefined || sort === escalationHome(context).homeAs) return DEFAULT_ESCALATION_SORT;
  const { column } = splitOrder(sort);
  return column === 'opened' || (offered(context) as string[]).includes(column) ? sort : DEFAULT_ESCALATION_SORT;
}

/** The parameters of the lists of the API for an order. */
export function escalationApiOrder(sort: ShownSort): Record<string, string> {
  if (sort === DEFAULT_ESCALATION_SORT) return {};
  const { column, direction } = splitOrder(sort);
  return { sort: column, direction };
}
