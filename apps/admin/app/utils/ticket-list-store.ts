import { reactive } from 'vue';

/** A page after `cursor`. `rows` is set when a refresh wants more than the usual page; a list that cannot give that many gives its own page, and the refresh asks again. */
type FetchPage<T> = (cursor?: string, rows?: number) => Promise<{ readonly items: readonly T[]; readonly nextCursor: string | null }>;

/** The rows of a usual page, and the most the API gives in one. */
const USUAL_ROWS = 30;
const MOST_ROWS = 100;

/** Where the pages of a list are: what its foot (`QueueMore`) needs to know to ask for the next one. */
export interface ListPaging {
  hasMore: boolean;
  loadingMore: boolean;
  refreshing: boolean;
  /** The next page could not be added: the rows on screen are fine, and loading stops until the agent tries again. Cleared by any later success. */
  loadMoreError: unknown;
}

export interface TicketListState<T> extends ListPaging {
  items: T[];
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** The last refresh failed: what is on screen is older than it looks. */
  refreshFailed: boolean;
  error: unknown;
}

/**
 * The rows on screen with a page added under them. A ticket already on screen is not shown again, it keeps its first place, but it takes the newer data of the copy that came again (the
 * orders that follow a value that changes, triage by last activity and priority, can bring a ticket again in a later page when it moved while the agent scrolled, and showing it twice
 * would give two rows the same key and the same selection).
 */
function withPage<T extends { readonly id: string }>(shown: readonly T[], page: readonly T[]): T[] {
  const newer = new Map(page.map((item) => [item.id, item]));
  const known = new Set(shown.map((item) => item.id));
  const added = new Set<string>();
  return [...shown.map((item) => newer.get(item.id) ?? item), ...page.filter((item) => !known.has(item.id) && !added.has(item.id) && added.add(item.id))];
}

export interface RefreshOptions {
  /**
   * A refresh asked while the list is busy is dropped (the 30-second poll just waits for the next one). With `queue`, it runs once after what is running ends instead, and the
   * promise settles when it did: the refresh after a kanban move (ADR-0064 §4) must read what the move changed, and one in flight may have read the list before it. Several queued
   * while one runs make a single refresh.
   */
  readonly queue?: boolean;
}

/**
 * The list on screen. `load` starts over; `loadMore` adds the next page; `refresh` fetches again every row that is shown and swaps them in one go, so selection and scroll stay put
 * however far the agent scrolled (ADR-0171).
 * A failed refresh keeps the rows and says so. Only one request runs at a time, and the answer of a load that a newer load replaced is dropped.
 */
export function createTicketListStore<T extends { readonly id: string }>(fetchPage: FetchPage<T>) {
  const state = reactive<TicketListState<T>>({ items: [], status: 'idle', hasMore: false, loadingMore: false, refreshing: false, refreshFailed: false, error: undefined, loadMoreError: undefined }) as TicketListState<T>;
  let cursor: string | null = null;
  let generation = 0;
  const busy = (): boolean => state.status === 'loading' || state.loadingMore || state.refreshing;
  /** The refresh queued while the list was busy, and how to tell its callers that it ran. */
  let queued: { readonly done: Promise<void>; readonly settle: () => void } | null = null;

  function queueRefresh(): Promise<void> {
    if (queued === null) {
      let settle: () => void = () => undefined;
      const done = new Promise<void>((resolve) => (settle = resolve));
      queued = { done, settle };
    }
    return queued.done;
  }

  /** Runs the queued refresh once nothing else runs. A list that is not ready (its load failed) has nothing to refresh: the refresh returns at once and its callers are told. */
  function runQueued(): void {
    if (queued === null || busy()) return;
    const { settle } = queued;
    queued = null;
    void refresh().finally(settle);
  }

  async function load(): Promise<void> {
    const mine = ++generation;
    state.status = 'loading';
    state.error = undefined;
    state.loadMoreError = undefined;
    state.loadingMore = false;
    state.refreshing = false;
    try {
      const result = await fetchPage();
      if (mine !== generation) return;
      state.items = [...result.items];
      cursor = result.nextCursor;
      state.hasMore = cursor !== null;
      state.refreshFailed = false;
      state.status = 'ready';
    } catch (error) {
      if (mine !== generation) return;
      state.error = error;
      state.status = 'error';
    } finally {
      runQueued();
    }
  }

  async function loadMore(): Promise<void> {
    if (cursor === null || busy()) return;
    const mine = generation;
    state.loadingMore = true;
    try {
      const result = await fetchPage(cursor);
      if (mine !== generation) return;
      state.items = withPage(state.items, result.items);
      cursor = result.nextCursor;
      state.hasMore = cursor !== null;
      state.loadMoreError = undefined;
    } catch (error) {
      if (mine === generation) state.loadMoreError = error;
    } finally {
      if (mine === generation) state.loadingMore = false;
      runQueued();
    }
  }

  async function refresh(options: RefreshOptions = {}): Promise<void> {
    if (busy() && options.queue === true) return queueRefresh();
    if (state.status !== 'ready' || busy()) return;
    const mine = generation;
    state.refreshing = true;
    try {
      const items: T[] = [];
      const shown = state.items.length;
      let next: string | null = null;
      do {
        const left = shown - items.length;
        const result: Awaited<ReturnType<FetchPage<T>>> = await fetchPage(next ?? undefined, left > USUAL_ROWS ? Math.min(left, MOST_ROWS) : undefined);
        items.splice(0, items.length, ...withPage(items, result.items));
        next = result.nextCursor;
      } while (next !== null && items.length < shown);
      if (mine !== generation) return;
      state.items = items;
      cursor = next;
      state.hasMore = cursor !== null;
      state.refreshFailed = false;
      state.loadMoreError = undefined;
    } catch {
      if (mine === generation) state.refreshFailed = true;
    } finally {
      if (mine === generation) state.refreshing = false;
      runQueued();
    }
  }

  return { state, load, loadMore, refresh };
}
