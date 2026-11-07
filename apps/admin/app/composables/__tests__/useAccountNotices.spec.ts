// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import { useAccountNotices } from '../useAccountNotices';

const notice = (id: string, readAt: string | null = null) => ({ id, kind: 'AGENT_RENAMED', createdAt: '2026-11-07T10:00:00.000Z', readAt, rename: { provider: 'workspace' } });
const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });

let answers: Map<string, () => unknown>;
let calls: Array<{ url: string; method: string | undefined; query: unknown }>;

beforeEach(() => {
  calls = [];
  answers = new Map();
  const api = vi.fn((url: string, options?: { method?: string; query?: unknown }) => {
    calls.push({ url, method: options?.method, query: options?.query });
    const answer = answers.get(url);
    return answer === undefined ? Promise.reject(refusal(404, 'NOT_FOUND')) : Promise.resolve(answer());
  });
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

describe('the notices about the agent themself', () => {
  it('reads their unread count for the badge', async () => {
    answers.set('/api/me/account-notices/unread-count', () => ({ unreadCount: 2 }));
    const notices = useAccountNotices();
    await flushPromises();
    expect(notices.unreadCount.value).toBe(2);
  });

  it('reads a page, then the next one, without repeating a notice', async () => {
    answers.set('/api/me/account-notices/unread-count', () => ({ unreadCount: 1 }));
    answers.set('/api/me/account-notices', () => (calls.at(-1)?.query as { cursor?: string } | undefined)?.cursor === undefined ? { items: [notice('a1')], nextCursor: 'c1', unreadCount: 1 } : { items: [notice('a1'), notice('a2')], nextCursor: null, unreadCount: 1 });
    const notices = useAccountNotices();
    await notices.load();
    expect(notices.notices.value.map((item) => item.id)).toEqual(['a1']);
    expect(notices.hasMore.value).toBe(true);
    await notices.more();
    expect(notices.notices.value.map((item) => item.id)).toEqual(['a1', 'a2']);
    expect(notices.hasMore.value).toBe(false);
  });

  it('says it failed when a page cannot be read, so the bell can still show the ticket notices', async () => {
    answers.set('/api/me/account-notices/unread-count', () => ({ unreadCount: 0 }));
    const notices = useAccountNotices();
    await notices.load();
    expect(notices.status.value).toBe('error');
  });

  it('marks one read at its own endpoint and reads the count again', async () => {
    let unread = 1;
    answers.set('/api/me/account-notices/unread-count', () => ({ unreadCount: unread }));
    answers.set('/api/me/account-notices', () => ({ items: [notice('a1')], nextCursor: null, unreadCount: 1 }));
    answers.set('/api/me/account-notices/a1/read', () => {
      unread = 0;
      return null;
    });
    const notices = useAccountNotices();
    await notices.load();
    await notices.markRead('a1');
    expect(calls.some((call) => call.url === '/api/me/account-notices/a1/read' && call.method === 'POST')).toBe(true);
    expect(notices.notices.value[0]?.readAt).not.toBeNull();
    expect(notices.unreadCount.value).toBe(0);
  });

  it('marks every unread one it shows read, as the API has no «all» for them', async () => {
    answers.set('/api/me/account-notices/unread-count', () => ({ unreadCount: 2 }));
    answers.set('/api/me/account-notices', () => ({ items: [notice('a1'), notice('a2', '2026-11-07T09:00:00.000Z'), notice('a3')], nextCursor: null, unreadCount: 2 }));
    answers.set('/api/me/account-notices/a1/read', () => null);
    answers.set('/api/me/account-notices/a3/read', () => null);
    const notices = useAccountNotices();
    await notices.load();
    await notices.markAll();
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.url)).toEqual(['/api/me/account-notices/a1/read', '/api/me/account-notices/a3/read']);
    expect(notices.notices.value.every((item) => item.readAt !== null)).toBe(true);
  });
});
