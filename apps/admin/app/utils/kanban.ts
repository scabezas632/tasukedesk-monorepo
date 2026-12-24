import type { Status, StatusCategory, TicketStatusCount, TicketsListParams, TicketsStatusCountsParams } from '@tasuke/sdk';
import type { View } from './navigation';
import { statusGroups } from './product-config';
import { listParams } from './ticket-query';
import type { Filters } from './ticket-query';

/** The count of a column: `capped` when the API stopped counting at its bound (ADR-0064 §3: «1000+»). */
export type ColumnCount = Pick<TicketStatusCount, 'count' | 'capped'>;

/** One column of the board: a status of the product, whether it is archived (never a destination), whether it is collapsed, and its count when the board counts it. */
export interface BoardColumn {
  readonly status: Status;
  readonly archived: boolean;
  readonly collapsed: boolean;
  readonly count: ColumnCount | undefined;
}

/** What the agent opened or closed by hand, by status id; a status not in it keeps the state its category starts in. */
export type OpenColumns = Readonly<Record<string, boolean>>;
export type Counts = Readonly<Record<string, TicketStatusCount>>;

/** ADR-0064 §2: SOLVED and CLOSED grow without bound, so their columns start collapsed. */
const COLLAPSED_CATEGORIES: ReadonlySet<StatusCategory> = new Set(['SOLVED', 'CLOSED']);
export const startsCollapsed = (category: StatusCategory): boolean => COLLAPSED_CATEGORIES.has(category);

const isCollapsed = (status: Status, open: OpenColumns): boolean => !(open[status.id] ?? !startsCollapsed(status.category));

/** ADR-0159 §4: a column known to be empty folds by itself, unless the agent opened it. It is still counted, so it opens again when a ticket arrives. */
const isEmpty = (status: Status, open: OpenColumns, counts: Counts): boolean => open[status.id] === undefined && counts[status.id]?.count === 0;

/** ADR-0064 §3: the board counts the open columns and every archived status (its count says whether it has a column at all), never a collapsed active one. */
const isCounted = (status: Status, open: OpenColumns): boolean => status.archived || !isCollapsed(status, open);

/**
 * The statuses that can have a column, in the order of the board: by category in the order a ticket travels, active by name, then archived by name (the order the panel already uses).
 * No category filter, or an empty one, keeps every category.
 */
function orderedStatuses(statuses: readonly Status[], categories: readonly StatusCategory[] | undefined): Status[] {
  const all = categories === undefined || categories.length === 0;
  return statusGroups(statuses)
    .filter((group) => all || categories.includes(group.category))
    .flatMap((group) => group.statuses);
}

/**
 * The columns of the board (ADR-0064 §2): every active status, empty ones too (folded, ADR-0159 §4), because each is a possible destination; an archived one only while it still holds tickets. The category
 * filter of the table keeps only its own columns. A column carries its count only while the board counts it: an open one, or an archived one even collapsed. A collapsed active
 * column carries none, not even one kept from an earlier opening, since it is not counted again until it is opened and that count would go stale.
 */
export function boardColumns(statuses: readonly Status[], options: { readonly categories?: readonly StatusCategory[] | undefined; readonly counts: Counts; readonly open: OpenColumns }): BoardColumn[] {
  return orderedStatuses(statuses, options.categories)
    .filter((status) => !status.archived || (options.counts[status.id]?.count ?? 0) > 0)
    .map((status) => {
      const counted = isCounted(status, options.open) ? options.counts[status.id] : undefined;
      return { status, archived: status.archived, collapsed: isCollapsed(status, options.open) || isEmpty(status, options.open, options.counts), count: counted === undefined ? undefined : { count: counted.count, capped: counted.capped } };
    });
}

/** The statuses whose count the board asks for: the open columns, and every archived status (its count says whether it has a column at all). */
export function countedStatusIds(statuses: readonly Status[], options: { readonly categories?: readonly StatusCategory[] | undefined; readonly open: OpenColumns }): string[] {
  return orderedStatuses(statuses, options.categories)
    .filter((status) => isCounted(status, options.open))
    .map((status) => status.id);
}

/** The page of one column: the same view, filters and sort as the table, plus the column's status. */
export const columnParams = (view: View, filters: Filters, productId: string, statusId: string, cursor?: string, rows?: number): TicketsListParams => ({ ...listParams(view, filters, productId, cursor, rows), statusId });

/** `customFieldColumn`: the values of the columns of a row (ADR-0118 §10); a count has no rows. */
const NOT_COUNTED: ReadonlySet<string> = new Set(['sort', 'limit', 'cursor', 'discarded', 'customFieldColumn']);

/** The counts of some columns: the filters of the list without its sort, limit or cursor, and the statuses comma-joined. */
export function countParams(view: View, filters: Filters, productId: string, statusIds: readonly string[]): TicketsStatusCountsParams {
  const list = listParams(view, filters, productId);
  // The list's filter values are the same literals the counts accept; only the paging and the discarded list (which has no board) stay out.
  const counted = Object.fromEntries(Object.entries(list).filter(([key]) => !NOT_COUNTED.has(key))) as Omit<TicketsStatusCountsParams, 'productId' | 'statusIds'>;
  return { ...counted, productId, statusIds: statusIds.join(',') };
}
