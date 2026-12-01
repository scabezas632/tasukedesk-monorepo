// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import type { AgentMe } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import { createLookup } from '../../utils/directory';
import type { Directory } from '../../utils/directory';
import { helpDesk, specialist } from '../../components/escalations/__tests__/fixtures';
import MyEscalationsPage from '../my-escalations.vue';

/**
 * «Mis derivaciones» (ADR-0056 §5, ADR-0062 §5), mounted outside Nuxt: the escalations of the help desk's tickets in three views, every ticket by default, the assigned ones, or those
 * the agent opened (open or closed), as the API orders them (waiting for information first). Each row opens its ticket with the escalations in view.
 */
const directory: Directory = {
  defaultNewStatusId: '',
  statuses: [],
  topics: [],
  teams: [
    { id: 'desk', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: [], productId: 'p' },
    { id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: [], productId: 'p' },
  ],
  agents: [],
  companies: [],
};
/** The directory of another product the help desk works in: «Mis derivaciones» spans products, and names each team from its own product's directory. */
const otherDirectory: Directory = {
  defaultNewStatusId: '',
  statuses: [],
  topics: [],
  teams: [{ id: 'billing', name: 'Facturación', level: 2, helpDesk: false, memberIds: [], productId: 'q' }],
  agents: [],
  companies: [],
};
const NOW = Date.parse('2026-10-14T12:00:00.000Z');
const row = (id: string, state: string, openedAt: string) => ({ id, ticketIds: [`tk-${id}`], state, teamId: 'tech', level: 2, redirectCount: 0, takerId: null, productId: 'p', ownerTeamId: 'desk', openedAt, legStartedAt: openedAt });

let route: { query: Record<string, string>; path: string };
let me: ReturnType<typeof ref<AgentMe | undefined>>;
let calls: Array<{ url: string; query?: unknown }>;
let directoryReads: string[];
let answer: () => unknown;
let replace: ReturnType<typeof vi.fn>;

