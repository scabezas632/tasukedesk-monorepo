// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { DOMWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import type { AgentMe } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import { createLookup } from '../../utils/directory';
import type { Directory } from '../../utils/directory';
import { helpDesk, supervisor } from '../../components/escalations/__tests__/fixtures';
import QueuePage from '../escalations/index.vue';
import MyEscalationsPage from '../my-escalations.vue';

/**
 * ADR-0129: «Derivaciones» and «Mis derivaciones» as a table or a kanban board by state, with «Todos» as the default of every filter. The board is mounted through the pages, outside Nuxt, with the BFF of the
 * escalations answering by route: each column reads its own page, the counts come apart, and a card moves with the routes of the detail.
 */
const directory: Directory = {
  defaultNewStatusId: '',
  statuses: [],
  topics: [],
  teams: [
    { id: 'desk', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: ['ada'], productId: 'p' },
    { id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: ['sara'], productId: 'p' },
    { id: 'billing', name: 'Facturación', level: 3, helpDesk: false, memberIds: [], productId: 'p' },
  ],
  agents: [
    { id: 'ada', displayName: 'Ada Mesa', active: true },
    { id: 'sara', displayName: 'Sara Supervisora', active: true },
  ],
  companies: [],
};
const NOW = Date.parse('2026-10-15T12:00:00.000Z');
const escalation = (id: string, state: string, overrides: Record<string, unknown> = {}) => ({
  id,
  ticketIds: [`tk-${id}`],
  state,
  teamId: 'tech',
  level: 2,
  redirectCount: 0,
  takerId: null,
  productId: 'p',
  ownerTeamId: 'desk',
  openedAt: '2026-10-13T10:00:00.000Z',
  legStartedAt: '2026-10-13T10:00:00.000Z',
  ...overrides,
});
const ticketsOf = (...ids: string[]) => Object.fromEntries(ids.map((id) => [`tk-${id}`, { number: `IBU-${id.toUpperCase()}`, subject: `Asunto ${id}`, excerpt: 'Hola', priority: 'HIGH' }]));
/** What each state holds. */
const BY_STATE: Record<string, ReturnType<typeof escalation>[]> = {
  PENDING: [escalation('e1', 'PENDING'), escalation('e2', 'PENDING', { takerId: 'sara' })],
  IN_PROGRESS: [escalation('e3', 'IN_PROGRESS', { takerId: 'sara' })],
  AWAITING_INFORMATION: [escalation('e4', 'AWAITING_INFORMATION', { takerId: 'sara' })],
  RESOLVED: [escalation('e5', 'RESOLVED', { closedAt: '2026-10-14T10:00:00.000Z' })],
  RETURNED: [],
};

type Call = { url: string; method: string; query?: Record<string, string>; body?: unknown };
let route: { query: Record<string, string>; path: string; params: Record<string, string>; hash: string };
let me: ReturnType<typeof ref<AgentMe | undefined>>;
let calls: Call[];
let answers: Record<string, (call: Call) => unknown>;
let replace: ReturnType<typeof vi.fn>;
const storage = new Map<string, string>();

