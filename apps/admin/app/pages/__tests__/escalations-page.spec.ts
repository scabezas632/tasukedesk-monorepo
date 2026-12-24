// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import type { AgentMe, Escalation } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import { reach } from '../../test-support/intersection';
import { createLookup } from '../../utils/directory';
import { toasts } from '../../utils/toasts';
import type { Directory } from '../../utils/directory';
import { escalation, helpDesk, specialist, supervisor } from '../../components/escalations/__tests__/fixtures';
import QueuePage from '../escalations/index.vue';
import EscalationPage from '../escalations/[id].vue';

/**
 * The escalation screens (ADR-0055), mounted outside Nuxt: the auto-imported composables are globals the test arranges. The queue reads one team at a time; the escalation page
 * shows one escalation, links its ticket and goes back to the queue after a redirect.
 */
const directory: Directory = {
  defaultNewStatusId: '',
  statuses: [],
  topics: [],
  teams: [
    { id: 'desk', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: [], productId: 'p' },
    { id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: ['tomas', 'sara'], productId: 'p' },
    { id: 'billing', name: 'Facturación', level: 3, helpDesk: false, memberIds: [], productId: 'p' },
  ],
  agents: [
    { id: 'tomas', displayName: 'Tomás Técnico', active: true },
    { id: 'sara', displayName: 'Sara Supervisora', active: true },
  ],
  companies: [],
};

const summary = (id: string, overrides: Partial<Escalation> = {}) => ({ id, ticketIds: ['tk1'], state: 'PENDING', teamId: 'tech', level: 2, redirectCount: 0, takerId: null, productId: 'p', ownerTeamId: 'desk', openedAt: '2026-10-13T10:00:00.000Z', legStartedAt: '2026-10-13T10:00:00.000Z', ...overrides });

const NOW = Date.parse('2026-10-15T12:00:00.000Z');
/** Level clocks (ADR-0058 §6): the clock to take it breached half an hour ago, the one to resolve it on time. */
const levelSla = {
  take: { state: 'RUNNING', standing: 'BREACHED', dueAt: '2026-10-15T11:30:00.000Z', breachedAt: '2026-10-15T11:30:00.000Z' },
  resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-16T12:00:00.000Z' },
} as const;

let route: { params: Record<string, string>; query: Record<string, string>; path: string; hash: string };
let me: ReturnType<typeof ref<AgentMe | undefined>>;
let calls: Array<{ url: string; query?: unknown; method: string; body?: unknown }>;
let answers: Record<string, () => unknown>;
let replace: ReturnType<typeof vi.fn>;
let navigate: ReturnType<typeof vi.fn>;
let productId: ReturnType<typeof ref<string>>;
let selectProduct: ReturnType<typeof vi.fn>;
let poll: () => void;
let productList: ReturnType<typeof ref<Array<{ id: string; name: string }>>>;

