import { reactive } from 'vue';

type FetchPage<T> = (cursor?: string) => Promise<{ readonly items: readonly T[]; readonly nextCursor: string | null }>;

/** More than this many pages on screen are not all refreshed at once: the refresh keeps to the first ones. */
const REFRESH_PAGES = 5;

export interface TicketListState<T> {
  items: T[];
  status: 'idle' | 'loading' | 'ready' | 'error';
  hasMore: boolean;
  loadingMore: boolean;
  refreshing: boolean;
  /** The last refresh failed: what is on screen is older than it looks. */
  refreshFailed: boolean;
  error: unknown;
  /** The next page could not be added: the rows on screen are fine, and the "load more" button is the way to try again. Cleared by any later success. */
  loadMoreError: unknown;
}

/**
 * The list on screen. `load` starts over; `loadMore` adds the next page; `refresh` fetches again as many pages as are shown and swaps the rows in one go, so selection and scroll stay put.
 * A failed refresh keeps the rows and says so. Only one request runs at a time, and the answer of a load that a newer load replaced is dropped.
 */
export function createTicketListStore<T>(fetchPage: FetchPage<T>) {
  const state = reactive<TicketListState<T>>({ items: [], status: 'idle', hasMore: false, loadingMore: false, refreshing: false, refreshFailed: false, error: undefined, loadMoreError: undefined }) as TicketListState<T>;
  let cursor: string | null = null;
  let pages = 0;
  let generation = 0;
  const busy = (): boolean => state.status === 'loading' || state.loadingMore || state.refreshing;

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
      pages = 1;
      state.hasMore = cursor !== null;
      state.refreshFailed = false;
      state.status = 'ready';
    } catch (error) {
      if (mine !== generation) return;
      state.error = error;
      state.status = 'error';
    }
  }

  async function loadMore(): Promise<void> {
    if (cursor === null || busy()) return;
    const mine = generation;
    state.loadingMore = true;
    try {
      const result = await fetchPage(cursor);
      if (mine !== generation) return;
      state.items = [...state.items, ...result.items];
      cursor = result.nextCursor;
      pages += 1;
      state.hasMore = cursor !== null;
      state.loadMoreError = undefined;
    } catch (error) {
      if (mine === generation) state.loadMoreError = error;
    } finally {
      if (mine === generation) state.loadingMore = false;
    }
  }

  async function refresh(): Promise<void> {
    if (state.status !== 'ready' || busy()) return;
    const mine = generation;
    state.refreshing = true;
    try {
      const items: T[] = [];
      let next: string | null = null;
      let fetched = 0;
      for (let page = 0; page < Math.min(pages, REFRESH_PAGES); page += 1) {
        const result: Awaited<ReturnType<FetchPage<T>>> = await fetchPage(next ?? undefined);
        items.push(...result.items);
        next = result.nextCursor;
        fetched += 1;
        if (next === null) break;
      }
      if (mine !== generation) return;
      state.items = items;
      cursor = next;
      pages = fetched;
      state.hasMore = cursor !== null;
      state.refreshFailed = false;
      state.loadMoreError = undefined;
    } catch {
      if (mine === generation) state.refreshFailed = true;
    } finally {
      if (mine === generation) state.refreshing = false;
    }
  }

  return { state, load, loadMore, refresh };
}