beforeEach(() => {
  route = reactive({ query: {}, path: '/escalations', params: {}, hash: '' });
  me = ref<AgentMe | undefined>(supervisor);
  calls = [];
  storage.clear();
  answers = {
    'GET /api/escalations': (call) => ({ items: BY_STATE[call.query?.state ?? ''] ?? Object.values(BY_STATE).flat(), nextCursor: null, tickets: ticketsOf('e1', 'e2', 'e3', 'e4', 'e5') }),
    'GET /api/me/escalations': (call) => ({ items: BY_STATE[call.query?.state ?? ''] ?? Object.values(BY_STATE).flat(), nextCursor: null, tickets: ticketsOf('e1', 'e2', 'e3', 'e4', 'e5') }),
    'GET /api/escalations/state-counts': (call) => ({ counts: (call.query?.states ?? '').split(',').map((state) => ({ state, count: state === 'RESOLVED' ? 1000 : (BY_STATE[state]?.length ?? 0), capped: state === 'RESOLVED' })) }),
    'GET /api/me/escalations/state-counts': (call) => ({ counts: (call.query?.states ?? '').split(',').map((state) => ({ state, count: BY_STATE[state]?.length ?? 0, capped: false })) }),
  };
  replace = vi.fn((to: { query: Record<string, string> }) => {
    route.query = to.query;
    return Promise.resolve();
  });
  const api = vi.fn((url: string, options?: { query?: Record<string, string>; method?: string; body?: unknown }) => {
    if (url.startsWith('/api/products/')) return Promise.resolve(directory);
    const call: Call = { url, method: options?.method ?? 'GET', ...(options?.query === undefined ? {} : { query: options.query }), ...(options?.body === undefined ? {} : { body: options.body }) };
    calls.push(call);
    const answer = answers[`${call.method} ${url}`];
    return Promise.resolve().then(() => (answer === undefined ? undefined : answer(call)));
  });
  Object.assign(globalThis, {
    useRoute: () => route,
    useRouter: () => ({ replace }),
    useApi: () => api,
    useHead: () => undefined,
    usePolling: () => undefined,
    useNow: () => ref(NOW),
    useWorkspace: () => ({ agent: me, productId: ref('p'), productList: ref([{ id: 'p', name: 'Portal de obras' }]) }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true) }),
  });
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const stubs = { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } };
const mountQueue = () => mount(QueuePage, { attachTo: document.body, global: { stubs } });
const mountMine = () => {
  route.path = '/my-escalations';
  me.value = helpDesk;
  return mount(MyEscalationsPage, { attachTo: document.body, global: { stubs } });
};
type Wrapper = ReturnType<typeof mountQueue>;
const column = (wrapper: Wrapper, state: string) => wrapper.get(`section[data-status-id="${state}"]`);
const card = (wrapper: Wrapper, id: string) => wrapper.get(`[data-escalation-id="${id}"]`);
const reads = (url: string) => calls.filter((call) => call.method === 'GET' && call.url === url);

let dragData = new Map<string, string>();
function drag(target: Pick<DOMWrapper<Element>, 'element'>, type: string) {
  if (type === 'dragstart') dragData = new Map();
  const event = new Event(type, { bubbles: true, cancelable: true });
  const data = dragData;
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      dropEffect: 'none',
      effectAllowed: 'uninitialized',
      setData: (format: string, value: string) => void data.set(format, value),
      getData: (format: string) => data.get(format) ?? '',
      get types() {
        return [...data.keys()];
      },
    },
  });
  target.element.dispatchEvent(event);
  return event;
}
/** Opens the menu of a card and its «Cambiar estado» list. */
async function openStatusMenu(wrapper: Wrapper, id: string): Promise<void> {
  await card(wrapper, id).get('[data-part="escalation-menu"]').trigger('click');
  await flushPromises();
  await card(wrapper, id).get('[data-part="menu-change-status"]').trigger('click');
  await flushPromises();
}

