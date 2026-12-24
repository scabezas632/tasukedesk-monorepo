// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import type { Ref } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { reach } from '../../../test-support/intersection';
import { createLookup } from '../../../utils/directory';
import type { Directory } from '../../../utils/directory';
import QueuePage from '../[[id]].vue';

/**
 * ADR-0082 §5: the text search of the inbox. The text lives in the page alone (never in the address, the history, the browser's storage or a log line) and lists through
 * `POST /api/tickets/search` with the filters of the address; the board is off while it is on. The page is mounted outside Nuxt, so the auto-imported composables are globals.
 */
const TEXT = 'factura duplicada';
const item = (id: string, number: string, statusId = 's-open') => ({
  id,
  number,
  productId: 'p',
  ownerTeamId: 'team1',
  priority: 'NORMAL',
  source: 'WEB',
  statusId,
  statusCategory: statusId === 's-new' ? 'NEW' : 'OPEN',
  topicId: null,
  assigneeId: null,
  subject: `Asunto ${number}`,
  excerpt: '',
  contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: null },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T08:00:00.000Z',
  messageCount: 1,
  discard: null,
  workflowVersion: 1,
});

const directory: Directory = {
  defaultNewStatusId: 's-new',
  statuses: [
    { id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null },
    { id: 's-open', name: 'En progreso', category: 'OPEN', archived: false, syncRole: null },
  ],
  topics: [],
  teams: [],
  agents: [],
  companies: [],
};

interface SearchPage {
  items: ReturnType<typeof item>[];
  nextCursor?: string;
  degraded: boolean;
  truncated: boolean;
}

let route: { params: Record<string, string>; query: Record<string, string | string[]>; path: string };
let replace: ReturnType<typeof vi.fn>;
let push: ReturnType<typeof vi.fn>;
let calls: Array<{ url: string; query: Record<string, unknown>; method?: string; body?: Record<string, unknown> }>;
let searchPages: Record<string, SearchPage>;
let consoleSpies: Array<{ mock: { calls: unknown[][] }; mockRestore: () => void }>;
let productId: Ref<string | undefined>;
let view: Ref<string | undefined>;
/** When set, `POST /api/tickets/search` rejects with it (the BFF forwarded a refusal or failed). */
let searchFailure: Error | undefined;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  route = reactive({ params: { view: 'inbox' }, query: {}, path: '/inbox' });
  replace = vi.fn((next: { query: Record<string, string> }) => {
    route.query = next.query;
    return Promise.resolve();
  });
  push = vi.fn(() => Promise.resolve());
  calls = [];
  productId = ref('p');
  view = ref('inbox');
  searchFailure = undefined;
  searchPages = { first: { items: [item('tk9', 'UNO-9')], degraded: false, truncated: false } };
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
  const api = vi.fn((url: string, options?: { query?: Record<string, unknown>; method?: string; body?: Record<string, unknown> }) => {
    const query = options?.query ?? {};
    calls.push({ url, query, method: options?.method, body: options?.body });
    if (url === '/api/tickets/search') {
      if (searchFailure !== undefined) return Promise.reject(searchFailure);
      const cursor = options?.body?.cursor;
      return Promise.resolve(searchPages[typeof cursor === 'string' ? cursor : 'first']);
    }
    if (url === '/api/tickets/status-counts') {
      const ids = typeof query.statusIds === 'string' ? query.statusIds.split(',') : [];
      return Promise.resolve({ counts: ids.map((statusId) => ({ statusId, count: statusId === 's-open' ? 1 : 0, capped: false })) });
    }
    const items = query.statusId === 's-open' || query.statusId === undefined ? [item('tk1', 'UNO-1')] : [];
    return Promise.resolve({ items, nextCursor: null });
  });
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useHead: () => undefined,
    useRoute: () => route,
    useRouter: () => ({ replace, push }),
    useApi: () => api,
    useNow: () => ref(Date.parse('2026-10-08T12:00:00.000Z')),
    useMediaQuery: () => ref(false),
    usePolling: () => undefined,
    useTicketCache: () => ({ prefetch: vi.fn() }),
    useWorkspace: () => ({
      products: { status: ref('success'), error: ref(undefined), refresh: vi.fn() },
      productList: ref([
        { id: 'p', name: 'Producto Uno', prefix: 'UNO', active: true },
        { id: 'p2', name: 'Producto Dos', prefix: 'DOS', active: true },
      ]),
      productId,
      view,
      agent: ref(undefined),
    }),
    // ADR-0118 §10: the custom field catalog of the product (none here), read through `useCustomFieldCatalog`.
    useAsyncData: () => ({ data: ref(null), status: ref('success'), error: ref(undefined), refresh: vi.fn() }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true), error: ref(undefined), refresh: vi.fn() }),
  });
});
afterEach(() => {
  for (const spy of consoleSpies) spy.mockRestore();
  document.body.innerHTML = '';
});

