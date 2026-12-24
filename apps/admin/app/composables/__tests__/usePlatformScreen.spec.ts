// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { usePlatformScreen } from '../usePlatformScreen';

const problem = (code: string) => Object.assign(new Error(code), { statusCode: 500, data: { data: { code } } });

let platformAdmin: Ref<boolean>;
let loaded: Ref<boolean>;
let agent: Ref<{ platformAdmin: boolean; memberships: unknown[] } | undefined>;
let calls: string[];
let answers: Array<() => unknown>;
let me: { status: Ref<string>; error: Ref<unknown>; refresh: Mock<() => Promise<void>> };

beforeEach(() => {
  platformAdmin = ref(true);
  loaded = ref(true);
  agent = computed(() => (loaded.value ? { platformAdmin: platformAdmin.value, memberships: [] } : undefined)); // reactive: it follows who the agent turns out to be
  calls = [];
  answers = [];
  me = { status: ref('success'), error: ref(undefined), refresh: vi.fn<() => Promise<void>>(() => Promise.resolve()) };
  const api = vi.fn((url: string) => {
    calls.push(url);
    if (url === '/api/platform/products') return Promise.resolve({ items: [] });
    const next = answers.shift();
    return Promise.resolve().then(() => (next === undefined ? { items: [{ id: 'a1' }], nextCursor: null } : next()));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useWorkspace: () => ({ me, products: { error: ref(undefined), status: ref('success'), refresh: vi.fn() }, agent, productId: ref(undefined) }),
    useConfigSubmit: () => vi.fn(),
    useAsyncData: (_key: string, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>();
      const error = ref<unknown>();
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
        }
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, refresh };
    },
  });
});
afterEach(() => vi.restoreAllMocks());

const listCalls = (): string[] => calls.filter((url) => url.startsWith('/api/agents'));

describe('the platform screens that list things', () => {
  it('reads nothing for an agent who is not a platform administrator', async () => {
    platformAdmin.value = false;
    const screen = usePlatformScreen<{ id: string }>('/api/agents');
    await flushPromises();
    expect(calls).toEqual([]);
    expect(screen.screen.value.state).toBe('forbidden');
  });

  it('reads the first page once for a platform administrator', async () => {
    usePlatformScreen<{ id: string }>('/api/agents');
    await flushPromises();
    expect(listCalls()).toEqual(['/api/agents?limit=50']);
  });

  // F83c: retry asked for the list without looking at who the agent is, and could read it twice next to the watch.
  it('reads again on retry, once, when the first read failed', async () => {
    answers = [() => Promise.reject(problem('API_UNREACHABLE'))];
    const screen = usePlatformScreen<{ id: string }>('/api/agents');
    await flushPromises();
    expect(screen.screen.value).toEqual({ state: 'error', code: 'API_UNREACHABLE' });
    await screen.retry();
    await flushPromises();
    expect(listCalls()).toHaveLength(2);
    expect(screen.screen.value.state).toBe('ready');
  });

  it('reads the list on retry only when the first read failed: with rows on screen, retry asks for who the agent is and the products, not the list', async () => {
    const screen = usePlatformScreen<{ id: string }>('/api/agents');
    await flushPromises();
    await screen.retry();
    await flushPromises();
    expect(listCalls()).toHaveLength(1);
  });

  // F88: the rows on screen can be old (a reload failed) or incomplete (the next page failed): retry is the way out of both, with one read.
  it('reads the first page again on retry when a reload failed and the rows on screen may be old', async () => {
    const screen = usePlatformScreen<{ id: string }>('/api/agents');
    await flushPromises();
    answers = [() => Promise.reject(problem('API_UNREACHABLE'))];
    await screen.list.reload();
    expect(screen.stale.value).toBe(true);
    await screen.retry();
    await flushPromises();
    expect(listCalls()).toHaveLength(3); // the first read, the failed reload and the one retry asked for
    expect(screen.stale.value).toBe(false);
  });

  it('reads the first page again on retry when the next page could not be added, once', async () => {
    answers = [() => ({ items: [{ id: 'a1' }], nextCursor: 'c2' }), () => Promise.reject(problem('RATE_LIMITED'))];
    const screen = usePlatformScreen<{ id: string }>('/api/agents');
    await flushPromises();
    await screen.list.loadMore();
    expect(screen.loadMoreError.value).toBe('RATE_LIMITED');
    await screen.retry();
    await flushPromises();
    expect(listCalls()).toHaveLength(3);
    expect(screen.loadMoreError.value).toBeUndefined();
  });

  it('asks nothing of the list on retry for an agent who is not entitled', async () => {
    platformAdmin.value = false;
    const screen = usePlatformScreen<{ id: string }>('/api/agents');
    await flushPromises();
    await screen.retry();
    expect(listCalls()).toEqual([]);
  });

  it('does not read the list twice when the retry makes the agent known: the watch owns that read', async () => {
    loaded.value = false;
    me.status.value = 'pending';
    const screen = usePlatformScreen<{ id: string }>('/api/agents');
    await flushPromises();
    expect(listCalls()).toEqual([]);
    me.refresh.mockImplementation(() => {
      loaded.value = true;
      me.status.value = 'success';
      return Promise.resolve();
    });
    await screen.retry();
    await flushPromises();
    expect(listCalls()).toEqual(['/api/agents?limit=50']); // exactly one: the watch read it when the agent became known, and retry did not add a second
  });

  // F83d: a reload that failed after an action used to leave the old rows with no word about it.
  it('says the rows are old when a reload failed, and is clean again once one works', async () => {
    const screen = usePlatformScreen<{ id: string }>('/api/agents');
    await flushPromises();
    expect(screen.stale.value).toBe(false);
    answers = [() => Promise.reject(problem('API_UNREACHABLE'))];
    await screen.list.reload();
    expect(screen.stale.value).toBe(true);
    await screen.list.reload();
    expect(screen.stale.value).toBe(false);
  });
});

// ADR-0170 §9: a product of «Personas» lists who has a role in the application chosen.
describe('the application of the people listed', () => {
  it('asks for it only with a product and only for Dojo, once for each real change', async () => {
    const application = ref<'desk' | 'dojo'>('desk');
    const screen = usePlatformScreen<{ id: string }>('/api/agents', application);
    await flushPromises();
    application.value = 'dojo'; // with no product the list is everybody, whichever the application
    await flushPromises();
    expect(listCalls()).toEqual(['/api/agents?limit=50']);
    screen.filter.value = 'p1';
    await flushPromises();
    application.value = 'desk';
    await flushPromises();
    expect(listCalls().slice(1)).toEqual(['/api/agents?limit=50&productId=p1&application=KNOWLEDGE', '/api/agents?limit=50&productId=p1']);
  });
});
