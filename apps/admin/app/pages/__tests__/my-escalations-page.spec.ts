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
import { usePanelTasu } from '../../composables/usePanelTasu';

/**
 * «Mis derivaciones» (ADR-0056 §5, ADR-0062 §5, ADR-0161), mounted outside Nuxt: the escalations of the help desk's tickets, every one by default, those of the tickets assigned to the agent or those the agent
 * opened, by state, as the API orders them (waiting for information first). Each row opens its ticket with the escalations in view.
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
let counted: unknown[];
let directoryReads: string[];
let answer: () => unknown;
let replace: ReturnType<typeof vi.fn>;

beforeEach(() => {
  route = reactive({ query: {}, path: '/my-escalations' });
  me = ref<AgentMe | undefined>(helpDesk);
  calls = [];
  counted = [];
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
    if (url === '/api/me/escalations/state-counts') {
      counted.push(options?.query);
      return Promise.resolve({ counts: [] });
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
    useWorkspace: () => ({ agent: me, productId: ref('p'), productList: ref([{ id: 'p', name: 'Portal de obras' }]) }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true) }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
  usePanelTasu().wear('general');
});

const stubs = { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } };
const mountPage = () => mount(MyEscalationsPage, { attachTo: document.body, global: { stubs } });

describe('«Mis derivaciones»', () => {
  it('is a work view: the title, the sentence that says it spans every product and the head of the inbox', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="queue-head"] h1').text()).toBe(es.escalations.mine.title);
    expect(wrapper.get('[data-part="queue-head"] [data-part="queue-note"]').text()).toBe(es.escalations.mine.context);
    expect(wrapper.find('[data-part="queue-head"] #filter-sort').exists()).toBe(true);
    expect(wrapper.find('section.cfg').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens on the open ones of every ticket of the help desk, as the API orders them, each opening its ticket at its escalations', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(calls).toEqual([{ url: '/api/me/escalations', query: { state: 'open' } }]);
    expect(wrapper.findAll('[data-mine]').map((button) => button.attributes('aria-pressed'))).toEqual(['false', 'false']);
    const rows = wrapper.findAll('[data-escalation-id]');
    expect(rows.map((found) => found.attributes('data-escalation-id'))).toEqual(['e1', 'e2']);
    const first = rows[0];
    expect(first?.get('[data-part="number"]').text()).toBe('IBU-7');
    expect(first?.get('[data-part="number"]').attributes('href')).toBe('/inbox/tk-e1#escalations');
    expect(first?.get('[data-part="subject"]').text()).toBe('Exportar obras');
    expect(first?.find('[data-part="excerpt"]').exists()).toBe(false); // only a ticket with no subject says how its message starts
    expect(rows[1]?.find('[data-part="subject"]').exists()).toBe(false);
    expect(rows[1]?.get('[data-part="excerpt"]').text()).toBe('Hola');
    expect(first?.get('[data-part="team"]').text()).toBe('Tecnología');
    expect(first?.get('[data-part="product"]').text()).toBe('Portal de obras');
    expect(first?.get('[data-part="escalation-state"]').text()).toBe(es.escalations.state.AWAITING_INFORMATION);
    expect(first?.find('[data-part="take"]').exists()).toBe(false); // the help desk waits for the team: it takes nothing
    expect(wrapper.get('table').attributes('aria-label')).toBe(es.escalations.mine.title);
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
    const badge = wrapper.get('[data-escalation-id="e1"] .row__clock [data-part="sla-badge"]');
    expect(badge.get('[data-part="sla-text"]').text()).toBe('Vence en 40 min');
    expect(badge.attributes('data-tone')).toBe('atRisk');
    expect(badge.get('.sr-only').text()).toBe(`${es.tickets.sla.clock.take}, en riesgo:`);
    expect(wrapper.find('[data-escalation-id="e2"] [data-part="sla-badge"]').exists()).toBe(false);
    wrapper.unmount();
  });

  // ADR-0161 §4: the views of ADR-0062 as two filters that exclude each other; without either, every ticket.
  it('lists those of the tickets assigned to the agent or those the agent opened, which the address keeps with the tab', async () => {
    route.query = { state: 'PENDING' };
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-mine="assigned"]').trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/my-escalations', query: { state: 'PENDING', scope: 'assigned' } });
    expect(calls.at(-1)).toEqual({ url: '/api/me/escalations', query: { state: 'PENDING', scope: 'assigned' } });
    expect(counted.at(-1)).toMatchObject({ scope: 'assigned' });
    await wrapper.get('[data-mine="opened"]').trigger('click');
    await flushPromises();
    expect(calls.at(-1)).toEqual({ url: '/api/me/escalations', query: { state: 'PENDING', scope: 'opened' } });
    await wrapper.get('[data-mine="opened"]').trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/my-escalations', query: { state: 'PENDING' } });
    wrapper.unmount();
  });

  it.each([
    ['an old address of every ticket of the team', { scope: 'team' }, { state: 'open' }],
    ['a view that is not one', { scope: 'everyone' }, { state: 'open' }],
    ['the closed ones of a view', { scope: 'assigned', state: 'closed' }, { scope: 'assigned', state: 'closed' }],
    ['every state, which no tab says', { state: 'all' }, { state: 'open' }],
    ['a state that is not one', { scope: 'opened', state: 'solved' }, { scope: 'opened', state: 'open' }],
    ['the filters of the queue of a team', { teamId: 'tech', assignee: 'me' }, { state: 'open' }],
  ])('reads %s, or the default it falls back to', async (_, query, asked) => {
    route.query = query;
    const wrapper = mountPage();
    await flushPromises();
    expect(calls).toEqual([{ url: '/api/me/escalations', query: asked }]);
    wrapper.unmount();
  });

  it('says why the open ones are in that order, and offers the others from there', async () => {
    const wrapper = mountPage();
    await flushPromises();
    const select = wrapper.get('#filter-sort');
    expect((select.element as HTMLSelectElement).selectedOptions[0]?.textContent).toBe(es.escalations.sort.awaiting);
    expect(wrapper.findAll('th[aria-sort]').map((th) => th.attributes('aria-sort')).filter((sort) => sort !== 'none')).toEqual([]); // no column has that order
    await wrapper.get('th.col-team button').trigger('click');
    await flushPromises();
    expect(calls.at(-1)?.query).toEqual({ state: 'open', sort: 'team', direction: 'asc' });
    wrapper.unmount();
  });

  it('shows no head and no sentence while the directory loads', async () => {
    Object.assign(globalThis, { useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(false) }) });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="queue-tools"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="queue-note"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says how long ago a closed one closed, and orders them by it', async () => {
    route.query = { state: 'RESOLVED' };
    answer = () => ({ items: [{ ...row('e1', 'RESOLVED', '2026-10-01T12:00:00.000Z'), closedAt: '2026-10-12T12:00:00.000Z' }], nextCursor: null, tickets: {} });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-escalation-id="e1"] .row__state').text()).toContain(es.escalations.row.closed.replace('{ago}', 'hace 2 d'));
    expect((wrapper.get('#filter-sort').element as HTMLSelectElement).selectedOptions[0]?.textContent).toBe(es.escalations.sort.closed);
    wrapper.unmount();
  });

  it('says when nothing is open, and when the view has none of a state', async () => {
    answer = () => ({ items: [], nextCursor: null, tickets: {} });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.escalations.empty.mine.title);
    route.query = { scope: 'opened', state: 'closed' };
    await flushPromises();
    expect(wrapper.text()).toContain(es.escalations.empty.filtered.title);
    wrapper.unmount();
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

  it('lets Tasu add its line when nothing is open or nothing matches, never when the agent may not use the page (ADR-0190)', async () => {
    usePanelTasu().wear('construction');
    const says = es.tasu.construction.says;
    answer = () => ({ items: [], nextCursor: null, tickets: {} });
    const wrapper = mountPage();
    await flushPromises();
    expect(Object.values(says.allClear)).toContain(wrapper.get('[data-part="tasu-line"]').text());
    route.query = { scope: 'opened', state: 'closed' };
    await flushPromises();
    expect(wrapper.get('[data-part="tasu-line"]').text()).toBe(says.noResults.first);
    wrapper.unmount();
    me.value = specialist;
    const refused = mountPage();
    await flushPromises();
    expect(refused.find('[data-part="tasu-line"]').exists()).toBe(false);
    refused.unmount();
  });
});
