// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { createLookup } from '../../utils/directory';
import type { Directory } from '../../utils/directory';
import QueuePage from '../[view]/[[id]].vue';

/**
 * The selection of the inbox page (ADR-0084 §2, §7): the boxes of the rows, `x` on the ticket with the focus, the bar with the count, «Seleccionar todo» and «Quitar selección»,
 * and a selection that a refresh of the list keeps, less the tickets that left it. The page is mounted outside Nuxt: the auto-imported composables are globals the test arranges.
 */
const item = (id: string, number: string, overrides: Record<string, unknown> = {}) => ({
  id,
  number,
  productId: 'p',
  ownerTeamId: 'team1',
  priority: 'NORMAL',
  statusId: 's-new',
  statusCategory: 'NEW',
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
  ...overrides,
});
const directory: Directory = { defaultNewStatusId: 's-new', statuses: [{ id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [], companies: [] };

let route: { params: Record<string, string>; query: Record<string, string>; path: string };
let lists: Array<{ items: unknown[]; nextCursor: null }>;
let currentView: ReturnType<typeof ref<string>>;
let api: ReturnType<typeof vi.fn>;

beforeEach(() => {
  route = reactive({ params: { view: 'inbox' }, query: {}, path: '/inbox' });
  currentView = ref('inbox');
  lists = [];
  api = vi.fn((url: string) => {
    if (url.includes('/workflow-versions/')) return Promise.resolve({ id: 'w1', number: 1, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [] });
    const next = lists.length > 1 ? lists.shift() : lists[0];
    return Promise.resolve(next ?? { items: [], nextCursor: null });
  });
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useRoute: () => route,
    useRouter: () => ({ replace: vi.fn(() => Promise.resolve()), push: vi.fn() }),
    useApi: () => api,
    useNow: () => ref(Date.parse('2026-10-08T12:00:00.000Z')),
    useMediaQuery: () => ref(false),
    usePolling: () => undefined,
    useTicketCache: () => ({ prefetch: vi.fn() }),
    useWorkspace: () => ({
      products: { status: ref('success'), error: ref(undefined), refresh: vi.fn() },
      productList: ref([{ id: 'p', name: 'Producto Uno', prefix: 'UNO', active: true }]),
      productId: ref('p'),
      view: currentView,
      agent: ref(undefined),
    }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true), error: ref(undefined), refresh: vi.fn() }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = () => mount(QueuePage, { attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } } });
const press = async (key: string, target: EventTarget = document.body) => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await flushPromises();
};
const box = (wrapper: ReturnType<typeof mountPage>, id: string) => wrapper.get<HTMLInputElement>(`[data-ticket-id="${id}"] [data-part="select"]`);
const count = (wrapper: ReturnType<typeof mountPage>) => wrapper.find('[data-part="selection-count"]');

describe('the selection of the inbox page', () => {
  it('shows no bar until a ticket is marked, then the bar with how many', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="selection-bar"]').exists()).toBe(false);
    await box(wrapper, 't1').trigger('click');
    expect(count(wrapper).text()).toBe('1 seleccionado');
    wrapper.unmount();
  });

  it('marks and unmarks the ticket with the focus with x, after j moved to it', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    await press('j');
    await press('j');
    await press('x');
    expect(box(wrapper, 't2').element.checked).toBe(true);
    expect(box(wrapper, 't1').element.checked).toBe(false);
    await press('x');
    expect(box(wrapper, 't2').element.checked).toBe(false);
    wrapper.unmount();
  });

  it('leaves x typed into a field or inside a menu alone', async () => {
    lists = [{ items: [item('t1', 'UNO-1')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    await press('j');
    const field = document.createElement('input');
    document.body.append(field);
    await press('x', field);
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    document.body.append(menu);
    await press('x', menu);
    expect(box(wrapper, 't1').element.checked).toBe(false);
    wrapper.unmount();
  });

  it('selects every loaded ticket and clears the selection from the bar', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2'), item('t3', 'UNO-3')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't2').trigger('click');
    await wrapper.get('[data-part="selection-all"]').trigger('click');
    expect(count(wrapper).text()).toBe('3 seleccionados');
    await wrapper.get('[data-part="selection-clear"]').trigger('click');
    expect(wrapper.find('[data-part="selection-bar"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the selection when the list is read again, less the tickets that left it', async () => {
    lists = [
      { items: [item('t1', 'UNO-1'), item('t2', 'UNO-2'), item('t3', 'UNO-3')], nextCursor: null },
      { items: [item('t3', 'UNO-3'), item('t1', 'UNO-1')], nextCursor: null },
    ];
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't1').trigger('click');
    await box(wrapper, 't2').trigger('click');
    await wrapper.get('[data-part="refresh"]').trigger('click');
    await flushPromises();
    expect(count(wrapper).text()).toBe('1 seleccionado');
    expect(box(wrapper, 't1').element.checked).toBe(true);
    wrapper.unmount();
  });

  it('does not open the ticket when its box is pressed', async () => {
    lists = [{ items: [item('t1', 'UNO-1')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    const box1 = box(wrapper, 't1');
    expect(box1.element.closest('a')).toBeNull();
    wrapper.unmount();
  });
});