describe('the filters of the queue (ADR-0129 §2)', () => {
  it('start on «Todos los equipos» and «Todos», which are not in the address, and read the product', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    expect((wrapper.get('#queue-team').element as HTMLSelectElement).value).toBe('');
    expect(wrapper.get('#queue-team').findAll('option').map((option) => option.text())[0]).toBe(es.escalations.queue.allTeams);
    expect((wrapper.get('#queue-state').element as HTMLSelectElement).value).toBe('');
    expect(wrapper.get('#queue-state').findAll('option').map((option) => option.text())).toEqual([
      es.escalations.queue.all,
      es.escalations.queue.open,
      ...Object.values(es.escalations.state),
    ]);
    expect(calls).toEqual([{ url: '/api/escalations', method: 'GET', query: { productId: 'p' } }]);
    wrapper.unmount();
  });

  it('write the team and the state in the address, and «Todos» takes them out again', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    await wrapper.get('#queue-team').setValue('billing');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { teamId: 'billing' } });
    expect(calls.at(-1)?.query).toEqual({ teamId: 'billing' });
    await wrapper.get('#queue-state').setValue('open');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { teamId: 'billing', state: 'open' } });
    expect(calls.at(-1)?.query).toEqual({ teamId: 'billing', state: 'open' });
    await wrapper.get('#queue-team').setValue('');
    await wrapper.get('#queue-state').setValue('');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: {} });
    expect(calls.at(-1)?.query).toEqual({ productId: 'p' });
    wrapper.unmount();
  });

  it('write «Asignada a: Mí» in the address and ask only what the agent holds, «Cualquiera» takes it out again (ADR-0134 §1)', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    expect((wrapper.get('#queue-assignee').element as HTMLSelectElement).value).toBe('');
    expect(wrapper.get('#queue-assignee').findAll('option').map((option) => option.text())).toEqual([es.escalations.queue.anyAssignee, es.escalations.queue.assigneeMe]);
    await wrapper.get('#queue-assignee').setValue('me');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { assignee: 'me' } });
    expect(calls.at(-1)?.query).toEqual({ productId: 'p', assignee: 'me' });
    await wrapper.get('#queue-team').setValue('billing');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { teamId: 'billing', assignee: 'me' } });
    expect(calls.at(-1)?.query).toEqual({ teamId: 'billing', assignee: 'me' });
    await wrapper.get('#queue-assignee').setValue('');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { teamId: 'billing' } });
    expect(calls.at(-1)?.query).toEqual({ teamId: 'billing' });
    wrapper.unmount();
  });

  it('ask the columns and the counts of the board only what the agent holds with «Asignada a: Mí» (ADR-0134 §1)', async () => {
    route.query = { layout: 'kanban', assignee: 'me' };
    const wrapper = mountQueue();
    await flushPromises();
    const asked = calls.filter((call) => call.url.startsWith('/api/escalations'));
    expect(asked.some((call) => call.url === '/api/escalations/state-counts')).toBe(true);
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.every((call) => call.query?.assignee === 'me')).toBe(true);
    wrapper.unmount();
  });

  it('fall back to the defaults for a team or a state the address names wrongly', async () => {
    route.query = { teamId: 'nobody', state: 'closed' };
    const wrapper = mountQueue();
    await flushPromises();
    expect(calls).toEqual([{ url: '/api/escalations', method: 'GET', query: { productId: 'p' } }]);
    wrapper.unmount();
  });
});

describe('the layout of the two escalation screens (ADR-0129 §1)', () => {
  it('is the table by default, with «Tabla» pressed', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    expect(wrapper.find('table').exists()).toBe(true);
    expect(wrapper.find('.kanban').exists()).toBe(false);
    expect(wrapper.get('[data-layout="table"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('.layout-toggle').attributes('aria-label')).toBe(es.escalations.layout.label);
    wrapper.unmount();
  });

  it('is the board when the address says so, and writes it in the address next to the filters, keeping the choice under its own key', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    await wrapper.get('#queue-state').setValue('open');
    await wrapper.get('[data-layout="kanban"]').trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { state: 'open', layout: 'kanban' } });
    expect(storage.get('tasuke.escalations.layout')).toBe('kanban');
    expect(storage.has('tasuke.inbox.layout')).toBe(false);
    expect(wrapper.find('.kanban').exists()).toBe(true);
    await wrapper.get('[data-layout="table"]').trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { state: 'open' } });
    expect(storage.get('tasuke.escalations.layout')).toBe('table');
    wrapper.unmount();
  });

  it('follows the last choice in this browser, on both screens, when the address says nothing', async () => {
    storage.set('tasuke.escalations.layout', 'kanban');
    const queue = mountQueue();
    await flushPromises();
    expect(queue.find('.kanban').exists()).toBe(true);
    queue.unmount();
    const mine = mountMine();
    await flushPromises();
    expect(mine.find('.kanban').exists()).toBe(true);
    mine.unmount();
  });

  it('is the address over the last choice', async () => {
    storage.set('tasuke.escalations.layout', 'kanban');
    route.query = { layout: 'table' };
    const wrapper = mountQueue();
    await flushPromises();
    expect(wrapper.find('table').exists()).toBe(true);
    wrapper.unmount();
  });
});

