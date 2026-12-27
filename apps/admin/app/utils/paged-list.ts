import { reactive } from 'vue';

type Api = <T>(url: string) => Promise<T>;
/** A filter with several values is sent as its parameter repeated. */
export type Filter = Readonly<Record<string, string | readonly string[] | undefined>>;

interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export interface PagedListState<T> {
  items: T[];
  nextCursor: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Why the first page could not be read. */
  error: unknown;
  loadingMore: boolean;
  /** Why the next page could not be read; what was read stays. */
  loadMoreError: unknown;
  /** A reload failed: the rows on screen are the last ones that were read, and may be old. */
  stale: boolean;
}

/**
 * A list the API gives page by page (agents, API keys): the first page for a filter, then the next ones on request. Only the answer to the LAST thing asked is kept: a page asked for before the
 * list was read again (the filter changed, an action refreshed it) is dropped, so its rows and its cursor never join a list they do not belong to.
 */
export function createPagedList<T extends { readonly id: string }>({ api, url, limit }: { readonly api: Api; readonly url: string; readonly limit: number }) {
  return createKeyedPagedList<T>({ api, url, limit, keyOf: (item) => item.id });
}

/** `createPagedList` for rows known by another key than an `id` (a company suggestion is its domain): `keyOf` says which, so a row two pages repeat is kept once. */
export function createKeyedPagedList<T>({ api, url, limit, keyOf }: { readonly api: Api; readonly url: string; readonly limit: number; readonly keyOf: (item: T) => string }) {
  const state = reactive({ items: [], nextCursor: null, status: 'idle', error: undefined, loadingMore: false, loadMoreError: undefined, stale: false }) as PagedListState<T>;
  let filter: Filter = {};
  let generation = 0;

  const query = (cursor?: string): string => {
    const params = new URLSearchParams({ limit: String(limit) });
    for (const [key, value] of Object.entries(filter)) {
      if (typeof value !== 'string') for (const one of value ?? []) params.append(key, one);
      else if (value !== '') params.set(key, value);
    }
    if (cursor !== undefined) params.set('cursor', cursor);
    return `${url}?${params.toString()}`;
  };

  async function read(next: Filter | undefined, keepRows: boolean): Promise<void> {
    if (next !== undefined) filter = next;
    const mine = ++generation;
    state.loadingMore = false;
    state.loadMoreError = undefined;
    if (!keepRows) {
      state.status = 'loading';
      state.error = undefined;
      state.items = [];
      state.nextCursor = null;
    }
    try {
      const page = await api<Page<T>>(query());
      if (mine !== generation) return;
      state.items = [...page.items];
      state.nextCursor = page.nextCursor;
      state.error = undefined;
      state.stale = false;
      state.status = 'ready';
    } catch (error) {
      if (mine !== generation) return;
      if (keepRows) {
        state.stale = true;
      } else {
        state.error = error;
        state.status = 'error';
      }
    }
  }

  async function loadMore(): Promise<void> {
    const cursor = state.nextCursor;
    if (cursor === null || state.loadingMore) return;
    const mine = generation;
    state.loadingMore = true;
    state.loadMoreError = undefined;
    try {
      const page = await api<Page<T>>(query(cursor));
      if (mine !== generation) return;
      const known = new Set(state.items.map(keyOf));
      state.items = [...state.items, ...page.items.filter((item) => !known.has(keyOf(item)))];
      state.nextCursor = page.nextCursor;
    } catch (error) {
      if (mine === generation) state.loadMoreError = error;
    } finally {
      if (mine === generation) state.loadingMore = false;
    }
  }

  return {
    state,
    /** Reads the first page for this filter (none keeps the one it had), emptying the list until it arrives. */
    load: (next?: Filter): Promise<void> => read(next, false),
    /** Reads the first page again with the same filter, keeping the rows on screen meanwhile (after an action). */
    reload: (): Promise<void> => read(undefined, true),
    loadMore,
  };
}

export type PagedList<T extends { readonly id: string }> = ReturnType<typeof createPagedList<T>>;
export type KeyedPagedList<T> = ReturnType<typeof createKeyedPagedList<T>>;
