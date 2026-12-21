// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, reactive, ref } from 'vue';
import type { PropType } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import type { Directory } from '../../../utils/directory';
import { LAYOUT_STORAGE_KEY } from '../../../utils/inbox-layout';
import { forgetAgentPreferences } from '../../../composables/useAgentPreferences';
import type { WorkflowVersions } from '../../../utils/workflow-versions';
import QueuePage from '../[[id]].vue';

/**
 * ADR-0064 §1: the inbox page as a table or as a kanban board. The address (`layout=kanban`) wins, then the agent's last choice in this browser, then the table; the discarded list
 * never has a board. The page is mounted outside Nuxt, so the auto-imported composables are globals the test arranges.
 */
const item = (id: string, number: string, statusId: string) => ({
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
    { id: 's-done', name: 'Resuelto', category: 'SOLVED', archived: false, syncRole: null },
  ],
  topics: [],
  teams: [],
  agents: [],
  companies: [],
};

/** Version 1 of the workflow: a new ticket can move to «En progreso». */
const WORKFLOW = { id: 'w1', number: 1, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [{ fromStatusId: 's-open', toStatusId: 's-new', conditions: {}, validators: [] }] };

let route: { params: Record<string, string>; query: Record<string, string>; path: string };
let currentView: ReturnType<typeof ref<string>>;
let replace: ReturnType<typeof vi.fn>;
let calls: Array<{ url: string; query: Record<string, unknown>; method?: string; body?: unknown }>;
let transitionAnswer: () => Promise<unknown>;
let poll: (() => void) | undefined;
/** How many tickets each status has, as the API counts them. */
let counted: Record<string, number>;

