// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import type { Ref } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import type { Directory } from '../../../utils/directory';
import QueuePage from '../[[id]].vue';

/**
 * ADR-0159 §2: the tabs on the head of the list, their counts, and the selection bar that takes their place. The page is mounted outside Nuxt, so the auto-imported composables are
 * globals.
 */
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
    { id: 's-solved', name: 'Resuelto', category: 'SOLVED', archived: false, syncRole: null },
  ],
  topics: [],
  teams: [],
  agents: [],
  companies: [],
};

let route: { params: Record<string, string>; query: Record<string, string | string[]>; path: string };
let replace: ReturnType<typeof vi.fn>;
let calls: Array<{ url: string; query: Record<string, unknown>; method?: string; body?: Record<string, unknown> }>;
let view: Ref<string | undefined>;
let ready: Ref<boolean>;
let poll: (() => void) | undefined;
/** The tickets of the list, by the statuses asked for. */
let listed: (statuses: unknown) => ReturnType<typeof item>[];
/** Every count, when it is not the usual ones. */
let counted: number | undefined;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  route = reactive({ params: { view: 'inbox' }, query: {}, path: '/inbox' });
  replace = vi.fn((next: { query: Record<string, string> }) => {
    route.query = next.query;
    return Promise.resolve();
  });
  calls = [];
  view = ref('inbox');
  ready = ref(true);
  poll = undefined;
  listed = () => [item('tk1', 'UNO-1'), item('tk2', 'UNO-2')];
  counted = undefined;
  const api = vi.fn((url: string, options?: { query?: Record<string, unknown>; method?: string; body?: Record<string, unknown> }) => {
    const query = options?.query ?? {};
    calls.push({ url, query, method: options?.method, body: options?.body });
    if (url === '/api/tickets/search') return Promise.resolve({ items: [item('tk9', 'UNO-9')], degraded: false, truncated: false });
    if (url === '/api/tickets/status-counts') {
      const ids = typeof query.statusIds === 'string' ? query.statusIds.split(',') : [];
      return Promise.resolve({ counts: ids.map((statusId) => ({ statusId, count: counted ?? (query.breached === 'true' ? 1 : query.slaAtRiskOnly === 'true' ? 0 : statusId === 's-open' ? 3 : 2), capped: false })) });
    }
    return Promise.resolve({ items: listed(query.statusCategory), nextCursor: null });
  });
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useHead: () => undefined,
    useRoute: () => route,
    useRouter: () => ({ replace, push: vi.fn() }),
    useApi: () => api,
    useNow: () => ref(Date.parse('2026-10-08T12:00:00.000Z')),
    useMediaQuery: () => ref(false),
    usePolling: (callback: () => void) => {
      poll = callback;
    },
    useTicketCache: () => ({ prefetch: vi.fn() }),
    useWorkspace: () => ({
      products: { status: ref('success'), error: ref(undefined), refresh: vi.fn() },
      productList: ref([{ id: 'p', name: 'Producto Uno', prefix: 'UNO', active: true }]),
      productId: ref('p'),
      view,
      agent: ref({ kind: 'AGENT', id: 'a1', memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: [] }),
    }),
    // ADR-0118 §10: the custom field catalog of the product (none here), read through `useCustomFieldCatalog`.
    useAsyncData: () => ({ data: ref(null), status: ref('success'), error: ref(undefined), refresh: vi.fn() }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready, error: ref(undefined), refresh: vi.fn() }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = () => mount(QueuePage, { attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' } } } });
type Page = ReturnType<typeof mountPage>;
const listCalls = () => calls.filter((call) => call.url === '/api/tickets');
const rows = (wrapper: Page) => wrapper.findAll('[data-ticket-id]').map((row) => row.attributes('data-ticket-id'));
const countCalls = () => calls.filter((call) => call.url === '/api/tickets/status-counts');
const tab = (wrapper: Page, name: string) => wrapper.get(`[data-tab="${name}"]`);
const tabCount = (wrapper: Page, name: string) => wrapper.find(`[data-tab="${name}"] [data-part="tab-count"]`);
const box = (wrapper: Page, id: string) => wrapper.get(`[data-ticket-id="${id}"] input[type="checkbox"]`);

describe('the tabs of the inbox', () => {
  it('open on «Activos»: the list of the open categories, with the counts of the tabs, the breached and the at-risk tickets', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(tab(wrapper, 'ACTIVE').attributes('aria-pressed')).toBe('true');
    expect(listCalls()).toHaveLength(1);
    expect(listCalls()[0]?.query.statusCategory).toEqual(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD']);
    expect(tabCount(wrapper, 'ACTIVE').text()).toBe('5');
    expect(tabCount(wrapper, 'NEW').text()).toBe('2');
    expect(tabCount(wrapper, 'SOLVED').exists()).toBe(false);
    expect(countCalls().map((call) => [call.query.breached, call.query.slaAtRiskOnly, call.query.statusIds, call.query.statusCategory])).toEqual([
      [undefined, undefined, 's-new,s-open', undefined],
      ['true', undefined, 's-new,s-open', undefined],
      [undefined, 'true', 's-new,s-open', undefined],
    ]);
    wrapper.unmount();
  });

  it('list the category pressed and keep the other filters', async () => {
    route.query = { priority: 'URGENT' };
    const wrapper = mountPage();
    await flushPromises();
    await tab(wrapper, 'SOLVED').trigger('click');
    await flushPromises();
    expect(route.query).toEqual({ priority: 'URGENT', status: 'SOLVED' });
    expect(listCalls().at(-1)?.query).toMatchObject({ statusCategory: ['SOLVED'], priority: ['URGENT'] });
    expect(tab(wrapper, 'SOLVED').attributes('aria-pressed')).toBe('true');
    expect(tabCount(wrapper, 'NEW').text()).toBe('2');
    wrapper.unmount();
  });

  it('stay, with the focus on the one pressed, over the words of a tab with no tickets', async () => {
    listed = (statuses) => (JSON.stringify(statuses) === '["NEW"]' ? [] : [item('tk1', 'UNO-1')]);
    const wrapper = mountPage();
    await flushPromises();
    (tab(wrapper, 'NEW').element as HTMLElement).focus();
    await tab(wrapper, 'NEW').trigger('click');
    await flushPromises();
    expect(rows(wrapper)).toEqual([]);
    expect(wrapper.get('.queue-sheet').text()).toContain('No hay tickets en «Nuevo»');
    expect(document.activeElement?.getAttribute('data-tab')).toBe('NEW');
    wrapper.unmount();
  });

  it('stay over «Bandeja al día» when no active ticket is left', async () => {
    listed = () => [];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('.queue-sheet').text()).toContain(es.inbox.empty.inbox.title);
    expect(tab(wrapper, 'ACTIVE').attributes('aria-pressed')).toBe('true');
    wrapper.unmount();
  });

  // «Resuelto» and «Cerrado» have no count, so «Ningún ticket coincide» would deny what may be a press away.
  it.each([
    ['a filter over «Activos»', { priority: 'URGENT', status: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'] }],
    ['a filter on the board, whose solved columns are folded', { priority: 'URGENT', layout: 'kanban' }],
  ])('says that no ACTIVE ticket matches, and where else to look, with %s', async (_, query) => {
    listed = () => [];
    counted = 0;
    route.query = query;
    const wrapper = mountPage();
    await flushPromises();
    const words = wrapper.get('.state--empty').text();
    expect(words).toContain('Ningún ticket activo coincide');
    expect(words).toContain('Prueba con otros filtros, o mira entre los resueltos y los cerrados.');
    expect(words).toContain('Limpiar');
  });

  it.each([
    ['the filters look in every status', { priority: 'URGENT', status: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] }],
    ['the board has only the column of the status chosen', { status: 'OPEN', layout: 'kanban' }],
  ])('says that no ticket matches when %s', async (_, query) => {
    listed = () => [];
    counted = 0;
    route.query = query;
    const wrapper = mountPage();
    await flushPromises();
    const words = wrapper.get('.state--empty').text();
    expect(words).toContain('Ningún ticket coincide');
    expect(words).toContain('Limpiar');
  });

  it('are counted again with the list, and once the statuses of the product are read', async () => {
    ready.value = false;
    const wrapper = mountPage();
    await flushPromises();
    expect(countCalls()).toHaveLength(0);
    ready.value = true;
    await flushPromises();
    expect(countCalls()).toHaveLength(3);
    poll?.();
    await flushPromises();
    expect(countCalls()).toHaveLength(6);
    wrapper.unmount();
  });

  it('are not there on the discarded list, which counts nothing', async () => {
    route.params.view = 'discarded';
    route.path = '/discarded';
    view.value = 'discarded';
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-tab]').exists()).toBe(false);
    expect(countCalls()).toHaveLength(0);
    wrapper.unmount();
  });

  it('filter a text search too, without counts: a search gives no totals', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('input[type="search"]').setValue('factura');
    await wrapper.get('form[role="search"]').trigger('submit');
    await flushPromises();
    expect(rows(wrapper)).toEqual(['tk9']);
    expect(tabCount(wrapper, 'ACTIVE').exists()).toBe(false);
    await tab(wrapper, 'SOLVED').trigger('click');
    await flushPromises();
    expect(calls.filter((call) => call.url === '/api/tickets/search').at(-1)?.body).toMatchObject({ statusCategory: ['SOLVED'] });
    wrapper.unmount();
  });

  it('give their place to the selection bar while a ticket is marked', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 'tk1').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-tab]').exists()).toBe(false);
    expect(wrapper.get('.queue-sheet [data-part="selection-count"]').text()).toBe('1 seleccionado');
    await wrapper.get('[data-part="selection-clear"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="selection-bar"]').exists()).toBe(false);
    expect(tab(wrapper, 'ACTIVE').attributes('aria-pressed')).toBe('true');
    wrapper.unmount();
  });
});