beforeEach(() => {
  route = reactive({ params: {}, query: {}, path: '/escalations', hash: '' });
  me = ref<AgentMe | undefined>(specialist);
  calls = [];
  answers = {};
  replace = vi.fn((to: { query: Record<string, string> }) => {
    route.query = to.query;
    return Promise.resolve();
  });
  navigate = vi.fn(() => Promise.resolve());
  productId = ref('p');
  productList = ref([{ id: 'p', name: 'Portal de obras' }, { id: 'p2', name: 'Agenda' }]);
  selectProduct = vi.fn((id: string) => void (productId.value = id));
  const api = vi.fn((url: string, options?: { query?: unknown; method?: string; body?: unknown }) => {
    calls.push({ url, method: options?.method ?? 'GET', ...(options?.query === undefined ? {} : { query: options.query }), ...(options?.body === undefined ? {} : { body: options.body }) });
    const answer = answers[`${options?.method ?? 'GET'} ${url}`];
    return Promise.resolve().then(() => (answer === undefined ? undefined : answer()));
  });
  Object.assign(globalThis, {
    useRoute: () => route,
    useRouter: () => ({ replace }),
    useApi: () => api,
    useHead: () => undefined,
    usePolling: (callback: () => void) => {
      poll = callback;
    },
    useNow: () => ref(NOW),
    navigateTo: navigate,
    useWorkspace: () => ({ agent: me, productId, productList, selectProduct }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true) }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const stubs = { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } };
const refusal = (code: string) => () => Promise.reject(Object.assign(new Error(code), { data: { data: { code } } }));

describe('the queue of escalations', () => {
  const page = (items: unknown[] = [], nextCursor: string | null = null) => ({ items, nextCursor, tickets: { tk1: { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH' } } });
  const counts = (count: number) => (): unknown => ({ counts: ['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION'].map((state) => ({ state, count, capped: false })) });
  const lists = () => calls.filter((call) => call.url === '/api/escalations');
  const mountQueue = async () => {
    const wrapper = mount(QueuePage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    return wrapper;
  };
  beforeEach(() => {
    answers['GET /api/escalations'] = () => page([summary('e1')]);
    answers['GET /api/escalations/state-counts'] = counts(1);
  });

  it('is a work view with the head of the inbox: the title, the layout, the order and the look of the table', async () => {
    const wrapper = await mountQueue();
    const head = wrapper.get('[data-part="queue-head"]');
    expect(head.get('h1').text()).toBe(es.escalations.queue.title);
    expect(head.find('.layout-toggle').exists()).toBe(true);
    expect(head.find('#filter-sort').exists()).toBe(true);
    expect(head.find('[data-part="view-menu"]').exists()).toBe(true);
    expect(wrapper.find('section.cfg').exists()).toBe(false);
    expect(wrapper.find('[data-part="queue-note"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens on the open ones of every queue of the product, and names their tickets', async () => {
    const wrapper = await mountQueue();
    expect(lists()).toEqual([{ url: '/api/escalations', method: 'GET', query: { productId: 'p', state: 'open' } }]);
    const row = wrapper.get('[data-escalation-id="e1"]');
    expect(row.get('[data-part="number"]').text()).toBe('IBU-7');
    expect(row.get('[data-part="number"]').attributes('href')).toBe('/escalations/e1');
    expect(row.get('[data-part="subject"]').text()).toBe('Exportar obras');
    expect(row.get('[data-part="code"]').text()).toBe(es.tickets.tape.code.HIGH);
    expect(row.get('[data-part="escalation-state"]').text()).toBe(es.escalations.state.PENDING);
    expect(wrapper.get('table').attributes('aria-label')).toBe(es.escalations.table.label);
    wrapper.unmount();
  });

  it('holds the place of the rows while they load, and says so to a screen reader', async () => {
    let arrive: (found: unknown) => void = () => undefined;
    answers['GET /api/escalations'] = () => new Promise((resolve) => (arrive = resolve));
    const wrapper = await mountQueue();
    expect(wrapper.findAll('[data-part="row-placeholder"]').length).toBeGreaterThan(0);
    expect(wrapper.get('.sr-only [role="status"]').text()).toContain(es.escalations.queue.loading);
    arrive(page([summary('e1')]));
    await flushPromises();
    expect(wrapper.find('[data-part="row-placeholder"]').exists()).toBe(false);
    expect(wrapper.find('[data-escalation-id="e1"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('has a tab per state after the open ones, each with its count but the closed ones', async () => {
    const wrapper = await mountQueue();
    const tabs = wrapper.findAll('[data-part="status-tabs"] button');
    expect(tabs.map((tab) => tab.attributes('aria-pressed'))).toEqual(['true', 'false', 'false', 'false', 'false', 'false']);
    expect(tabs.map((tab) => (tab.find('.sr-only').exists() ? tab.get('.sr-only').text() : undefined))).toEqual(['3 derivaciones', '1 derivación', '1 derivación', '1 derivación', undefined, undefined]);
    await tabs[4]?.trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { state: 'RESOLVED' } });
    expect(lists().at(-1)?.query).toEqual({ productId: 'p', state: 'RESOLVED' });
    await wrapper.findAll('[data-part="status-tabs"] button')[0]?.trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: {} });
    wrapper.unmount();
  });

  it('lists the breached ones, with how many there are among the states on screen', async () => {
    answers['GET /api/escalations/state-counts'] = () => (calls.at(-1)?.query as Record<string, string>).breached === 'true' ? counts(2)() : counts(0)();
    const wrapper = await mountQueue();
    const asked = calls.filter((call) => call.url === '/api/escalations/state-counts').map((call) => call.query);
    const states = 'PENDING,IN_PROGRESS,AWAITING_INFORMATION';
    expect(asked).toEqual([{ productId: 'p', states }, { productId: 'p', breached: 'true', states }, { productId: 'p', slaAtRiskOnly: 'true', states }]);
    await wrapper.get('[data-sla="breached"]').trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { breached: 'true' } });
    expect(lists().at(-1)?.query).toEqual({ productId: 'p', breached: 'true', state: 'open' });
    wrapper.unmount();
  });

  it('orders by a column from its head and from «Orden», which the address keeps, and goes back to its own order', async () => {
    const wrapper = await mountQueue();
    await wrapper.get('th.col-ticket button').trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { sort: 'subject' } });
    expect(lists().at(-1)?.query).toEqual({ productId: 'p', state: 'open', sort: 'subject', direction: 'asc' });
    expect(wrapper.get('th.col-ticket').attributes('aria-sort')).toBe('ascending');
    await wrapper.get('th.col-ticket button').trigger('click');
    await flushPromises();
    expect(lists().at(-1)?.query).toMatchObject({ sort: 'subject', direction: 'desc' });
    await wrapper.get('th.col-ticket button').trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: {} });
    await wrapper.get('#filter-sort').setValue('opened');
    await flushPromises();
    expect(lists().at(-1)?.query).toMatchObject({ sort: 'opened', direction: 'asc' });
    wrapper.unmount();
  });

  it('counts once for an order, which changes no number', async () => {
    const wrapper = await mountQueue();
    const before = calls.filter((call) => call.url === '/api/escalations/state-counts').length;
    await wrapper.get('#filter-sort').setValue('opened');
    await flushPromises();
    expect(calls.filter((call) => call.url === '/api/escalations/state-counts')).toHaveLength(before);
    wrapper.unmount();
  });

  it('filters by team and by whose they are through the address, which a reload keeps', async () => {
    me.value = { ...specialist, memberships: [{ productId: 'p', role: 'SUPERVISOR' }] };
    route.query = { teamId: 'billing', assignee: 'me', state: 'RESOLVED' };
    answers['GET /api/escalations'] = () => page();
    const wrapper = await mountQueue();
    expect(lists().at(-1)?.query).toEqual({ teamId: 'billing', assignee: 'me', state: 'RESOLVED' });
    expect(wrapper.text()).toContain(es.escalations.empty.filtered.title);
    await wrapper.get('.state button').trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/escalations', query: { state: 'RESOLVED' } }); // the tab stays
    expect(lists().at(-1)?.query).toEqual({ productId: 'p', state: 'RESOLVED' });
    wrapper.unmount();
  });

  it('falls back to every team for one the agent does not read, and still lists both closed states for an old address', async () => {
    route.query = { teamId: 'nobody', state: 'closed' };
    const wrapper = await mountQueue();
    expect(lists().at(-1)?.query).toEqual({ productId: 'p', state: 'closed' });
    expect(wrapper.findAll('[data-part="status-tabs"] button[aria-pressed="true"]')).toHaveLength(0);
    expect(wrapper.find('[data-filter="state"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says what is empty: the queue, one state, or what the filters leave', async () => {
    answers['GET /api/escalations'] = () => page();
    const wrapper = await mountQueue();
    expect(wrapper.text()).toContain(es.escalations.empty.queue.title);
    expect(wrapper.find('[data-part="status-tabs"]').exists()).toBe(true); // the way to the others stays
    route.query = { state: 'RETURNED' };
    await flushPromises();
    expect(wrapper.text()).toContain(es.escalations.empty.state.title.replace('{state}', es.escalations.state.RETURNED));
    wrapper.unmount();
  });

  it('takes an escalation from its row, then reads the list and the counts again', async () => {
    answers['POST /api/escalations/e1/take'] = () => {
      answers['GET /api/escalations'] = () => page([summary('e1', { state: 'IN_PROGRESS', takerId: 'tomas' })]);
      return { escalationId: 'e1', state: 'IN_PROGRESS' };
    };
    const wrapper = await mountQueue();
    const before = calls.length;
    await wrapper.get('[data-escalation-id="e1"] [data-part="take"]').trigger('click');
    await flushPromises();
    const after = calls.slice(before);
    expect(after[0]).toEqual({ url: '/api/escalations/e1/take', method: 'POST' });
    expect(after.filter((call) => call.url === '/api/escalations')).toHaveLength(1);
    expect(after.filter((call) => call.url === '/api/escalations/state-counts')).toHaveLength(3);
    expect(wrapper.get('[data-escalation-id="e1"] [data-part="escalation-state"]').text()).toBe(es.escalations.state.IN_PROGRESS);
    expect(wrapper.get('[data-part="move-announcer"]').text()).toBe('IBU-7 pasó a En curso.');
    wrapper.unmount();
  });

  it('reads again every row on screen on the 30-second refresh', async () => {
    answers['GET /api/escalations'] = () => page(Array.from({ length: 45 }, (_, index) => summary(`e${index}`)));
    const wrapper = await mountQueue();
    poll();
    await flushPromises();
    expect(lists().map((call) => (call.query as { limit?: number }).limit)).toEqual([undefined, 45]);
    wrapper.unmount();
  });

  it('adds the next page under the rows as the agent nears the last one', async () => {
    answers['GET /api/escalations'] = () => ((calls.at(-1)?.query as Record<string, string>).cursor === undefined ? page([summary('e1')], 'next') : page([summary('e2')]));
    const wrapper = await mountQueue();
    reach(wrapper.get('[data-part="load-more"]').element);
    await flushPromises();
    expect(lists().at(-1)?.query).toEqual({ productId: 'p', state: 'open', cursor: 'next' });
    expect(wrapper.findAll('[data-escalation-id]').map((row) => row.attributes('data-escalation-id'))).toEqual(['e1', 'e2']);
    expect(wrapper.find('[data-part="load-more"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('gives the focus to what replaces the table when the filters leave nothing', async () => {
    const wrapper = await mountQueue();
    (wrapper.get('th.col-ticket button').element as HTMLElement).focus();
    answers['GET /api/escalations'] = () => page();
    route.query = { breached: 'true' };
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.get('.state button').element);
    wrapper.unmount();
  });

  it('asks for nothing and says why when the agent has no queue of escalations', async () => {
    me.value = helpDesk;
    const wrapper = await mountQueue();
    expect(calls).toEqual([]);
    expect(wrapper.text()).toContain(es.escalations.queue.noTeams.title);
    expect(wrapper.find('[data-part="queue-tools"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says why the API refused the queue, and asks again', async () => {
    answers['GET /api/escalations'] = refusal('ESCALATION_QUEUE_NOT_ALLOWED');
    const wrapper = await mountQueue();
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.ESCALATION_QUEUE_NOT_ALLOWED);
    answers['GET /api/escalations'] = () => page([summary('e1')]);
    await wrapper.get('.state button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-escalation-id="e1"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

describe('the page of one escalation', () => {
  beforeEach(() => {
    route.params = { id: 'e1' };
    route.path = '/escalations/e1';
  });

  it('shows the escalation and opens its ticket read only, with its escalations in view, named by the escalation itself', async () => {
    answers['GET /api/escalations/e1'] = () => escalation();
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(wrapper.get('h2').text()).toBe('Derivación a Tecnología');
    expect(wrapper.get('[data-part="ticket-link"]').attributes('href')).toBe('/inbox/tk1#escalations');
    expect(wrapper.get('[data-part="ticket-link"]').text()).toBe('Ticket IBU-7');
    expect(wrapper.text()).toContain('Exportar obras');
    expect(calls.map((call) => call.url)).toEqual(['/api/escalations/e1']);
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe('/escalations?teamId=tech');
    wrapper.unmount();
  });

  it('shows how the escalation stands against its level target, and a target met once nothing runs', async () => {
    answers['GET /api/escalations/e1'] = () => escalation({ sla: levelSla });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-part="sla-badge"] [data-part="sla-text"]').text()).toBe('Vencido hace 30 min');
    answers['GET /api/escalations/e1'] = () =>
      escalation({ state: 'RESOLVED', sla: { take: { state: 'STOPPED', standing: 'MET', metAt: '2026-10-14T10:00:00.000Z' }, resolve: { state: 'STOPPED', standing: 'MET', metAt: '2026-10-15T10:00:00.000Z' } } });
    const done = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(done.get('[data-part="sla-badge"] [data-part="sla-text"]').text()).toBe(es.tickets.sla.badge.met);
    wrapper.unmount();
    done.unmount();
  });

  it('names an untitled ticket by its excerpt', async () => {
    answers['GET /api/escalations/e1'] = () => escalation({ tickets: [{ id: 'tk1', number: 'IBU-7', subject: null, excerpt: 'No puedo exportar las obras', priority: 'HIGH' }] });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(wrapper.text()).toContain('No puedo exportar las obras');
    wrapper.unmount();
  });

  it('says the ticket is not available when the escalation does not name it, and still shows the escalation', async () => {
    answers['GET /api/escalations/e1'] = () => escalation({ tickets: [] });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(wrapper.text()).toContain(es.escalations.detail.ticketUnavailable);
    expect(wrapper.find('[data-part="take"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('goes back to the queue after a redirect: the escalation is no longer the team\'s', async () => {
    answers['GET /api/escalations/e1'] = () => escalation();
    answers['POST /api/escalations/e1/redirect'] = () => ({ escalationId: 'e1', state: 'PENDING' });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-part="redirect"]').trigger('click');
    await wrapper.get('#redirect-team').setValue('billing');
    await wrapper.get('dialog textarea').setValue('Es de facturación');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({ url: '/api/escalations/e1/redirect', body: { teamId: 'billing', reason: 'Es de facturación' } });
    expect(navigate).toHaveBeenCalledWith('/escalations?teamId=tech');
    wrapper.unmount();
  });

  it('keeps the escalation in view after a change whose quiet refresh fails, and says it may be out of date until a retry reads it', async () => {
    answers['GET /api/escalations/e1'] = () => escalation();
    answers['POST /api/escalations/e1/take'] = () => ({ escalationId: 'e1', state: 'IN_PROGRESS' });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    answers['GET /api/escalations/e1'] = refusal('API_UNAVAILABLE');
    await wrapper.get('[data-part="take"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('h2').text()).toBe('Derivación a Tecnología');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="stale"]').text()).toContain(es.escalations.stale);

    answers['GET /api/escalations/e1'] = () => escalation({ state: 'IN_PROGRESS', takerId: 'tomas' });
    await wrapper.get('[data-part="stale"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="stale"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says it cannot be found when the API answers so', async () => {
    answers['GET /api/escalations/e1'] = refusal('ESCALATION_NOT_FOUND');
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.ESCALATION_NOT_FOUND);
    wrapper.unmount();
  });
});

// ADR-0071 §8, §9: «Asignar» among the active members of the team, «Soltar» after a confirmation; the help desk is offered neither.
// Its teams and people are named from the directory of the product in use, and a link to an escalation names no product.
describe('the product of the escalation on screen', () => {
  beforeEach(() => {
    route.params = { id: 'e1' };
    route.path = '/escalations/e1';
    me.value = { ...specialist, memberships: [...specialist.memberships, { productId: 'p2', role: 'AGENT' }] };
  });

  it('is followed too when the products of the agent are read after the escalation, as in a page opened by its address', async () => {
    const products = productList.value;
    productList.value = [];
    answers['GET /api/escalations/e1'] = () => escalation({ productId: 'p2' });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(selectProduct).not.toHaveBeenCalled();
    productList.value = products;
    await flushPromises();
    expect(selectProduct).toHaveBeenCalledExactlyOnceWith('p2');
    wrapper.unmount();
  });

  it('becomes the product in use when the escalation is of another one, once: a later read does not undo what the agent chose since', async () => {
    answers['GET /api/escalations/e1'] = () => escalation({ productId: 'p2' });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(selectProduct).toHaveBeenCalledExactlyOnceWith('p2');
    productId.value = 'p';
    answers['POST /api/escalations/e1/take'] = () => undefined;
    await wrapper.get('[data-part="take"]').trigger('click');
    await flushPromises();
    expect(calls.filter((call) => call.method === 'GET' && call.url === '/api/escalations/e1')).toHaveLength(2);
    expect(selectProduct).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('changes nothing when it is the one in use, nor when the agent does not have it', async () => {
    for (const product of ['p', 'p-other']) {
      answers['GET /api/escalations/e1'] = () => escalation({ productId: product });
      const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
      await flushPromises();
      wrapper.unmount();
    }
    expect(selectProduct).not.toHaveBeenCalled();
  });

  it('is not followed by an answer that arrives after the agent left the escalation', async () => {
    let arrive: (found: unknown) => void = () => undefined;
    answers['GET /api/escalations/e1'] = () => new Promise((resolve) => (arrive = resolve));
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    wrapper.unmount();
    arrive(escalation({ productId: 'p2' }));
    await flushPromises();
    expect(selectProduct).not.toHaveBeenCalled();
  });
});

describe('assigning and releasing an escalation', () => {
  beforeEach(() => {
    route.params = { id: 'e1' };
    route.path = '/escalations/e1';
  });

  it('assigns it to a member of the team the agent chooses, says so and reads it again', async () => {
    answers['GET /api/escalations/e1'] = () => escalation();
    answers['PUT /api/escalations/e1/assignee'] = () => ({ escalationId: 'e1', state: 'IN_PROGRESS' });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-part="release"]').exists()).toBe(false); // nobody holds it
    await wrapper.get('[data-part="assign"]').trigger('click');
    const options = wrapper.findAll('dialog select option').map((option) => option.text());
    expect(options).toEqual(expect.arrayContaining(['Sara Supervisora', 'Tomás Técnico']));
    await wrapper.get('dialog select').setValue('sara');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.filter((call) => call.method === 'PUT')).toEqual([{ url: '/api/escalations/e1/assignee', method: 'PUT', body: { agentId: 'sara' } }]);
    expect(calls.filter((call) => call.url === '/api/escalations/e1')).toHaveLength(2);
    expect(toasts.value.map((toast) => toast.message)).toContain(es.escalations.toast.assigned);
    wrapper.unmount();
  });

  it('keeps the dialog open with why when the API refuses the assignee', async () => {
    answers['GET /api/escalations/e1'] = () => escalation();
    answers['PUT /api/escalations/e1/assignee'] = refusal('ASSIGNEE_NOT_IN_TEAM');
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-part="assign"]').trigger('click');
    await wrapper.get('dialog select').setValue('tomas');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('dialog').text()).toContain(es.errors.ASSIGNEE_NOT_IN_TEAM);
    wrapper.unmount();
  });

  it('releases it after the agent confirms, and says so', async () => {
    me.value = supervisor;
    answers['GET /api/escalations/e1'] = () => escalation({ state: 'IN_PROGRESS', takerId: 'tomas' });
    answers['POST /api/escalations/e1/release'] = () => ({ escalationId: 'e1', state: 'PENDING' });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-part="release"]').trigger('click');
    expect(wrapper.get('dialog').text()).toContain('Tecnología');
    expect(calls.filter((call) => call.method === 'POST')).toEqual([]);
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.filter((call) => call.method === 'POST')).toEqual([{ url: '/api/escalations/e1/release', method: 'POST' }]);
    expect(toasts.value.map((toast) => toast.message)).toContain(es.escalations.toast.released);
    wrapper.unmount();
  });

  it('offers the help desk neither', async () => {
    me.value = helpDesk;
    answers['GET /api/escalations/e1'] = () => escalation({ state: 'IN_PROGRESS', takerId: 'tomas' });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-part="assign"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="release"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the tickets of an escalation (ADR-0066 §5, §7)', () => {
  const linked = () =>
    escalation({
      originTicketId: 'tk1',
      ticketIds: ['tk1', 'tk2'],
      tickets: [
        { id: 'tk1', number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH' },
        { id: 'tk2', number: 'IBU-9', subject: null, excerpt: 'Tampoco exporta', priority: 'NORMAL' },
      ],
    });
  const rows = (wrapper: ReturnType<typeof mount>) => wrapper.findAll('[data-linked-ticket]');

  beforeEach(() => {
    route.params = { id: 'e1' };
    route.path = '/escalations/e1';
    toasts.value = [];
  });

  it('lists every linked ticket, marks the origin one, and offers the help desk to unlink only the others', async () => {
    me.value = helpDesk;
    answers['GET /api/escalations/e1'] = linked;
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(rows(wrapper).map((row) => row.attributes('data-linked-ticket'))).toEqual(['tk1', 'tk2']);
    expect(rows(wrapper)[0]?.get('[data-part="origin"]').text()).toBe(es.escalations.detail.origin);
    expect(rows(wrapper)[1]?.find('[data-part="origin"]').exists()).toBe(false);
    expect(rows(wrapper)[0]?.find('[data-part="unlink"]').exists()).toBe(false);
    expect(rows(wrapper)[1]?.get('[data-part="unlink"]').attributes('aria-label')).toBe('Desvincular el ticket IBU-9');
    wrapper.unmount();
  });

  it('offers no unlink to the target team, nor once the escalation is closed', async () => {
    answers['GET /api/escalations/e1'] = linked;
    const specialists = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(specialists.find('[data-part="unlink"]').exists()).toBe(false);
    specialists.unmount();
    me.value = helpDesk;
    answers['GET /api/escalations/e1'] = () => ({ ...linked(), state: 'RESOLVED' });
    const closed = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(closed.find('[data-part="unlink"]').exists()).toBe(false);
    closed.unmount();
  });

  it('unlinks a ticket after the help desk confirms, says so and reads the escalation again', async () => {
    me.value = helpDesk;
    answers['GET /api/escalations/e1'] = linked;
    answers['DELETE /api/escalations/e1/tickets/tk2'] = () => ({ escalationId: 'e1', ticketId: 'tk2', unlinked: true });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    await rows(wrapper)[1]!.get('[data-part="unlink"]').trigger('click');
    expect(wrapper.get('dialog').text()).toContain('IBU-9');
    expect(calls.filter((call) => call.method === 'DELETE')).toEqual([]);
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.filter((call) => call.method === 'DELETE')).toEqual([{ url: '/api/escalations/e1/tickets/tk2', method: 'DELETE' }]);
    expect(calls.filter((call) => call.url === '/api/escalations/e1')).toHaveLength(2);
    expect(wrapper.find('dialog').exists()).toBe(false);
    expect(toasts.value.map((toast) => toast.message)).toContain(es.escalations.toast.unlinked);
    wrapper.unmount();
  });

  it('keeps the dialog open with why when the API refuses the unlink', async () => {
    me.value = helpDesk;
    answers['GET /api/escalations/e1'] = linked;
    answers['DELETE /api/escalations/e1/tickets/tk2'] = () => Promise.reject(Object.assign(new Error('origin'), { data: { data: { code: 'TICKET_NOT_UNLINKABLE', reason: 'ORIGIN' } } }));
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    await rows(wrapper)[1]!.get('[data-part="unlink"]').trigger('click');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('dialog [data-part="link-error"]').text()).toBe(es.escalations.unlink.origin);
    wrapper.unmount();
  });
});

describe('«Responder a todos los tickets» (ADR-0076 §8)', () => {
  beforeEach(() => {
    route.params = { id: 'e1' };
    route.path = '/escalations/e1';
  });
  const open = () => escalation({ originTicketId: 'tk1', ticketIds: ['tk1'], tickets: [{ id: 'tk1', number: 'IBU-7', subject: 'Exportar obras', excerpt: 'x', priority: 'HIGH', statusCategory: 'OPEN', discarded: false }] });

  it('is offered to the help desk that owns the tickets, also once the escalation is closed, and opens the common reply of the escalation', async () => {
    me.value = helpDesk;
    answers['GET /api/escalations/e1'] = () => ({ ...open(), state: 'RESOLVED' });
    answers['GET /api/products/p/reply-settings'] = () => ({ signature: null, undoWindowSeconds: 10 });
    const wrapper = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    const action = wrapper.get('[data-part="reply-all"]');
    expect(action.text()).toBe(es.escalations.detail.replyAll);
    await action.trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog').text()).toContain(es.tickets.commonReply.escalation.title);
    expect(wrapper.find('dialog [data-recipient="tk1"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('is offered to nobody else', async () => {
    answers['GET /api/escalations/e1'] = open;
    const specialists = mount(EscalationPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    expect(specialists.find('[data-part="reply-all"]').exists()).toBe(false);
    specialists.unmount();
  });
});
