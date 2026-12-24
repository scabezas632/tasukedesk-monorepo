import { describe, expect, it, vi } from 'vitest';
import { createTicketListStore } from '../ticket-list-store';

interface Item {
  readonly id: string;
}
const page = (...ids: string[]) => ids.map((id) => ({ id }));

/** A list of 5 tickets served two at a time, the way a keyset cursor serves them. */
function server(all: string[], size = 2) {
  const fetchPage = vi.fn((cursor?: string) => {
    const start = cursor === undefined ? 0 : Number(cursor);
    const end = start + size;
    return Promise.resolve({ items: page(...all.slice(start, end)), nextCursor: end < all.length ? String(end) : null });
  });
  return { fetchPage, all };
}

describe('the ticket list store', () => {
  it('loads the first page', async () => {
    const { fetchPage } = server(['a', 'b', 'c', 'd', 'e']);
    const store = createTicketListStore<Item>(fetchPage);
    expect(store.state.status).toBe('idle');
    const loading = store.load();
    expect(store.state.status).toBe('loading');
    await loading;
    expect(store.state).toMatchObject({ status: 'ready', hasMore: true });
    expect(store.state.items.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('adds the next page below the first, and knows when there is no more', async () => {
    const { fetchPage } = server(['a', 'b', 'c']);
    const store = createTicketListStore<Item>(fetchPage);
    await store.load();
    await store.loadMore();
    expect(store.state.items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(store.state.hasMore).toBe(false);
    await store.loadMore();
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  // The triage and priority orders use keys that change (the last activity, the priority): a ticket that moves while the agent scrolls can come again in a later page.
  it('does not show a ticket twice when a later page brings one that is already on screen, and keeps its first place', async () => {
    const pages: Array<{ items: Item[]; nextCursor: string | null }> = [
      { items: page('a', 'b'), nextCursor: '2' },
      { items: page('c', 'a'), nextCursor: '4' }, // `a` was answered meanwhile and came again, later in the order
      { items: page('d', 'c', 'e'), nextCursor: null },
    ];
    const fetchPage = vi.fn((cursor?: string) => Promise.resolve(pages[cursor === undefined ? 0 : cursor === '2' ? 1 : 2] as (typeof pages)[number]));
    const store = createTicketListStore<Item>(fetchPage);
    await store.load();
    await store.loadMore();
    expect(store.state.items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    await store.loadMore();
    expect(store.state.items.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(store.state.hasMore).toBe(false);
  });

  it('updates the row on screen with the newer data of a ticket that comes again, in the place it already has', async () => {
    interface Row extends Item { readonly priority: string }
    const pages: Array<{ items: Row[]; nextCursor: string | null }> = [
      { items: [{ id: 'a', priority: 'NORMAL' }, { id: 'b', priority: 'NORMAL' }], nextCursor: '2' },
      { items: [{ id: 'c', priority: 'NORMAL' }, { id: 'a', priority: 'URGENT' }], nextCursor: null }, // `a` was raised meanwhile and is read again, with its new priority
    ];
    const fetchPage = vi.fn((cursor?: string) => Promise.resolve(pages[cursor === undefined ? 0 : 1] as (typeof pages)[number]));
    const store = createTicketListStore<Row>(fetchPage);
    await store.load();
    await store.loadMore();
    expect(store.state.items.map((item) => [item.id, item.priority])).toEqual([['a', 'URGENT'], ['b', 'NORMAL'], ['c', 'NORMAL']]);
  });

  it('does not show a ticket twice after a refresh that read several pages either', async () => {
    const pages: Record<string, { items: Item[]; nextCursor: string | null }> = {
      first: { items: page('a', 'b'), nextCursor: '2' },
      '2': { items: page('b', 'c'), nextCursor: null }, // `b` moved between the two reads
    };
    const fetchPage = vi.fn((cursor?: string) => Promise.resolve(pages[cursor ?? 'first'] as (typeof pages)[string]));
    const store = createTicketListStore<Item>(fetchPage);
    await store.load();
    await store.loadMore();
    await store.refresh();
    expect(store.state.items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it('refreshes as many pages as are on screen and swaps the rows in one go', async () => {
    const data = ['a', 'b', 'c', 'd', 'e'];
    const { fetchPage } = server(data);
    const store = createTicketListStore<Item>(fetchPage);
    await store.load();
    await store.loadMore();
    const before = store.state.items;
    data.splice(0, 1, 'z'); // a ticket changed and is now first
    await store.refresh();
    expect(store.state.items.map((item) => item.id)).toEqual(['z', 'b', 'c', 'd']);
    expect(store.state.items).not.toBe(before);
    expect(store.state.hasMore).toBe(true);
  });

  // The list grows as the agent scrolls: a refresh that kept only its first pages would take away the rows they are reading, every 30 seconds.
  it('keeps every row on screen through a refresh, however far the agent scrolled, in as few requests as the API allows', async () => {
    const all = Array.from({ length: 400 }, (_, index) => `t${index}`);
    const fetchPage = vi.fn((cursor?: string, rows = 30) => {
      const start = Number(cursor ?? 0);
      return Promise.resolve({ items: page(...all.slice(start, start + rows)), nextCursor: start + rows < all.length ? String(start + rows) : null });
    });
    const store = createTicketListStore<Item>(fetchPage);
    await store.load();
    for (let more = 0; more < 8; more += 1) await store.loadMore();
    expect(store.state.items).toHaveLength(270);
    fetchPage.mockClear();
    all.splice(3, 1); // a ticket left the list
    await store.refresh();
    expect(store.state.items.map((item) => item.id)).toEqual(all.slice(0, 270));
    expect(fetchPage.mock.calls).toEqual([[undefined, 100], ['100', 100], ['200', 70]]);
    await store.loadMore();
    expect(store.state.items.map((item) => item.id)).toEqual(all.slice(0, 300));
  });

  it('asks for a page of the usual size when no more than that is on screen, so a list that was short can grow', async () => {
    const all = ['a'];
    const { fetchPage } = server(all, 30);
    const store = createTicketListStore<Item>(fetchPage);
    await store.load();
    all.push('b', 'c');
    fetchPage.mockClear();
    await store.refresh();
    expect(store.state.items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(fetchPage).toHaveBeenCalledExactlyOnceWith(undefined, undefined);
  });

  it('keeps what is on screen when a refresh fails, and says so', async () => {
    const { fetchPage } = server(['a', 'b', 'c']);
    const store = createTicketListStore<Item>(fetchPage);
    await store.load();
    fetchPage.mockRejectedValueOnce(Object.assign(new Error('down'), { data: { code: 'API_UNREACHABLE' } }));
    await store.refresh();
    expect(store.state.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(store.state.status).toBe('ready');
    expect(store.state.refreshFailed).toBe(true);
    await store.refresh();
    expect(store.state.refreshFailed).toBe(false);
  });

  it('fails the first load with the error, and offers to try again', async () => {
    const fetchPage = vi.fn().mockRejectedValueOnce(Object.assign(new Error('no'), { data: { code: 'TICKET_LIST_NOT_ALLOWED' } })).mockResolvedValueOnce({ items: page('a'), nextCursor: null });
    const store = createTicketListStore<Item>(fetchPage);
    await store.load();
    expect(store.state.status).toBe('error');
    expect(store.state.error).toMatchObject({ data: { code: 'TICKET_LIST_NOT_ALLOWED' } });
    await store.load();
    expect(store.state).toMatchObject({ status: 'ready', error: undefined });
  });

  it('does not start a refresh or another page while one is running', async () => {
    const { fetchPage } = server(['a', 'b', 'c', 'd']);
    const store = createTicketListStore<Item>(fetchPage);
    await store.load();
    fetchPage.mockClear();
    await Promise.all([store.loadMore(), store.loadMore(), store.refresh()]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  describe('a refresh that must not be lost (the one after a kanban move, ADR-0064 §4)', () => {
    /** A server whose answers wait until the test lets them through, in the order they were asked. */
    function heldServer() {
      const held: Array<() => void> = [];
      let data = ['a'];
      const fetchPage = vi.fn(() => {
        const items = page(...data);
        return new Promise<{ items: Item[]; nextCursor: null }>((resolve) => held.push(() => resolve({ items, nextCursor: null })));
      });
      const release = async (): Promise<void> => {
        held.shift()?.();
        await vi.waitFor(() => undefined);
      };
      return { fetchPage, release, change: (ids: string[]) => (data = ids) };
    }

    it('runs once more after the refresh in flight when it is asked while that one runs, and reads what changed since', async () => {
      const { fetchPage, release, change } = heldServer();
      const store = createTicketListStore<Item>(fetchPage);
      const loading = store.load();
      await release();
      await loading;
      const poll = store.refresh(); // reads ['a'] and is held
      change(['b']); // the move happens on the server while the poll is in flight
      const afterMove = store.refresh({ queue: true });
      await release();
      await poll;
      expect(store.state.items.map((item) => item.id)).toEqual(['a']);
      await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(3));
      await release();
      await afterMove;
      expect(store.state.items.map((item) => item.id)).toEqual(['b']);
    });

    it('runs once more after a page that was being added', async () => {
      const fetchPage = vi.fn().mockResolvedValueOnce({ items: page('a'), nextCursor: '1' });
      const store = createTicketListStore<Item>(fetchPage);
      await store.load();
      fetchPage.mockResolvedValueOnce({ items: page('b'), nextCursor: null }).mockResolvedValueOnce({ items: page('a', 'c'), nextCursor: null });
      await Promise.all([store.loadMore(), store.refresh({ queue: true })]);
      expect(store.state.items.map((item) => item.id)).toEqual(['a', 'c']);
      expect(fetchPage).toHaveBeenCalledTimes(3);
    });

    it('is coalesced: several asked while one runs make a single refresh after it', async () => {
      const { fetchPage, release } = heldServer();
      const store = createTicketListStore<Item>(fetchPage);
      const loading = store.load();
      await release();
      await loading;
      const poll = store.refresh();
      const queued = [store.refresh({ queue: true }), store.refresh({ queue: true })];
      await release();
      await poll;
      await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(3));
      await release();
      await Promise.all(queued);
      expect(fetchPage).toHaveBeenCalledTimes(3);
    });

    it('runs at once when nothing else is running', async () => {
      const { fetchPage } = server(['a', 'b']);
      const store = createTicketListStore<Item>(fetchPage);
      await store.load();
      fetchPage.mockClear();
      await store.refresh({ queue: true });
      expect(fetchPage).toHaveBeenCalledTimes(1);
    });

    it('is given up when the first load fails, since there is nothing on screen to refresh', async () => {
      const fetchPage = vi.fn().mockRejectedValueOnce(new Error('down'));
      const store = createTicketListStore<Item>(fetchPage);
      await Promise.all([store.load(), store.refresh({ queue: true })]);
      expect(store.state.status).toBe('error');
      expect(fetchPage).toHaveBeenCalledTimes(1);
    });
  });

  it('drops the answer of a load that a newer load replaced', async () => {
    let release: (value: { items: Item[]; nextCursor: null }) => void = () => undefined;
    const slow = new Promise<{ items: Item[]; nextCursor: null }>((resolve) => (release = resolve));
    const fetchPage = vi.fn().mockReturnValueOnce(slow).mockResolvedValueOnce({ items: page('new'), nextCursor: null });
    const store = createTicketListStore<Item>(fetchPage);
    const stale = store.load();
    await store.load();
    release({ items: page('old'), nextCursor: null });
    await stale;
    expect(store.state.items.map((item) => item.id)).toEqual(['new']);
  });

  describe('a page that could not be added', () => {
    const failing = async () => {
      const { fetchPage } = server(['a', 'b', 'c', 'd', 'e']);
      const store = createTicketListStore<Item>(fetchPage);
      await store.load();
      fetchPage.mockRejectedValueOnce(Object.assign(new Error('down'), { data: { data: { code: 'API_UNREACHABLE' } } }));
      await store.loadMore();
      return { store, fetchPage };
    };

    it('is its own error: the list stays, ready, with no error of the list, and the cursor is kept to try again', async () => {
      const { store } = await failing();
      expect(store.state).toMatchObject({ status: 'ready', error: undefined, hasMore: true, loadingMore: false });
      expect(store.state.loadMoreError).toBeDefined();
      expect(store.state.items.map((item) => item.id)).toEqual(['a', 'b']);
    });

    it('is forgotten when the next page comes', async () => {
      const { store } = await failing();
      await store.loadMore();
      expect(store.state.loadMoreError).toBeUndefined();
      expect(store.state.items.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd']);
    });

    it('is forgotten when a refresh works, and when the list starts over', async () => {
      const first = await failing();
      await first.store.refresh();
      expect(first.store.state.loadMoreError).toBeUndefined();
      const second = await failing();
      await second.store.load();
      expect(second.store.state.loadMoreError).toBeUndefined();
    });
  });
});