beforeEach(() => {
  counted = { 's-open': 1 };
  window.localStorage.clear();
  forgetAgentPreferences(); // a layout switched before the API answered is module state
  route = reactive({ params: { view: 'inbox' }, query: {}, path: '/inbox' });
  currentView = ref('inbox');
  replace = vi.fn((next: { query: Record<string, string> }) => {
    route.query = next.query;
    return Promise.resolve();
  });
  calls = [];
  poll = undefined;
  transitionAnswer = () => Promise.resolve(undefined);
  const api = vi.fn((url: string, options?: { query?: Record<string, unknown>; method?: string; body?: unknown }) => {
    const query = options?.query ?? {};
    calls.push({ url, query, method: options?.method, body: options?.body });
    if (options?.method === 'POST') return transitionAnswer();
    if (url.startsWith('/api/products/')) return Promise.resolve(WORKFLOW);
    if (url === '/api/tickets/status-counts') {
      const ids = typeof query.statusIds === 'string' ? query.statusIds.split(',') : [];
      return Promise.resolve({ counts: ids.map((statusId) => ({ statusId, count: counted[statusId] ?? 0, capped: false })) });
    }
    const items = query.statusId === 's-open' || query.statusId === undefined ? [item('tk1', 'UNO-1', 's-open')] : [];
    return Promise.resolve({ items, nextCursor: null });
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
    useTicketCache: () => ({ prefetch: vi.fn(), peek: () => undefined, get: vi.fn(() => new Promise(() => {})), invalidate: vi.fn() }),
    useWorkspace: () => ({
      products: { status: ref('success'), error: ref(undefined), refresh: vi.fn() },
      productList: ref([{ id: 'p', name: 'Producto Uno', prefix: 'UNO', active: true }]),
      productId: ref('p'),
      view: currentView,
      // ADR-0121 §5: the board and its row actions are for whoever works the product, an AGENT of it here.
      agent: ref({ kind: 'AGENT', id: 'a1', memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: [] }),
    }),
    // ADR-0118 §10: the custom field catalog of the product (none here), read through `useCustomFieldCatalog`.
    useAsyncData: () => ({ data: ref(null), status: ref('success'), error: ref(undefined), refresh: vi.fn() }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true), error: ref(undefined), refresh: vi.fn() }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = () => mount(QueuePage, { attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' } } } });
const listCalls = () => calls.filter((call) => call.url === '/api/tickets');
const countCalls = () => calls.filter((call) => call.url === '/api/tickets/status-counts');
const layoutButton = (wrapper: ReturnType<typeof mountPage>, layout: string) => wrapper.find(`[data-layout="${layout}"]`);
const board = (wrapper: ReturnType<typeof mountPage>) => wrapper.find(`[aria-label="${es.inbox.kanban.label}"]`);

describe('the layout of the inbox page', () => {
  it('is the table by default: one list request without a status, the counts of the tabs and the SLA filters, and the toggle on the table', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('table').exists()).toBe(true);
    expect(board(wrapper).exists()).toBe(false);
    expect(listCalls()).toHaveLength(1);
    expect(listCalls()[0]?.query.statusId).toBeUndefined();
    expect(countCalls()).toHaveLength(3);
    expect(layoutButton(wrapper, 'table').attributes('aria-pressed')).toBe('true');
    wrapper.unmount();
  });

  it('is the board with layout=kanban: a page per open column with its status, one count of its columns and one of each SLA filter, and no table', async () => {
    route.query = { layout: 'kanban', sort: 'newest' };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('table').exists()).toBe(false);
    expect(board(wrapper).exists()).toBe(true);
    expect(listCalls().map((call) => call.query.statusId).sort()).toEqual(['s-new', 's-open']);
    expect(listCalls().every((call) => call.query.productId === 'p' && call.query.sort === 'newest' && call.query.limit === 30)).toBe(true);
    const ofColumns = countCalls().filter((call) => call.query.breached === undefined && call.query.slaAtRiskOnly === undefined);
    expect(ofColumns).toHaveLength(1);
    expect(ofColumns[0]?.query).toMatchObject({ productId: 'p', statusIds: 's-new,s-open' });
    expect(countCalls()).toHaveLength(3);
    expect(wrapper.get('[data-status-id="s-open"]').text()).toContain('Asunto UNO-1');
    expect(layoutButton(wrapper, 'kanban').attributes('aria-pressed')).toBe('true');
    wrapper.unmount();
  });

  it('lays out the table in the agent’s density (ADR-0102 §5)', async () => {
    window.localStorage.setItem('tasuke.inbox.density', 'compact');
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('.inbox-table').attributes('data-density')).toBe('compact');
    wrapper.unmount();
  });

  it('follows the last choice of this browser when the address says nothing', async () => {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, 'kanban');
    const wrapper = mountPage();
    await flushPromises();
    expect(board(wrapper).exists()).toBe(true);
    wrapper.unmount();
  });

  it('switches to the board in the address, next to the filters, and keeps the choice', async () => {
    route.query = { priority: 'URGENT' };
    const wrapper = mountPage();
    await flushPromises();
    await layoutButton(wrapper, 'kanban').trigger('click');
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox', query: { priority: 'URGENT', layout: 'kanban' } });
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('kanban');
    await flushPromises();
    expect(board(wrapper).exists()).toBe(true);
    await layoutButton(wrapper, 'table').trigger('click');
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox', query: { priority: 'URGENT' } });
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('table');
    wrapper.unmount();
  });

  it('keeps layout=kanban in the address when a filter or the sort changes', async () => {
    route.query = { layout: 'kanban' };
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('#filter-sort').setValue('oldest');
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox', query: { sort: 'oldest', layout: 'kanban' } });
    wrapper.unmount();
  });

  it('refreshes the pages and the counts of the board on the polling tick', async () => {
    route.query = { layout: 'kanban' };
    const wrapper = mountPage();
    await flushPromises();
    const before = { lists: listCalls().length, counts: countCalls().length };
    poll?.();
    await flushPromises();
    expect(listCalls().length).toBe(before.lists + 1); // the empty column is a strip: only its count is read (ADR-0159 §4)
    expect(countCalls().length).toBe(before.counts + 3);
    wrapper.unmount();
  });

  // ADR-0064 §4: dropping a card is the detail's transition, through the same BFF route; then the two columns and the counts are read again.
  it('moves a dropped card through POST /api/tickets/:id/transitions, then reads its two columns and the counts again', async () => {
    route.query = { layout: 'kanban' };
    const wrapper = mountPage();
    await flushPromises();
    expect(calls.some((call) => call.url === '/api/products/p/workflow-versions/1')).toBe(true);
    const before = { lists: listCalls().length, counts: countCalls().length };
    // One data transfer for the whole drag, as the browser keeps it: the board writes its payload on dragstart and reads it on drop.
    const data = new Map<string, string>();
    const dataTransfer = {
      dropEffect: 'none',
      effectAllowed: 'uninitialized',
      setData: (format: string, value: string) => void data.set(format, value),
      getData: (format: string) => data.get(format) ?? '',
      get types() {
        return [...data.keys()];
      },
    };
    const dispatch = (selector: string, type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      wrapper.get(selector).element.dispatchEvent(event);
    };
    dispatch('[data-ticket-id="tk1"]', 'dragstart');
    await flushPromises();
    counted = { 's-new': 1 }; // what the API counts once the ticket moved
    dispatch('section[data-status-id="s-new"]', 'drop');
    await flushPromises();
    expect(calls.filter((call) => call.method === 'POST')).toEqual([{ url: '/api/tickets/tk1/transitions', query: {}, method: 'POST', body: { statusId: 's-new' } }]);
    expect(listCalls().slice(before.lists).map((call) => call.query.statusId).sort()).toEqual(['s-new', 's-open']);
    expect(countCalls().length).toBe(before.counts + 3);
    expect(wrapper.get('[data-part="move-announcer"]').text()).toBe('UNO-1 se movió a Nuevo.');
    wrapper.unmount();
  });

  // One loader of workflow versions per page: the detail reads the version of its ticket through the board's, so a version the board read is not read again.
  it('gives the open detail the workflow versions the board already read, so the same version is read once', async () => {
    route.query = { layout: 'kanban' };
    route.params = { view: 'inbox', id: 'tk1' };
    const workspace = (globalThis as unknown as { useWorkspace: () => Record<string, unknown> }).useWorkspace;
    Object.assign(globalThis, { useWorkspace: () => ({ ...workspace(), agent: ref({ kind: 'AGENT', id: 'a1', memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: [] }) }) });
    const received: Array<WorkflowVersions | undefined> = [];
    // The detail itself is covered by its own spec; here it only reads the version of tk1 through what the page gives it, as its store does.
    const TicketDetail = defineComponent({
      name: 'TicketDetail',
      props: { workflows: { type: Object as PropType<WorkflowVersions>, default: undefined } },
      setup(props) {
        received.push(props.workflows);
        void props.workflows?.load('p', 1);
        return () => null;
      },
    });
    const wrapper = mount(QueuePage, { attachTo: document.body, global: { stubs: { TicketDetail, NuxtLink: true } } });
    await flushPromises();
    expect(received).toHaveLength(1);
    expect(received[0]?.peek('p', 1)).toEqual(WORKFLOW);
    expect(calls.filter((call) => call.url === '/api/products/p/workflow-versions/1')).toHaveLength(1);
    wrapper.unmount();
  });

  // ADR-0146: the pane is resized where it stands beside the list, never where the ticket takes its place or the whole workspace.
  it('lets the pane of the open ticket be resized beside the list only', async () => {
    const pane = { props: ['expanded'], template: '<div />' };
    const open = async (wide: boolean, query: Record<string, string> = {}): Promise<{ handle: boolean; controls: string | undefined; pane: string | undefined }> => {
      route.params = { view: 'inbox', id: 'tk1' };
      route.query = query;
      Object.assign(globalThis, { useMediaQuery: (media: string) => ref(wide && media.includes('min-width')) });
      const wrapper = mount(QueuePage, { attachTo: document.body, global: { stubs: { TicketDetail: pane, NuxtLink: true } } });
      await flushPromises();
      const handle = wrapper.find('[data-part="resize"]');
      const found = { handle: handle.exists(), controls: handle.exists() ? handle.attributes('aria-controls') : undefined, pane: wrapper.get('.workspace__detail').attributes('id') };
      wrapper.unmount();
      return found;
    };
    expect(await open(true)).toEqual({ handle: true, controls: 'ticket-pane', pane: 'ticket-pane' });
    expect((await open(true, { full: '1' })).handle).toBe(false);
    expect((await open(false)).handle).toBe(false);
  });

  it('never offers the board on the discarded list, and ignores layout=kanban there', async () => {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, 'kanban');
    currentView.value = 'discarded';
    route.params = { view: 'discarded' };
    route.path = '/discarded';
    route.query = { layout: 'kanban' };
    const wrapper = mountPage();
    await flushPromises();
    expect(layoutButton(wrapper, 'kanban').exists()).toBe(false);
    expect(board(wrapper).exists()).toBe(false);
    expect(listCalls()).toHaveLength(1);
    expect(listCalls()[0]?.query).toMatchObject({ discarded: 'true' });
    expect(listCalls()[0]?.query.statusId).toBeUndefined();
    expect(countCalls()).toHaveLength(0);
    wrapper.unmount();
  });
});

