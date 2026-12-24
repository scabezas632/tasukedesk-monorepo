import { computed, reactive, shallowReactive } from 'vue';
import type { Status, StatusCategory, TicketStatusCount } from '@tasuke/sdk';
import { boardColumns, countedStatusIds } from './kanban';
import type { BoardColumn, Counts, OpenColumns } from './kanban';
import { createTicketListStore } from './ticket-list-store';

/** The API counts at most this many statuses per request (ADR-0064 §5). */
export const COUNTS_PER_REQUEST = 50;

type Page<T> = { readonly items: readonly T[]; readonly nextCursor: string | null };
export type ColumnList<T extends { readonly id: string }> = ReturnType<typeof createTicketListStore<T>>;

/** What the board needs of a column, whatever it is made of (a status of a product, a state of an escalation): the id of what it holds and whether it is collapsed. */
export interface ColumnLike {
  readonly status: { readonly id: string };
  readonly collapsed: boolean;
}

export interface ColumnBoardOptions<T, C extends ColumnLike> {
  /** The columns of the board for the counts it holds and the columns the agent opened or collapsed by hand; read every time, so the board follows what its source changes. */
  readonly columnsOf: (counts: Counts, open: OpenColumns) => readonly C[];
  /** The ids the board counts: the open columns, and whatever else the board always counts. */
  readonly countedIds: (open: OpenColumns) => readonly string[];
  readonly fetchPage: (columnId: string, cursor?: string, rows?: number) => Promise<Page<T>>;
  readonly fetchCounts: (columnIds: readonly string[]) => Promise<readonly TicketStatusCount[]>;
}

export interface KanbanBoardOptions<T> {
  /** The statuses of the product (the directory); read every time, so the board follows a directory that changes. */
  readonly statuses: () => readonly Status[];
  /** The category filter of the table (one category or several): only their columns. */
  readonly categories: readonly StatusCategory[] | undefined;
  readonly fetchPage: (statusId: string, cursor?: string, rows?: number) => Promise<Page<T>>;
  readonly fetchCounts: (statusIds: readonly string[]) => Promise<readonly TicketStatusCount[]>;
}

export interface KanbanBoardState {
  counts: Record<string, TicketStatusCount>;
  /** What the agent opened (true) or collapsed (false) by hand. */
  open: Record<string, boolean>;
  /** The last count request failed: the counts on screen are the previous ones. */
  countsFailed: boolean;
}

/**
 * The board of a set of columns (ADR-0064 §3, which ADR-0129 §4 repeats for the escalations): one list per open column, each with its own pages of 30, which come as the column scrolls, and cursor (the same store as the table, which shows a ticket once
 * by its id), and the counts of the open columns and the archived statuses in requests of at most 50. A collapsed column reads nothing until it is opened. The answer of a count request
 * that a newer one replaced is dropped. Moving a card is not here (`kanban-moves`): after a move, `refreshColumns` reads the two columns again.
 */
