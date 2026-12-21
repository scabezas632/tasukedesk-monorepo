import { computed, shallowRef } from 'vue';
import type { ComputedRef } from 'vue';
import type { Status, TicketStatusCount } from '@tasuke/sdk';
import type { ColumnCount } from './kanban';
import { COUNTS_PER_REQUEST } from './kanban-board';
import { STATUS_TABS, countOfTab, isCountedTab, sumCounts, tabCategories } from './status-tabs';
import type { StatusTab } from './status-tabs';
import type { Filters, StatusCategoryName } from './ticket-query';

/** What is counted: the tabs of the table (the filters on, whatever the tab), and the breached and the at-risk tickets among the statuses on screen. */
export type CountedList = 'tabs' | 'breached' | 'atRisk';
/** The filters of a count: those on screen without the statuses (each count names its own), and for «Vencidos» and «En riesgo» with that one in the place of the SLA filter on. */
export function countedFilters(filters: Filters, list: CountedList): Filters {
  const replaced = list === 'tabs' ? ['statuses'] : ['statuses', 'breached', 'atRisk'];
  const kept = Object.fromEntries(Object.entries(filters).filter(([name]) => !replaced.includes(name))) as unknown as Filters;
  return list === 'tabs' ? kept : { ...kept, [list]: true };
}

type Counts = Readonly<Record<string, TicketStatusCount>>;

export interface InboxCountsOptions {
  /** The statuses of the product (the directory), archived ones included; read every time, so the counts follow a directory that changes. */
  readonly statuses: () => readonly Pick<Status, 'id' | 'category'>[];
  /** The categories on screen, for «Vencidos» and «En riesgo»; every one when there are none. */
  readonly categories: readonly StatusCategoryName[] | undefined;
  /** The board has no tabs to count: its columns carry their own. */
  readonly withTabs: boolean;
  readonly fetchCounts: (list: CountedList, statusIds: readonly string[]) => Promise<readonly TicketStatusCount[]>;
}

export interface InboxCounts {
  /** Reads every count again. A failure keeps the last numbers (the list itself says when it is old), and the answer a newer refresh replaced is dropped. */
  readonly refresh: () => Promise<void>;
  readonly tab: (tab: StatusTab) => ColumnCount | undefined;
  readonly breached: ComputedRef<ColumnCount | undefined>;
  readonly atRisk: ComputedRef<ColumnCount | undefined>;
  /** The breached tickets of one status, for the head of its column on the board. */
  readonly breachedOf: (statusId: string) => ColumnCount | undefined;
}

/** ADR-0159 §1, §2: the numbers beside «Vencidos», «En riesgo» and the tabs, from the counts by status of ADR-0064 §5. */
export function createInboxCounts(options: InboxCountsOptions): InboxCounts {
  const counts = shallowRef<Readonly<Partial<Record<CountedList, Counts>>>>({});
  let generation = 0;

  const idsOf = (wanted: (category: StatusCategoryName) => boolean): string[] => options.statuses().flatMap((status) => (wanted(status.category) ? [status.id] : []));
  const onScreen = (): string[] => idsOf((category) => options.categories === undefined || options.categories.includes(category));
  const inTabs = (): string[] => idsOf((category) => STATUS_TABS.some((tab) => isCountedTab(tab) && tabCategories(tab).includes(category)));

  async function read(list: CountedList, ids: readonly string[]): Promise<Counts> {
    const chunks: (readonly string[])[] = [];
    for (let start = 0; start < ids.length; start += COUNTS_PER_REQUEST) chunks.push(ids.slice(start, start + COUNTS_PER_REQUEST));
    const answers = await Promise.all(chunks.map((chunk) => options.fetchCounts(list, chunk)));
    return Object.fromEntries(answers.flat().map((entry) => [entry.statusId, entry]));
  }

  async function refresh(): Promise<void> {
    const mine = ++generation;
    const shown = onScreen();
    const asked: readonly (readonly [CountedList, readonly string[]])[] = [...(options.withTabs ? [['tabs', inTabs()] as const] : []), ['breached', shown], ['atRisk', shown]];
    try {
      const answers = await Promise.all(asked.map(async ([list, ids]) => [list, await read(list, ids)] as const));
      if (mine === generation) counts.value = Object.fromEntries(answers);
    } catch {
      // The numbers are an aid: the last ones stay, and the list on screen has its own notice when it could not be read.
    }
  }

  const total = (list: CountedList) =>
    computed(() => {
      const read = counts.value[list];
      return read === undefined ? undefined : sumCounts(Object.keys(read), read);
    });

  return {
    refresh,
    tab: (tab) => (counts.value.tabs === undefined ? undefined : countOfTab(tab, options.statuses(), counts.value.tabs)),
    breached: total('breached'),
    atRisk: total('atRisk'),
    breachedOf: (statusId) => counts.value.breached?.[statusId],
  };
}