/**
 * ADR-0064 §7: the keyboard on the board, with the same rules as the table (no modifiers, never in a field). j/k move inside the column of the open card, h/l go to the first card
 * of the nearest expanded column with cards; the address keeps `layout=kanban`. The table keeps its own keys and ignores h/l.
 */
describe('the keyboard on the board', () => {
  let push: ReturnType<typeof vi.fn>;
  let prefetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const COLUMNS: Record<string, ReturnType<typeof item>[]> = {
      's-new': [item('n1', 'UNO-1', 's-new'), item('n2', 'UNO-2', 's-new')],
      's-open': [item('o1', 'UNO-3', 's-open')],
    };
    push = vi.fn(() => Promise.resolve());
    prefetch = vi.fn();
    replace = vi.fn((next: { path: string; query: Record<string, string> }) => {
      route.path = next.path;
      route.params = { view: 'inbox', ...(next.path.split('/')[2] === undefined ? {} : { id: next.path.split('/')[2]! }) };
      route.query = next.query;
      return Promise.resolve();
    });
    Object.assign(globalThis, {
      useRouter: () => ({ replace, push }),
      useTicketCache: () => ({ prefetch, peek: () => undefined, get: vi.fn(() => new Promise(() => {})), invalidate: vi.fn() }),
      useApi: () => (url: string, options?: { query?: Record<string, unknown> }) => {
        if (url === '/api/tickets/status-counts') return Promise.resolve({ counts: [] });
        if (url.startsWith('/api/products/')) return Promise.resolve(WORKFLOW);
        const statusId = options?.query?.statusId;
        return Promise.resolve({ items: (typeof statusId === 'string' ? COLUMNS[statusId] : undefined) ?? [item('n1', 'UNO-1', 's-new')], nextCursor: null });
      },
    });
  });

  const press = async (key: string, init: KeyboardEventInit = {}) => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
    await flushPromises();
  };
  const focusedCard = () => document.activeElement?.closest('[data-ticket-id]')?.getAttribute('data-ticket-id');

  it('moves the open card down its column with j, then to the next expanded column with l, keeping layout=kanban', async () => {
    route.params = { view: 'inbox', id: 'n1' };
    route.path = '/inbox/n1';
    route.query = { layout: 'kanban' };
    const wrapper = mountPage();
    await flushPromises();
    expect(prefetch).toHaveBeenCalledWith('n2');
    await press('j');
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox/n2', query: { layout: 'kanban' } });
    expect(focusedCard()).toBe('n2');
    await press('j'); // the last card of the column: no wrap, no other column
    expect(replace).toHaveBeenCalledTimes(1);
    await press('l');
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox/o1', query: { layout: 'kanban' } });
    expect(focusedCard()).toBe('o1');
    await press('h');
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox/n1', query: { layout: 'kanban' } });
    await press('l', { ctrlKey: true });
    expect(replace).toHaveBeenCalledTimes(3);
    await press('Escape');
    expect(push).toHaveBeenCalledWith({ path: '/inbox', query: { layout: 'kanban' } });
    wrapper.unmount();
  });

  it('moves the focus between cards without opening one when no detail is open', async () => {
    route.query = { layout: 'kanban' };
    const wrapper = mountPage();
    await flushPromises();
    await press('j');
    expect(focusedCard()).toBe('n1');
    await press('l');
    expect(focusedCard()).toBe('o1');
    expect(replace).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('leaves the keys pressed inside an open ticket menu to the menu: j moves no card and Escape closes no ticket', async () => {
    route.params = { view: 'inbox', id: 'n1' };
    route.path = '/inbox/n1';
    route.query = { layout: 'kanban' };
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-ticket-id="n1"] [data-part="ticket-menu"]').trigger('click');
    await flushPromises();
    const item = document.querySelector<HTMLElement>('[role="menu"] [role="menuitem"]');
    expect(item).not.toBeNull();
    for (const key of ['j', 'Escape']) item!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await flushPromises();
    expect(replace).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('leaves h and l to the page on the table', async () => {
    route.params = { view: 'inbox', id: 'n1' };
    route.path = '/inbox/n1';
    const wrapper = mountPage();
    await flushPromises();
    await press('l');
    await press('h');
    expect(replace).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});

/**
 * ADR-0068: «Ampliar» on a wide screen. The open ticket takes the whole workspace (the list is hidden, still loaded for previous/next); the address carries `full=1` and wins over the
 * agent's last choice in this browser; below 80rem nothing changes. The detail itself is covered by its own spec: here a stand-in reports what the page gives it and asks what the
 * agent asks.
 */
describe('the wide view of the open ticket', () => {
  let push: ReturnType<typeof vi.fn>;
  let wideScreen: boolean;
  let given: { canExpand?: boolean; expanded?: boolean };
  let detail: { emit: (event: string, ...args: unknown[]) => void } | undefined;
  const KEY = 'tasuke.ticket.full-view.a1';

  const TicketDetail = defineComponent({
    name: 'TicketDetail',
    props: { canExpand: { type: Boolean, default: false }, expanded: { type: Boolean, default: false } },
    emits: ['expand', 'navigate', 'back', 'changed'],
    setup(props, { emit }) {
      detail = { emit: emit as (event: string, ...args: unknown[]) => void };
      return () => {
        given = { canExpand: props.canExpand, expanded: props.expanded };
        return null;
      };
    },
  });

  beforeEach(() => {
    wideScreen = true;
    given = {};
    detail = undefined;
    push = vi.fn(() => Promise.resolve());
    route.params = { view: 'inbox', id: 'tk1' };
    route.path = '/inbox/tk1';
    replace = vi.fn((next: { path: string; query: Record<string, string> }) => {
      route.path = next.path;
      route.params = { view: 'inbox', ...(next.path.split('/')[2] === undefined ? {} : { id: next.path.split('/')[2]! }) };
      route.query = next.query;
      return Promise.resolve();
    });
    const workspace = (globalThis as unknown as { useWorkspace: () => Record<string, unknown> }).useWorkspace;
    Object.assign(globalThis, {
      useMediaQuery: (query: string) => ref(query.includes('min-width') ? wideScreen : false),
      useRouter: () => ({ replace, push }),
      useWorkspace: () => ({ ...workspace(), agent: ref({ kind: 'AGENT', id: 'a1', memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: [] }) }),
      useApi: () => (url: string) => {
        if (url.startsWith('/api/products/')) return Promise.resolve(WORKFLOW);
        return Promise.resolve({ items: [item('tk1', 'UNO-1', 's-open'), item('tk2', 'UNO-2', 's-open')], nextCursor: null });
      },
    });
  });

  const mountWide = () => mount(QueuePage, { attachTo: document.body, global: { stubs: { TicketDetail, NuxtLink: true } } });
  const workspaceOf = (wrapper: ReturnType<typeof mountWide>) => wrapper.get('.workspace');

  it('offers «Ampliar» in the side panel on a wide screen, with the list beside it', async () => {
    const wrapper = mountWide();
    await flushPromises();
    expect(given).toEqual({ canExpand: true, expanded: false });
    expect(workspaceOf(wrapper).classes()).not.toContain('workspace--full');
    wrapper.unmount();
  });

  it('widens the ticket: full=1 in the address next to the filters, the choice kept for the agent, and the list hidden', async () => {
    route.query = { priority: 'URGENT' };
    const wrapper = mountWide();
    await flushPromises();
    detail?.emit('expand', true);
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox/tk1', query: { priority: 'URGENT', full: '1' } });
    expect(window.localStorage.getItem(KEY)).toBe('1');
    expect(given).toEqual({ canExpand: true, expanded: true });
    expect(workspaceOf(wrapper).classes()).toContain('workspace--full');
    wrapper.unmount();
  });

  it('returns to the side panel with «Reducir»: full leaves the address and the choice is kept', async () => {
    route.query = { priority: 'URGENT', full: '1' };
    window.localStorage.setItem(KEY, '1');
    const wrapper = mountWide();
    await flushPromises();
    detail?.emit('expand', false);
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox/tk1', query: { priority: 'URGENT' } });
    expect(window.localStorage.getItem(KEY)).toBe('0');
    expect(given.expanded).toBe(false);
    expect(workspaceOf(wrapper).classes()).not.toContain('workspace--full');
    wrapper.unmount();
  });

  it('opens widened from the address even when the agent last chose the side panel', async () => {
    route.query = { full: '1' };
    window.localStorage.setItem(KEY, '0');
    const wrapper = mountWide();
    await flushPromises();
    expect(given.expanded).toBe(true);
    wrapper.unmount();
  });

  it('opens widened from the agent\'s last choice when the address says nothing', async () => {
    window.localStorage.setItem(KEY, '1');
    const wrapper = mountWide();
    await flushPromises();
    expect(given.expanded).toBe(true);
    expect(workspaceOf(wrapper).classes()).toContain('workspace--full');
    wrapper.unmount();
  });

  it('keeps full=1 when the next ticket opens, and when the ticket closes back to the list', async () => {
    route.query = { full: '1' };
    const wrapper = mountWide();
    await flushPromises();
    detail?.emit('navigate', 'next');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox/tk2', query: { full: '1' } });
    expect(given.expanded).toBe(true);
    detail?.emit('back');
    expect(push).toHaveBeenCalledWith({ path: '/inbox', query: { full: '1' } });
    wrapper.unmount();
  });

  it('keeps full=1 in the address when a filter changes with no ticket open', async () => {
    route.params = { view: 'inbox' };
    route.path = '/inbox';
    route.query = { full: '1' };
    const wrapper = mountWide();
    await flushPromises();
    await wrapper.get('#filter-sort').setValue('oldest');
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox', query: { sort: 'oldest', full: '1' } });
    expect(workspaceOf(wrapper).classes()).not.toContain('workspace--full');
    wrapper.unmount();
  });

  it('changes nothing below 80rem: no «Ampliar», and full=1 has no effect', async () => {
    wideScreen = false;
    route.query = { full: '1' };
    const wrapper = mountWide();
    await flushPromises();
    expect(given).toEqual({ canExpand: false, expanded: false });
    expect(workspaceOf(wrapper).classes()).not.toContain('workspace--full');
    wrapper.unmount();
  });
});