export function createColumnBoard<T extends { readonly id: string }, C extends ColumnLike>(options: ColumnBoardOptions<T, C>) {
  const state = reactive<KanbanBoardState>({ counts: {}, open: {}, countsFailed: false });
  const lists = shallowReactive(new Map<string, ColumnList<T>>());
  let generation = 0;

  const open = (): OpenColumns => state.open;
  const columns = computed(() => options.columnsOf(state.counts, open()));

  /** Starts the list of every open column that has none yet, and returns their first loads. */
  function sync(): Promise<void>[] {
    const loads: Promise<void>[] = [];
    for (const column of columns.value) {
      if (column.collapsed || lists.has(column.status.id)) continue;
      const statusId = column.status.id;
      const list = createTicketListStore<T>((cursor, rows) => options.fetchPage(statusId, cursor, rows));
      lists.set(statusId, list);
      loads.push(list.load());
    }
    return loads;
  }

  async function readCounts(): Promise<void> {
    const ids = options.countedIds(open());
    const mine = ++generation;
    if (ids.length === 0) return;
    const chunks: string[][] = [];
    for (let start = 0; start < ids.length; start += COUNTS_PER_REQUEST) chunks.push(ids.slice(start, start + COUNTS_PER_REQUEST));
    try {
      const answers = await Promise.all(chunks.map((chunk) => options.fetchCounts(chunk)));
      if (mine !== generation) return;
      const counts: Record<string, TicketStatusCount> = { ...state.counts };
      for (const entry of answers.flat()) counts[entry.statusId] = entry;
      state.counts = counts;
      state.countsFailed = false;
    } catch {
      if (mine === generation) state.countsFailed = true;
    }
  }

  /**
   * Reads the counts, then the pages of the columns they opened: an archived status that has tickets, or a column that was folded for having none (its page is from when it was empty).
   */
  async function count(): Promise<void> {
    const wasOpen = new Set(columns.value.filter((column) => !column.collapsed).map((column) => column.status.id));
    await readCounts();
    const reopened = columns.value.filter((column) => !column.collapsed && !wasOpen.has(column.status.id)).map((column) => lists.get(column.status.id)?.refresh({ queue: true }));
    await Promise.all([...reopened, ...sync()]);
  }

  /** The first read: the open columns' pages and the counts, then the pages of the columns the counts opened. */
  async function start(): Promise<void> {
    await Promise.all([...sync(), count()]);
  }

  /**
   * Opens a collapsed column (reading its page and counting it) or collapses an open one (its list is kept for when it opens again). A column that would be collapsed anyway (it is empty) is
   * given back to the board, so it opens by itself when it has something to show.
   */
  async function toggle(statusId: string): Promise<void> {
    const column = columns.value.find((candidate) => candidate.status.id === statusId);
    if (column === undefined) return;
    if (!column.collapsed) {
      const untouched = Object.fromEntries(Object.entries(state.open).filter(([id]) => id !== statusId));
      const collapses = options.columnsOf(state.counts, untouched).find((candidate) => candidate.status.id === statusId)?.collapsed === true;
      state.open = collapses ? untouched : { ...state.open, [statusId]: false };
      return;
    }
    state.open = { ...state.open, [statusId]: true };
    const existing = lists.get(statusId);
    await Promise.all([...sync(), count(), ...(existing === undefined ? [] : [existing.refresh()])]);
  }

  /** The 30-second refresh, and the one after an action: the pages of the open columns and the counts. */
  async function refresh(): Promise<void> {
    const refreshes = columns.value.filter((column) => !column.collapsed).map((column) => lists.get(column.status.id)?.refresh());
    await Promise.all([...refreshes, count()]);
  }

  /**
   * Follows a directory that changed while the board is open: a column a new status added reads its page at once and the counts are read again, instead of loading until the next
   * refresh. Nothing new, nothing read.
   */
  async function syncColumns(): Promise<void> {
    const loads = sync();
    if (loads.length === 0) return;
    await Promise.all([...loads, count()]);
  }

  /**
   * The refresh after a move (ADR-0064 §4): the pages of the given columns that are open (the one the card left and the one it reached) and the counts. A column busy with a refresh
   * or a page reads again once that ends, since what is in flight may predate the move.
   */
  async function refreshColumns(statusIds: readonly string[]): Promise<void> {
    const open = columns.value.filter((column) => !column.collapsed && statusIds.includes(column.status.id));
    await Promise.all([...open.map((column) => lists.get(column.status.id)?.refresh({ queue: true })), count()]);
  }

  return {
    state,
    columns,
    /** The list of a column, once it was opened. */
    list: (statusId: string): ColumnList<T> | undefined => lists.get(statusId),
    loadMore: (statusId: string): Promise<void> => lists.get(statusId)?.loadMore() ?? Promise.resolve(),
    start,
    toggle,
    refresh,
    refreshColumns,
    syncColumns,
  };
}

/** The kanban board of the inbox (ADR-0064 §3): the columns are the statuses of the product, by category, and the archived ones are always counted. */
export function createKanbanBoard<T extends { readonly id: string }>(options: KanbanBoardOptions<T>) {
  return createColumnBoard<T, BoardColumn>({
    columnsOf: (counts, open) => boardColumns(options.statuses(), { categories: options.categories, counts, open }),
    countedIds: (open) => countedStatusIds(options.statuses(), { categories: options.categories, open }),
    fetchPage: options.fetchPage,
    fetchCounts: options.fetchCounts,
  });
}

export type KanbanBoard<T extends { readonly id: string }> = ReturnType<typeof createKanbanBoard<T>>;