const mountPage = () => mount(QueuePage, { attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' } } } });
type Page = ReturnType<typeof mountPage>;
const searchCalls = () => calls.filter((call) => call.url === '/api/tickets/search');
const listCalls = () => calls.filter((call) => call.url === '/api/tickets');
const rows = (wrapper: Page) => wrapper.findAll('[data-ticket-id]').map((row) => row.attributes('data-ticket-id'));
const board = (wrapper: Page) => wrapper.find(`[aria-label="${es.inbox.kanban.label}"]`);

async function search(wrapper: Page, text: string): Promise<void> {
  await wrapper.get('input[type="search"]').setValue(text);
  await wrapper.get('form[role="search"]').trigger('submit');
  await flushPromises();
}

/** Nothing outside the page holds the text: not the address, not a navigation, not the browser's storage, not the console. */
function expectTextOnlyInThePage(): void {
  const outside = JSON.stringify([route.query, replace.mock.calls, push.mock.calls, { ...window.localStorage }, { ...window.sessionStorage }, consoleSpies.map((spy) => spy.mock.calls)]);
  expect(outside).not.toContain('factura');
}

describe('the text search of the inbox', () => {
  it('lists through the search of the BFF with the text in the body, and the filters of the address', async () => {
    route.query = { priority: 'URGENT', sort: 'newest' };
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, `  ${TEXT} `);

    expect(searchCalls()).toHaveLength(1);
    expect(searchCalls()[0]).toMatchObject({ method: 'POST', body: { q: TEXT, productId: 'p', priority: ['URGENT'], pageSize: 30 } });
    expect(searchCalls()[0]?.body).not.toHaveProperty('sort');
    expect(rows(wrapper)).toEqual(['tk9']);
    expectTextOnlyInThePage();
    wrapper.unmount();
  });

  it('keeps an exact number in the address, as before, and asks no text search', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, 'uno 1');

    expect(route.query).toEqual({ q: 'UNO-1' });
    expect(searchCalls()).toHaveLength(0);
    wrapper.unmount();
  });

  it('pages with the cursor the last page answered', async () => {
    searchPages = {
      first: { items: [item('tk9', 'UNO-9')], nextCursor: 'c2', degraded: false, truncated: false },
      c2: { items: [item('tk8', 'UNO-8')], degraded: false, truncated: false },
    };
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, TEXT);
    reach(wrapper.get('[data-part="load-more"]').element);
    await flushPromises();

    expect(searchCalls().map((call) => call.body?.cursor)).toEqual([undefined, 'c2']);
    expect(searchCalls()[1]?.body).toMatchObject({ q: TEXT });
    expect(rows(wrapper)).toEqual(['tk9', 'tk8']);
    expect(wrapper.get('[data-part="list-end"]').text()).toBe(es.inbox.end);
    wrapper.unmount();
  });

  it('runs the search again with the filters when a filter changes', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, TEXT);
    route.query = { priority: 'HIGH' };
    await flushPromises();

    expect(searchCalls()).toHaveLength(2);
    expect(searchCalls()[1]?.body).toMatchObject({ q: TEXT, priority: ['HIGH'] });
    expectTextOnlyInThePage();
    wrapper.unmount();
  });

  it('says the basic engine answered when the search is degraded', async () => {
    searchPages.first = { ...searchPages.first!, degraded: true };
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, TEXT);

    const notice = wrapper.get('[data-part="search-degraded"]');
    expect(notice.attributes('role')).toBe('status');
    expect(notice.classes()).toContain('notice--fact');
    expect(notice.text()).toBe(es.inbox.search.degraded);
    expect(wrapper.find('[data-part="search-truncated"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says only the first matches are shown when the search is truncated, without a number of its own (the API owns the cap)', async () => {
    searchPages.first = { ...searchPages.first!, truncated: true };
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, TEXT);

    const notice = wrapper.get('[data-part="search-truncated"]');
    expect(notice.attributes('role')).toBe('status');
    expect(notice.classes()).toContain('notice--fact');
    expect(notice.text()).toBe(es.inbox.search.truncated);
    expect(notice.text()).not.toMatch(/\d/);
    expect(wrapper.find('[data-part="search-degraded"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the table instead of the board while it is on, says why, and brings the board back when it ends', async () => {
    route.query = { layout: 'kanban' };
    const wrapper = mountPage();
    await flushPromises();
    expect(board(wrapper).exists()).toBe(true);

    await search(wrapper, TEXT);
    expect(board(wrapper).exists()).toBe(false);
    expect(rows(wrapper)).toEqual(['tk9']);
    expect(wrapper.get('[data-part="search-table-only"]').text()).toBe(es.inbox.search.tableOnly);
    expect(wrapper.get('[data-part="search-table-only"]').classes()).toContain('notice--fact');
    expect(wrapper.get('[data-layout="kanban"]').attributes('disabled')).toBeDefined();
    expect(route.query).toEqual({ layout: 'kanban' });

    await wrapper.get('[data-part="search-clear"]').trigger('click');
    await flushPromises();
    expect(board(wrapper).exists()).toBe(true);
    expect(wrapper.find('[data-part="search-table-only"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('returns to the list when the search is cleared', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, TEXT);
    const listed = listCalls().length;
    await search(wrapper, '');

    expect(listCalls()).toHaveLength(listed + 1);
    expect(rows(wrapper)).toEqual(['tk1']);
    expect(wrapper.find('[data-part="search-clear"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the results while a ticket of them is open, and opens it by an address without the text', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, TEXT);
    expect(wrapper.get('[data-ticket-id="tk9"] a').attributes('href')).not.toContain('factura');

    route.params = { view: 'inbox', id: 'tk9' };
    route.path = '/inbox/tk9';
    await flushPromises();
    expect(searchCalls()).toHaveLength(1);
    expect(rows(wrapper)).toEqual(['tk9']);
    expectTextOnlyInThePage();
    wrapper.unmount();
  });

  it('ends when the agent switches product: the text is cleared, the list of the new product and the board come back', async () => {
    route.query = { layout: 'kanban' };
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, TEXT);
    expect(board(wrapper).exists()).toBe(false);

    productId.value = 'p2';
    await flushPromises();

    expect(searchCalls()).toHaveLength(1);
    expect(board(wrapper).exists()).toBe(true);
    expect(listCalls().at(-1)?.query).toMatchObject({ productId: 'p2' });
    expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('');
    expect(wrapper.find('[data-part="search-clear"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="search-table-only"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('ends when the agent switches view: the text is cleared and the list of the new view is read', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, TEXT);
    const listed = listCalls().length;

    route.params = { view: 'assigned' };
    route.path = '/assigned';
    view.value = 'assigned';
    await flushPromises();

    expect(searchCalls()).toHaveLength(1);
    expect(listCalls()).toHaveLength(listed + 1);
    expect(rows(wrapper)).toEqual(['tk1']);
    expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('');
    expect(wrapper.find('[data-part="search-clear"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['a refusal (400)', 400, 'INVALID_LIST_QUERY'],
    ['a failure (503)', 503, 'SEARCH_ENGINE_UNAVAILABLE'],
  ])('shows the error state of the list on %s, clears the notices, and never logs the text', async (_name, statusCode, code) => {
    searchPages.first = { ...searchPages.first!, degraded: true, truncated: true };
    const wrapper = mountPage();
    await flushPromises();
    await search(wrapper, TEXT);
    expect(wrapper.find('[data-part="search-truncated"]').exists()).toBe(true);

    // What `$fetch` rejects with: the method and the URL in the message, the forwarded problem in `data.data`; never the body that was sent.
    searchFailure = Object.assign(new Error(`[POST] "/api/tickets/search": ${statusCode}`), { statusCode, data: { data: { status: statusCode, code } } });
    route.query = { priority: 'HIGH' };
    await flushPromises();

    expect(searchCalls()).toHaveLength(2);
    const alert = wrapper.get('[role="alert"]');
    expect(alert.find('button').text()).toBe(es.common.retry);
    expect(wrapper.find('[data-part="search-degraded"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="search-truncated"]').exists()).toBe(false);
    expect(rows(wrapper)).toEqual([]);
    expectTextOnlyInThePage();
    wrapper.unmount();
  });
});
