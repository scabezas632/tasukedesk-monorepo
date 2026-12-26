// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { usePeople } from '../usePeople';

const problem = (code: string) => Object.assign(new Error(code), { statusCode: 500, data: { data: { code } } });

let platformAdmin: Ref<boolean>;
let calls: Array<{ url: string; options: { method?: string; body?: Record<string, unknown> } | undefined }>;
let answers: Array<() => unknown>;
let me: { status: Ref<string>; error: Ref<unknown>; refresh: Mock<() => Promise<void>> };
let reloadAfterAction: () => unknown;

beforeEach(() => {
  platformAdmin = ref(true);
  calls = [];
  answers = [];
  me = { status: ref('success'), error: ref(undefined), refresh: vi.fn<() => Promise<void>>(() => Promise.resolve()) };
  const agent = computed(() => ({ platformAdmin: platformAdmin.value, memberships: [] }));
  const api = vi.fn((url: string, options?: { method?: string; body?: Record<string, unknown> }) => {
    calls.push({ url, options });
    if (url === '/api/platform/products') return Promise.resolve({ items: [] });
    const next = answers.shift();
    return Promise.resolve().then(() => (next === undefined ? { items: [{ id: 'a1' }], nextCursor: null } : next()));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useWorkspace: () => ({ me, products: { error: ref(undefined), status: ref('success'), refresh: vi.fn() }, agent }),
    useConfigSubmit: (reload: () => unknown) => {
      reloadAfterAction = reload;
      return vi.fn();
    },
    useAsyncData: (_key: string, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>();
      const error = ref<unknown>();
      const refresh = async (): Promise<void> => {
        data.value = await handler();
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, refresh };
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
});

const searches = () => calls.filter((call) => call.url.startsWith('/api/agents'));

describe('the people of the organization, as the page reads them', () => {
  it('reads nothing for an agent who is not a platform administrator', async () => {
    platformAdmin.value = false;
    const people = usePeople();
    await flushPromises();
    expect(calls).toEqual([]);
    expect(people.screen.value.state).toBe('forbidden');
  });

  it('always reads with the search, whose filters go in the body of a POST', async () => {
    const people = usePeople();
    await flushPromises();
    expect(searches()).toEqual([{ url: '/api/agents/search', options: { method: 'POST', body: { limit: 50 } } }]);
    expect(people.screen.value.state).toBe('ready');
    expect(people.agents.value).toEqual([{ id: 'a1' }]);
  });

  it('waits a moment after the last key, sends the text trimmed and never in an address; the selects apply at once', async () => {
    vi.useFakeTimers();
    const people = usePeople();
    await flushPromises();
    people.search.value = 'a';
    await flushPromises();
    people.search.value = '  ana  ';
    await flushPromises();
    await vi.advanceTimersByTimeAsync(299);
    expect(searches()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(searches()[1]!.options!.body).toEqual({ q: 'ana', limit: 50 });
    people.application.value = 'dojo';
    people.productId.value = 'p1';
    await flushPromises();
    expect(searches().at(-1)!.options!.body).toEqual({ q: 'ana', application: 'KNOWLEDGE', productId: 'p1', limit: 50 });
    // ADR-0173 §9: the role of Shirase has no product.
    people.application.value = 'shirase';
    await flushPromises();
    expect(searches().at(-1)!.options!.body).toEqual({ q: 'ana', application: 'BULLETINS', limit: 50 });
    people.application.value = 'desk';
    await flushPromises();
    expect(searches().at(-1)!.options!.body).toMatchObject({ application: 'DESK' });
    expect(calls.map((call) => call.url).join(' ')).not.toContain('ana');
  });

  it('never lets an old answer replace a newer one', async () => {
    let first: (page: unknown) => void = () => undefined;
    answers = [() => new Promise((resolve) => (first = resolve)), () => ({ items: [{ id: 'new' }], nextCursor: null })];
    const people = usePeople();
    await flushPromises();
    people.productId.value = 'p1';
    await flushPromises();
    first({ items: [{ id: 'old' }], nextCursor: null });
    await flushPromises();
    expect(people.agents.value).toEqual([{ id: 'new' }]);
  });

  it('keeps the screen while another search is read or fails, saying so in place of the list', async () => {
    let answer: (page: unknown) => void = () => undefined;
    const people = usePeople();
    await flushPromises();
    answers = [() => new Promise((resolve) => (answer = resolve)), () => { throw problem('API_UNREACHABLE'); }];
    people.productId.value = 'p1';
    await flushPromises();
    expect([people.screen.value.state, people.loading.value, people.agents.value]).toEqual(['ready', true, []]);
    answer({ items: [], nextCursor: null });
    await flushPromises();
    expect(people.loading.value).toBe(false);
    people.productId.value = 'p2';
    await flushPromises();
    expect([people.screen.value.state, people.error.value]).toEqual(['ready', 'API_UNREACHABLE']);
    await people.retry();
    await flushPromises();
    expect(people.error.value).toBeUndefined();
  });

  it('says why the first page could not be read in place of the screen, and reads it when it is asked again', async () => {
    answers = [() => { throw problem('API_UNREACHABLE'); }];
    const people = usePeople();
    await flushPromises();
    expect([people.screen.value, people.error.value]).toEqual([{ state: 'error', code: 'API_UNREACHABLE' }, undefined]);
    await people.retry();
    expect([people.screen.value.state, people.agents.value, searches().length]).toEqual(['ready', [{ id: 'a1' }], 2]);
  });

  it('keeps the people on screen when the next page, or a reload after an action, fails, and reads them when it is asked again', async () => {
    const page = () => ({ items: [{ id: 'a1' }], nextCursor: 'c1' });
    const broken = () => { throw problem('API_UNREACHABLE'); };
    answers = [page, broken, page, broken, page];
    const people = usePeople();
    await flushPromises();
    await people.loadMore();
    expect([people.loadMoreError.value, people.agents.value]).toEqual(['API_UNREACHABLE', [{ id: 'a1' }]]);
    await people.retry();
    expect([people.loadMoreError.value, searches().at(-1)!.options!.body]).toEqual([undefined, { limit: 50 }]);
    await reloadAfterAction();
    expect([people.stale.value, people.screen.value.state, people.agents.value]).toEqual([true, 'ready', [{ id: 'a1' }]]);
    await people.retry();
    expect(people.stale.value).toBe(false);
    await people.retry(); // nothing failed since: the list is not read again
    expect(searches()).toHaveLength(5);
  });

  it('asks for the next page with the same filters, and reads again after an action', async () => {
    answers = [() => ({ items: [{ id: 'a1' }], nextCursor: 'c1' }), () => ({ items: [{ id: 'a0' }], nextCursor: null })];
    const people = usePeople();
    await flushPromises();
    expect(people.hasMore.value).toBe(true);
    await people.loadMore();
    expect(searches().at(-1)!.options!.body).toEqual({ limit: 50, cursor: 'c1' });
    expect(people.agents.value).toEqual([{ id: 'a1' }, { id: 'a0' }]);
    await reloadAfterAction();
    expect(searches().at(-1)!.options!.body).toEqual({ limit: 50 });
  });
});
