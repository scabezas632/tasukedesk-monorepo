// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import { useNotifications } from '../useNotifications';

interface Notice {
  id: string;
  readAt: string | null;
}
const notice = (id: string, readAt: string | null = null): Notice => ({ id, readAt });
const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });

/** A request the test answers when it wants, so two of them can cross. */
interface Pending {
  url: string;
  query: Record<string, unknown> | undefined;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

let pending: Pending[];
let unreadReads: number;

beforeEach(() => {
  pending = [];
  unreadReads = 0;
  const api = vi.fn(
    (url: string, options?: { query?: Record<string, unknown> }) =>
      new Promise((resolve, reject) => {
        if (url === '/api/me/notifications/unread-count') {
          unreadReads += 1;
          resolve({ unreadCount: 7 });
          return;
        }
        pending.push({ url, query: options?.query, resolve, reject });
      }),
  );
  Object.assign(globalThis, {
    useApi: () => api,
    useWorkspace: () => ({ agent: ref({ id: 'ada' }) }),
    useAsyncData: (_key: string, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>();
      const refresh = async (): Promise<void> => {
        data.value = await handler();
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, refresh };
    },
  });
});
afterEach(() => vi.restoreAllMocks());

const answer = async (index: number, value: unknown): Promise<void> => {
  pending[index]?.resolve(value);
  await flushPromises();
};

describe('the notices of the bell', () => {
  it('appends the next page without repeating a notice it already shows', async () => {
    const bell = useNotifications();
    void bell.load();
    await answer(0, { items: [notice('n3'), notice('n2')], nextCursor: 'c1', unreadCount: 3 });
    void bell.more();
    await answer(1, { items: [notice('n2'), notice('n1')], nextCursor: null, unreadCount: 3 });

    expect(pending[1]?.query).toMatchObject({ cursor: 'c1' });
    expect(bell.notices.value.map((item) => item.id)).toEqual(['n3', 'n2', 'n1']);
    expect(bell.hasMore.value).toBe(false);
  });

  it('ignores the answer of a page asked for before the bell was opened again', async () => {
    const bell = useNotifications();
    void bell.load();
    await answer(0, { items: [notice('n3')], nextCursor: 'c1', unreadCount: 3 });
    void bell.more();
    void bell.load();
    await answer(2, { items: [notice('n4'), notice('n3')], nextCursor: 'c2', unreadCount: 4 });
    await answer(1, { items: [notice('n1')], nextCursor: null, unreadCount: 1 });

    expect(bell.notices.value.map((item) => item.id)).toEqual(['n4', 'n3']);
    expect(bell.hasMore.value).toBe(true);
    expect(bell.unreadCount.value).toBe(4);
    expect(bell.status.value).toBe('success');
  });

  it('asks for no second next page while one is on its way', async () => {
    const bell = useNotifications();
    void bell.load();
    await answer(0, { items: [notice('n3')], nextCursor: 'c1', unreadCount: 3 });
    void bell.more();
    void bell.more();

    expect(pending).toHaveLength(2);
  });

  it('asks for the next page of a reopened bell even while a page of the earlier opening is still on its way', async () => {
    const bell = useNotifications();
    void bell.load();
    await answer(0, { items: [notice('n3')], nextCursor: 'c1', unreadCount: 3 });
    void bell.more(); // never answered: the bell closes and opens again
    void bell.load();
    await answer(2, { items: [notice('n4'), notice('n3')], nextCursor: 'c2', unreadCount: 4 });
    void bell.more();
    expect(pending).toHaveLength(4);
    expect(pending[3]?.query).toMatchObject({ cursor: 'c2' });

    await answer(1, { items: [notice('n1')], nextCursor: null, unreadCount: 1 }); // the old page ends while the new one is on its way
    void bell.more();
    expect(pending).toHaveLength(4);
  });

  it('shows the error when a page cannot be read', async () => {
    const bell = useNotifications();
    void bell.load();
    pending[0]?.reject(refusal(503, 'API_UNREACHABLE'));
    await flushPromises();

    expect(bell.status.value).toBe('error');
  });

  describe('marking one read', () => {
    it('takes a notice the API no longer shows (404) off the list, and reads the count again', async () => {
      const bell = useNotifications();
      void bell.load();
      await answer(0, { items: [notice('n2'), notice('n1')], nextCursor: null, unreadCount: 2 });
      const reads = unreadReads;
      const marking = bell.markRead('n2');
      pending[1]?.reject(refusal(404, 'NOTIFICATION_NOT_FOUND'));
      await marking;

      expect(bell.notices.value.map((item) => item.id)).toEqual(['n1']);
      expect(unreadReads).toBe(reads + 1);
    });

    it('keeps the notice, unread, when the failure is anything else (the network, a 5xx, an ended session)', async () => {
      const bell = useNotifications();
      void bell.load();
      await answer(0, { items: [notice('n2'), notice('n1')], nextCursor: null, unreadCount: 2 });
      const marking = bell.markRead('n2');
      pending[1]?.reject(refusal(503, 'API_UNREACHABLE'));
      await marking;

      expect(bell.notices.value).toEqual([notice('n2'), notice('n1')]);
    });
  });

  it('leaves the list as it is when marking all fails, and reads the count again', async () => {
    const bell = useNotifications();
    void bell.load();
    await answer(0, { items: [notice('n1')], nextCursor: null, unreadCount: 1 });
    const reads = unreadReads;
    const marking = bell.markAll();
    pending[1]?.reject(refusal(500, 'UNKNOWN'));
    await marking;

    expect(bell.notices.value).toEqual([notice('n1')]);
    expect(unreadReads).toBe(reads + 1);
  });
});
