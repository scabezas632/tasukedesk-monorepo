import type { Status, TicketStatusCount } from '@tasuke/sdk';
import type { ColumnCount } from './kanban';
import { ACTIVE_CATEGORIES, STATUS_CATEGORIES, areStatuses } from './ticket-query';
import type { StatusCategoryName } from './ticket-query';

/** ADR-0159 §2: the tabs of the table: the active tickets, then one per category in the order a ticket travels. */
export const STATUS_TABS = ['ACTIVE', ...STATUS_CATEGORIES] as const;
export type StatusTab = (typeof STATUS_TABS)[number];

/** The categories a tab lists. */
export const tabCategories = (tab: StatusTab): readonly StatusCategoryName[] => (tab === 'ACTIVE' ? ACTIVE_CATEGORIES : [tab]);

/** The tab that says these statuses, or none: every status, or several that are not the active ones. */
export const tabOf = (statuses: readonly StatusCategoryName[] | undefined): StatusTab | undefined => STATUS_TABS.find((tab) => areStatuses(statuses, tabCategories(tab)));

/** ADR-0064 §3: SOLVED and CLOSED grow without a bound, so their tabs carry no count. */
export const isCountedTab = (tab: StatusTab): boolean => tab !== 'SOLVED' && tab !== 'CLOSED';

/** The counts of some statuses added up, capped when one of them is; `undefined` while one of them is not counted yet. */
export function sumCounts(statusIds: readonly string[], counts: Readonly<Record<string, TicketStatusCount>>): ColumnCount | undefined {
  const found = statusIds.map((id) => counts[id]);
  if (found.some((entry) => entry === undefined)) return undefined;
  const known = found as TicketStatusCount[];
  return { count: known.reduce((sum, entry) => sum + entry.count, 0), capped: known.some((entry) => entry.capped) };
}

/** The count of a tab from the counts of its statuses. */
export function countOfTab(tab: StatusTab, statuses: readonly Pick<Status, 'id' | 'category'>[], counts: Readonly<Record<string, TicketStatusCount>>): ColumnCount | undefined {
  if (!isCountedTab(tab)) return undefined;
  const categories = tabCategories(tab);
  return sumCounts(
    statuses.filter((status) => categories.includes(status.category)).map((status) => status.id),
    counts,
  );
}