describe('the columns of the board (ADR-0129 §3, §4)', () => {
  beforeEach(() => {
    route.query = { layout: 'kanban' };
  });

  it('are the five states in the order of the lifecycle, the closed ones collapsed and reading nothing', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    expect(wrapper.findAll('section[data-status-id]').map((found) => found.attributes('data-status-id'))).toEqual(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']);
    expect(column(wrapper, 'RESOLVED').find('ol').exists()).toBe(false);
    expect(column(wrapper, 'RESOLVED').get('[data-part="toggle"]').attributes('aria-expanded')).toBe('false');
    expect(column(wrapper, 'PENDING').get('h2').text()).toContain(es.escalations.state.PENDING);
    expect(reads('/api/escalations').map((call) => call.query)).toEqual(
      expect.arrayContaining([
        { productId: 'p', state: 'PENDING' },
        { productId: 'p', state: 'IN_PROGRESS' },
        { productId: 'p', state: 'AWAITING_INFORMATION' },
      ]),
    );
    expect(reads('/api/escalations')).toHaveLength(3);
    wrapper.unmount();
  });

  it('count each open column in one request, with the filters of the queue, and say «1000+» when the API stopped', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    expect(reads('/api/escalations/state-counts').map((call) => call.query)).toEqual([{ productId: 'p', states: 'PENDING,IN_PROGRESS,AWAITING_INFORMATION' }]);
    expect(column(wrapper, 'PENDING').get('[data-part="count"]').text()).toContain('2');
    await column(wrapper, 'RESOLVED').get('[data-part="toggle"]').trigger('click');
    await flushPromises();
    expect(reads('/api/escalations').at(-1)?.query).toEqual({ productId: 'p', state: 'RESOLVED' });
    expect(reads('/api/escalations/state-counts').at(-1)?.query?.states).toBe('PENDING,IN_PROGRESS,AWAITING_INFORMATION,RESOLVED');
    expect(column(wrapper, 'RESOLVED').get('[data-part="count"]').text()).toContain('1000+');
    expect(card(wrapper, 'e5').element).toBeDefined();
    wrapper.unmount();
  });

  it('are limited by the state filter: «Abiertas» the three open ones, one state only its own', async () => {
    route.query = { layout: 'kanban', state: 'open' };
    const open = mountQueue();
    await flushPromises();
    expect(open.findAll('section[data-status-id]').map((found) => found.attributes('data-status-id'))).toEqual(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION']);
    open.unmount();
    route.query = { layout: 'kanban', state: 'RETURNED' };
    const one = mountQueue();
    await flushPromises();
    expect(one.findAll('section[data-status-id]').map((found) => found.attributes('data-status-id'))).toEqual(['RETURNED']);
    one.unmount();
  });

  it('in «Mis derivaciones» are the same, with the view in the filters and the product in the cards', async () => {
    route.query = { layout: 'kanban', scope: 'assigned', state: 'closed' };
    const wrapper = mountMine();
    await flushPromises();
    expect(wrapper.findAll('section[data-status-id]').map((found) => found.attributes('data-status-id'))).toEqual(['RESOLVED', 'RETURNED']);
    // Only closed columns: the agent asked for them, so they start open and are read and counted at once.
    expect(reads('/api/me/escalations/state-counts')).toHaveLength(1);
    expect(reads('/api/me/escalations').map((read) => read.query)).toContainEqual({ scope: 'assigned', state: 'RESOLVED' });
    expect(reads('/api/me/escalations/state-counts').at(-1)?.query).toEqual({ scope: 'assigned', states: 'RESOLVED,RETURNED' });
    expect(card(wrapper, 'e5').get('[data-part="product"]').text()).toBe('Portal de obras');
    wrapper.unmount();
  });

  it('show on a card what the row shows without the state, and nothing of the customer', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    const pending = card(wrapper, 'e1');
    expect(pending.get('[data-part="number"]').text()).toBe('IBU-E1');
    expect(pending.get('[data-part="number"]').attributes('href')).toBe('/escalations/e1');
    expect(pending.get('[data-part="subject"]').text()).toBe('Asunto e1');
    expect(pending.get('[data-part="team"]').text()).toBe('Tecnología');
    expect(pending.get('[data-part="level"]').text()).toBe('Nivel 2');
    expect(pending.get('[data-part="taker"]').text()).toBe(es.escalations.card.notTaken);
    expect(pending.find('[data-part="product"]').exists()).toBe(false);
    expect(card(wrapper, 'e2').get('[data-part="taker"]').text()).toBe('Asignada a Sara Supervisora'); // ADR-0130 §6
    expect(card(wrapper, 'e3').get('[data-part="taker"]').text()).toBe('Sara Supervisora');
    wrapper.unmount();
  });
});