beforeEach(() => {
  route = reactive({ query: {}, path: '/my-escalations' });
  me = ref<AgentMe | undefined>(helpDesk);
  calls = [];
  directoryReads = [];
  answer = () => ({
    items: [row('e1', 'AWAITING_INFORMATION', '2026-10-14T09:00:00.000Z'), row('e2', 'PENDING', '2026-10-12T12:00:00.000Z')],
    nextCursor: null,
    tickets: { 'tk-e1': { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH' }, 'tk-e2': { number: 'IBU-9', subject: null, excerpt: 'Hola', priority: 'NORMAL' } },
  });
  replace = vi.fn((to: { query: Record<string, string> }) => {
    route.query = to.query;
    return Promise.resolve();
  });
  const api = vi.fn((url: string, options?: { query?: unknown }) => {
    if (url.startsWith('/api/products/')) {
      directoryReads.push(url);
      return Promise.resolve(url === '/api/products/q/directory' ? otherDirectory : url === '/api/products/p/directory' ? directory : Promise.reject(new Error('forbidden')));
    }
    calls.push({ url, ...(options?.query === undefined ? {} : { query: options.query }) });
    return Promise.resolve().then(answer);
  });
  Object.assign(globalThis, {
    useRoute: () => route,
    useRouter: () => ({ replace }),
    useApi: () => api,
    useHead: () => undefined,
    usePolling: () => undefined,
    useNow: () => ref(NOW),
    useWorkspace: () => ({ agent: me, productId: ref('p') }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true) }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const stubs = { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } };
const mountPage = () => mount(MyEscalationsPage, { attachTo: document.body, global: { stubs } });

describe('«Mis derivaciones»', () => {
  it('is a work view: the title, the sentence on the order and the filters in the head of the queue, with no configuration frame', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="queue-head"] h1').text()).toBe(es.escalations.mine.title);
    expect(wrapper.get('[data-part="queue-head"] [data-part="queue-note"]').text()).toBe(`${es.escalations.mine.context} · ${es.escalations.mine.order}`);
    expect(wrapper.find('[data-part="queue-head"] #my-escalations-scope').exists()).toBe(true);
    expect(wrapper.find('section.cfg').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens on every ticket of the help desk, as the API orders them, each opening its ticket at its escalations', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(calls).toEqual([{ url: '/api/me/escalations', query: {} }]);
    expect((wrapper.get('#my-escalations-scope').element as HTMLSelectElement).value).toBe('all');
    expect((wrapper.get('#my-escalations-state').element as HTMLSelectElement).value).toBe(''); // «Todos»: ADR-0129 §2, the state filter is for the three views and does not filter by default
    const rows = wrapper.findAll('[data-escalation-id]');
    expect(rows.map((found) => found.attributes('data-escalation-id'))).toEqual(['e1', 'e2']);
    const first = rows[0];
    expect(first?.get('[data-part="number"]').text()).toBe('IBU-7');
    expect(first?.get('[data-part="number"]').attributes('href')).toBe('/inbox/tk-e1#escalations');
    expect(first?.get('[data-part="subject"]').text()).toBe('Exportar obras');
    expect(first?.get('[data-part="excerpt"]').text()).toBe('No puedo exportar');
    expect(first?.get('[data-part="code"]').text()).toBe(es.tickets.tape.code.HIGH);
    expect(first?.get('[data-part="team"]').text()).toBe('Tecnología');
    expect(rows[1]?.find('[data-part="subject"]').exists()).toBe(false);
    expect(rows[1]?.get('[data-part="excerpt"]').text()).toBe('Hola');
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual([
      es.escalations.queue.table.priority,
      es.escalations.queue.table.summary,
      es.escalations.mine.columns.team,
      es.escalations.mine.columns.state,
      es.escalations.mine.columns.age,
    ]);
    expect(first?.get('[data-part="escalation-state"]').text()).toBe(es.escalations.state.AWAITING_INFORMATION);
    expect(first?.get('[data-part="age"]').text()).toBe('3 h');
    expect(rows[1]?.get('[data-part="age"]').text()).toBe('2 d');
    wrapper.unmount();
  });

  it('names the target team of each escalation from the directory of its own product, a dash for one it cannot read', async () => {
    answer = () => ({
      items: [{ ...row('e1', 'PENDING', '2026-10-14T09:00:00.000Z'), productId: 'q', teamId: 'billing' }, { ...row('e2', 'PENDING', '2026-10-14T09:00:00.000Z'), productId: 'r', teamId: 'ops' }],
      nextCursor: null,
      tickets: {},
    });
    const wrapper = mountPage();
    await flushPromises();
    expect(directoryReads.sort()).toEqual(['/api/products/q/directory', '/api/products/r/directory']);
    expect(wrapper.get('[data-escalation-id="e1"] [data-part="team"]').text()).toBe('Facturación');
    expect(wrapper.get('[data-escalation-id="e2"] [data-part="team"]').text()).toBe('—');
    wrapper.unmount();
  });

  // ADR-0058 §6: the level clocks of each escalation, by the rule of the ticket badge; a row without clocks shows none.
  it('shows how each escalation stands against its level target, the clock to take it first', async () => {
    const take = { state: 'RUNNING', standing: 'AT_RISK', dueAt: '2026-10-14T12:40:00.000Z' };
    const resolve = { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T12:00:00.000Z' };
    answer = () => ({
      items: [{ ...row('e1', 'PENDING', '2026-10-14T09:00:00.000Z'), sla: { take, resolve } }, { ...row('e2', 'PENDING', '2026-10-12T12:00:00.000Z'), sla: null }],
      nextCursor: null,
      tickets: { 'tk-e1': { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH' }, 'tk-e2': { number: 'IBU-9', subject: null, excerpt: 'Hola', priority: 'NORMAL' } },
    });
    const wrapper = mountPage();
    await flushPromises();
    const badge = wrapper.get('[data-escalation-id="e1"] .row__state [data-part="sla-badge"]'); // next to the state, not in the summary
    expect(badge.get('[data-part="sla-text"]').text()).toBe('En riesgo · vence en 40 min');
    expect(badge.get('.sr-only').text()).toBe(`${es.tickets.sla.clock.take}:`);
    expect(wrapper.find('[data-escalation-id="e2"] [data-part="sla-badge"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['assigned', { scope: 'assigned' }],
    ['opened', { scope: 'opened' }],
    ['all', {}],
  ])('lists the view %s, which the address keeps without its default', async (view, query) => {
    route.query = { scope: 'assigned' };
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('#my-escalations-scope').setValue(view);
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/my-escalations', query });
    expect(calls.at(-1)).toEqual({ url: '/api/me/escalations', query });
    wrapper.unmount();
  });

  // ADR-0129 §2: «Todos» is the default and is not written in the address; «Abiertas» and «Cerradas» are for the three views.
  it('chooses all, open or closed escalations in every view, and the address keeps the state without its default', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('#my-escalations-state').findAll('option').map((option) => option.text())).toEqual([es.escalations.mine.states.all, es.escalations.mine.states.open, es.escalations.mine.states.closed]);
    await wrapper.get('#my-escalations-state').setValue('closed');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/my-escalations', query: { state: 'closed' } });
    expect(calls.at(-1)).toEqual({ url: '/api/me/escalations', query: { state: 'closed' } });
    await wrapper.get('#my-escalations-state').setValue('open');
    await flushPromises();
    expect(calls.at(-1)).toEqual({ url: '/api/me/escalations', query: { state: 'open' } });
    await wrapper.get('#my-escalations-state').setValue('');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/my-escalations', query: {} });
    expect(calls.at(-1)).toEqual({ url: '/api/me/escalations', query: {} });
    // The state stays when the view changes.
    await wrapper.get('#my-escalations-state').setValue('closed');
    await wrapper.get('#my-escalations-scope').setValue('assigned');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/my-escalations', query: { scope: 'assigned', state: 'closed' } });
    expect(calls.at(-1)).toEqual({ url: '/api/me/escalations', query: { scope: 'assigned', state: 'closed' } });
    wrapper.unmount();
  });

  it.each([
    ['an old address of every ticket of the team', { scope: 'team' }, {}, 'all'],
    ['a view that is not one', { scope: 'everyone' }, {}, 'all'],
    ['a state in any view', { scope: 'assigned', state: 'closed' }, { scope: 'assigned', state: 'closed' }, 'assigned'],
    ['the default state spelled out', { state: 'all' }, {}, 'all'],
    ['a state that is not one', { scope: 'opened', state: 'solved' }, { scope: 'opened' }, 'opened'],
  ])('reads %s as the default it falls back to', async (_, query, asked, view) => {
    route.query = query;
    const wrapper = mountPage();
    await flushPromises();
    expect(calls).toEqual([{ url: '/api/me/escalations', query: asked }]);
    expect((wrapper.get('#my-escalations-scope').element as HTMLSelectElement).value).toBe(view);
    wrapper.unmount();
  });

  // ADR-0062 §5: in the closed ones, the age gives way to when each one closed.
  it('does not state the order of the open ones over the closed ones, which go most recent first (ADR-0062 §2), and still says they span every product', async () => {
    route.query = { scope: 'opened', state: 'closed' };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="queue-note"]').text()).toBe(es.escalations.mine.context);
    wrapper.unmount();
  });

  it('shows the sentence under the condition of the filters: not while the directory loads', async () => {
    Object.assign(globalThis, { useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(false) }) });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="queue-tools"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="queue-note"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows when each closed escalation closed instead of its age', async () => {
    route.query = { scope: 'opened', state: 'closed' };
    answer = () => ({
      items: [{ ...row('e1', 'RESOLVED', '2026-10-01T12:00:00.000Z'), closedAt: '2026-10-13T12:00:00.000Z' }, { ...row('e2', 'RETURNED', '2026-09-20T12:00:00.000Z'), closedAt: '2026-10-02T12:00:00.000Z' }],
      nextCursor: null,
      tickets: { 'tk-e1': { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH' }, 'tk-e2': { number: 'IBU-9', subject: null, excerpt: 'Hola', priority: 'NORMAL' } },
    });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.findAll('th').map((th) => th.text())).toContain(es.escalations.mine.columns.closed);
    expect(wrapper.findAll('th').map((th) => th.text())).not.toContain(es.escalations.mine.columns.age);
    expect(wrapper.get('[data-escalation-id="e1"] [data-part="age"]').text()).toBe(es.escalations.mine.closedOn.replace('{date}', '13 oct 2026'));
    expect(wrapper.get('[data-escalation-id="e2"] [data-part="escalation-state"]').text()).toBe(es.escalations.state.RETURNED);
    wrapper.unmount();
  });

  it('says when none of the escalations the agent opened is closed', async () => {
    route.query = { scope: 'opened', state: 'closed' };
    answer = () => ({ items: [], nextCursor: null, tickets: {} });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.escalations.mine.emptyClosed.title);
    wrapper.unmount();
  });

  it('says when nothing is open, and when there is nothing at all', async () => {
    answer = () => ({ items: [], nextCursor: null, tickets: {} });
    route.query = { state: 'open' };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.escalations.mine.empty.title);
    wrapper.unmount();
    route.query = {};
    const all = mountPage();
    await flushPromises();
    expect(all.text()).toContain(es.escalations.mine.emptyAll.title);
    all.unmount();
  });

  it('asks for nothing and says why when the agent is in no help desk team', async () => {
    me.value = specialist;
    const wrapper = mountPage();
    await flushPromises();
    expect(calls).toEqual([]);
    expect(wrapper.text()).toContain(es.escalations.mine.noHelpDesk.title);
    expect(wrapper.find('[data-part="queue-note"]').exists()).toBe(false); // nothing to order, and the sentence would sit above the empty state
    wrapper.unmount();
  });
});