// ADR-0159 §1: the two SLA buttons say how many tickets they would list, and the status is on the line only when no tab says it.
describe('the filter line of the inbox', () => {
  const sla = (wrapper: Page, key: string) => wrapper.get(`[data-sla="${key}"]`);

  it('counts what is breached and at risk among the tickets of the tabs, and lists them when it is pressed', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(sla(wrapper, 'breached').get('[data-part="sla-count"]').text()).toBe('2');
    expect(sla(wrapper, 'atRisk').get('[data-part="sla-count"]').text()).toBe('0');
    await sla(wrapper, 'breached').trigger('click');
    await flushPromises();
    expect(route.query.breached).toBeDefined();
    expect(listCalls().at(-1)?.query.breached).toBe('true');
    expect(sla(wrapper, 'breached').attributes('aria-pressed')).toBe('true');
    wrapper.unmount();
  });

  it('says the status only when the address asks for one no tab has, and its × goes back to «Activos»', async () => {
    route.query = { status: ['NEW', 'SOLVED'] };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-filter="status"] [data-part="filter-said"]').text()).toBe('Estado: Nuevo, Resuelto');
    await wrapper.get('[data-filter="status"] [data-part="filter-clear"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-filter="status"]').exists()).toBe(false);
    expect(tab(wrapper, 'ACTIVE').attributes('aria-pressed')).toBe('true');
    wrapper.unmount();
  });
});