describe('moving a card (ADR-0129 §5)', () => {
  beforeEach(() => {
    route.query = { layout: 'kanban' };
  });
  const posts = () => calls.filter((call) => call.method === 'POST');

  it('highlights only the columns its state reaches while it is dragged', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    drag(card(wrapper, 'e3'), 'dragstart');
    await flushPromises();
    const targets = wrapper.findAll('section[data-drop-target="true"]').map((found) => found.attributes('data-status-id'));
    expect(targets).toEqual(['PENDING', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']);
    expect(wrapper.findAll('section[data-drop-target="false"]').map((found) => found.attributes('data-status-id'))).toEqual(['IN_PROGRESS']);
    wrapper.unmount();
  });

  it('takes a pending escalation dropped on «En curso», waits for the API, and reads the two columns again', async () => {
    let answer: () => void = () => undefined;
    answers['POST /api/escalations/e1/take'] = () => new Promise((resolve) => (answer = () => resolve({})));
    const wrapper = mountQueue();
    await flushPromises();
    const dragged = card(wrapper, 'e1');
    drag(dragged, 'dragstart');
    await flushPromises();
    const drop = drag(column(wrapper, 'IN_PROGRESS'), 'drop');
    await flushPromises();
    expect(drop.defaultPrevented).toBe(true);
    expect(posts()).toEqual([{ url: '/api/escalations/e1/take', method: 'POST' }]);
    expect(card(wrapper, 'e1').attributes('aria-busy')).toBe('true'); // not optimistic: still in its column until the API answers
    expect(column(wrapper, 'PENDING').find('[data-escalation-id="e1"]').exists()).toBe(true);
    const before = reads('/api/escalations').length;
    answer();
    await flushPromises();
    expect(reads('/api/escalations').length).toBeGreaterThan(before);
    expect(card(wrapper, 'e1').attributes('aria-busy')).toBeUndefined();
    expect(wrapper.get('[data-part="move-announcer"]').text()).toBe('IBU-E1 pasó a En curso.');
    wrapper.unmount();
  });

  it('puts the card back with the reason in words when the API refuses', async () => {
    answers['POST /api/escalations/e1/take'] = () => Promise.reject(Object.assign(new Error('x'), { data: { data: { code: 'RATE_LIMITED' } } }));
    const wrapper = mountQueue();
    await flushPromises();
    drag(card(wrapper, 'e1'), 'dragstart');
    await flushPromises();
    drag(column(wrapper, 'IN_PROGRESS'), 'drop');
    await flushPromises();
    expect(column(wrapper, 'PENDING').find('[data-escalation-id="e1"]').exists()).toBe(true);
    expect(card(wrapper, 'e1').attributes('aria-busy')).toBeUndefined();
    expect(wrapper.get('[data-part="move-error"]').text()).toContain(es.errors.RATE_LIMITED);
    expect(wrapper.get('[data-part="move-announcer"]').text()).toContain(es.errors.RATE_LIMITED);
    wrapper.unmount();
  });

  it('releases an escalation in progress back to «Pendiente» from the menu «Cambiar estado», which lists the same destinations', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    await openStatusMenu(wrapper, 'e3');
    const targets = card(wrapper, 'e3').findAll('[data-part="move-target"]');
    expect(targets.map((found) => found.attributes('data-state'))).toEqual(['PENDING', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']);
    await targets[0]?.trigger('click');
    await flushPromises();
    expect(posts()).toEqual([{ url: '/api/escalations/e3/release', method: 'POST' }]);
    wrapper.unmount();
  });

  it.each([
    ['e3', 'AWAITING_INFORMATION', '/api/escalations/e3/request-information', { question: 'Which build?' }, es.escalations.dialog.requestInformation],
    ['e4', 'IN_PROGRESS', '/api/escalations/e4/provide-information', { answer: 'Build 12' }, es.escalations.dialog.provideInformation],
    ['e3', 'RESOLVED', '/api/escalations/e3/resolve', { resolution: 'Fixed' }, es.escalations.dialog.resolve],
    ['e3', 'RETURNED', '/api/escalations/e3/return', { reason: 'Not ours' }, es.escalations.dialog.return],
    ['e1', 'RETURNED', '/api/escalations/e1/return', { reason: 'Not ours' }, es.escalations.dialog.return],
  ])('asks the words of %s moved to %s in the form of the detail, and sends them to its route', async (id, to, url, body, words) => {
    const wrapper = mountQueue();
    await flushPromises();
    drag(card(wrapper, id), 'dragstart');
    await flushPromises();
    drag(column(wrapper, to), 'drop');
    await flushPromises();
    expect(posts()).toEqual([]); // nothing is asked of the API before the words
    expect(document.body.textContent).toContain(words.title);
    const field = document.body.querySelector('textarea') as HTMLTextAreaElement;
    field.value = Object.values(body)[0] as string;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    (Array.from(document.body.querySelectorAll('button')).find((button) => button.textContent?.trim() === words.submit) as HTMLButtonElement).click();
    await flushPromises();
    expect(posts()).toEqual([{ url, method: 'POST', body }]);
    wrapper.unmount();
  });

  it('puts the card back with no call to the API when the form is cancelled', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    drag(card(wrapper, 'e3'), 'dragstart');
    await flushPromises();
    drag(column(wrapper, 'RESOLVED'), 'drop');
    await flushPromises();
    (Array.from(document.body.querySelectorAll('button')).find((button) => button.textContent?.trim() === es.common.cancel) as HTMLButtonElement).click();
    await flushPromises();
    expect(posts()).toEqual([]);
    expect(card(wrapper, 'e3').attributes('aria-busy')).toBeUndefined();
    expect(column(wrapper, 'IN_PROGRESS').find('[data-escalation-id="e3"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('does not take a drop on a column that is not a destination, nor drag a closed escalation', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    await column(wrapper, 'RESOLVED').get('[data-part="toggle"]').trigger('click');
    await flushPromises();
    expect(card(wrapper, 'e5').attributes('draggable')).toBe('false');
    drag(card(wrapper, 'e1'), 'dragstart');
    await flushPromises();
    const drop = drag(column(wrapper, 'AWAITING_INFORMATION'), 'drop');
    expect(drop.defaultPrevented).toBe(false);
    expect(posts()).toEqual([]);
    wrapper.unmount();
  });

  it('moves a card of «Mis derivaciones» with the same routes', async () => {
    route.query = { layout: 'kanban', state: 'open' };
    const wrapper = mountMine();
    await flushPromises();
    await openStatusMenu(wrapper, 'e1');
    await card(wrapper, 'e1').get('[data-part="move-target"][data-state="IN_PROGRESS"]').trigger('click');
    await flushPromises();
    expect(posts()).toEqual([{ url: '/api/escalations/e1/take', method: 'POST' }]);
    expect(reads('/api/me/escalations').length).toBeGreaterThan(3);
    wrapper.unmount();
  });

  it('says in the menu that a closed escalation has nowhere to go', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    await column(wrapper, 'RESOLVED').get('[data-part="toggle"]').trigger('click');
    await flushPromises();
    await openStatusMenu(wrapper, 'e5');
    expect(card(wrapper, 'e5').get('[data-part="move-note"]').text()).toBe(es.escalations.kanban.menu.none);
    wrapper.unmount();
  });

  // ADR-0064 §7, which ADR-0129 §5 repeats: j/k go down and up a column, h/l to the next column with cards.
  it('goes through the cards with j/k and h/l, as the board of the inbox does', async () => {
    const wrapper = mountQueue();
    await flushPromises();
    const focused = (): string | null | undefined => document.activeElement?.closest('[data-escalation-id]')?.getAttribute('data-escalation-id');
    const press = async (key: string): Promise<void> => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await flushPromises();
    };
    await press('j');
    expect(focused()).toBe('e1'); // nothing active: the first card of the board
    await press('j');
    expect(focused()).toBe('e2');
    await press('l');
    expect(focused()).toBe('e3');
    await press('l');
    expect(focused()).toBe('e4');
    await press('h');
    expect(focused()).toBe('e3');
    await press('k');
    expect(focused()).toBe('e3'); // nothing wraps
    wrapper.unmount();
  });
});
