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
 * «Mis derivaciones» (ADR-0056 §5), mounted outside Nuxt: the open escalations of the help desk's tickets, assigned ones by default or every one of the team, as the API orders them
 * (waiting for information first). Each row opens its ticket with the escalations in view.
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
const NOW = Date.parse('2026-10-14T12:00:00.000Z');
const row = (id: string, state: string, openedAt: string) => ({ id, ticketIds: [`tk-${id}`], state, teamId: 'tech', level: 2, redirectCount: 0, takerId: null, productId: 'p', ownerTeamId: 'desk', openedAt, legStartedAt: openedAt });

let route: { query: Record<string, string>; path: string };
let me: ReturnType<typeof ref<AgentMe | undefined>>;
let calls: Array<{ url: string; query?: unknown }>;
let answer: () => unknown;
let replace: ReturnType<typeof vi.fn>;

beforeEach(() => {
  route = reactive({ query: {}, path: '/my-escalations' });
  me = ref<AgentMe | undefined>(helpDesk);
  calls = [];
  answer = () => ({
    items: [row('e1', 'AWAITING_INFORMATION', '2026-10-14T09:00:00.000Z'), row('e2', 'PENDING', '2026-10-12T12:00:00.000Z')],
    nextCursor: null,
    tickets: { 'tk-e1': { number: 'IBU-7', subject: 'Exportar obras', priority: 'HIGH' }, 'tk-e2': { number: 'IBU-9', subject: null, priority: 'NORMAL' } },
  });
  replace = vi.fn((to: { query: Record<string, string> }) => {
    route.query = to.query;
    return Promise.resolve();
  });
  const api = vi.fn((url: string, options?: { query?: unknown }) => {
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
  it('lists the open escalations of the tickets assigned to the agent, as the API orders them, each opening its ticket at its escalations', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(calls).toEqual([{ url: '/api/me/escalations', query: {} }]);
    const rows = wrapper.findAll('[data-escalation-id]');
    expect(rows.map((found) => found.attributes('data-escalation-id'))).toEqual(['e1', 'e2']);
    const first = rows[0];
    expect(first?.get('[data-part="number"]').text()).toBe('IBU-7');
    expect(first?.get('[data-part="number"]').attributes('href')).toBe('/inbox/tk-e1#escalations');
    expect(first?.get('[data-part="subject"]').text()).toBe('Exportar obras');
    expect(first?.get('[data-part="team"]').text()).toBe('Tecnología');
    expect(first?.get('[data-part="escalation-state"]').text()).toBe(es.escalations.state.AWAITING_INFORMATION);
    expect(first?.get('[data-part="age"]').text()).toBe('3 h');
    expect(rows[1]?.get('[data-part="age"]').text()).toBe('2 d');
    wrapper.unmount();
  });

  // ADR-0058 §6: the level clocks of each escalation, by the rule of the ticket badge; a row without clocks shows none.
  it('shows how each escalation stands against its level target, the clock to take it first', async () => {
    const take = { state: 'RUNNING', standing: 'AT_RISK', dueAt: '2026-10-14T12:40:00.000Z' };
    const resolve = { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T12:00:00.000Z' };
    answer = () => ({
      items: [{ ...row('e1', 'PENDING', '2026-10-14T09:00:00.000Z'), sla: { take, resolve } }, { ...row('e2', 'PENDING', '2026-10-12T12:00:00.000Z'), sla: null }],
      nextCursor: null,
      tickets: { 'tk-e1': { number: 'IBU-7', subject: 'Exportar obras', priority: 'HIGH' }, 'tk-e2': { number: 'IBU-9', subject: null, priority: 'NORMAL' } },
    });
    const wrapper = mountPage();
    await flushPromises();
    const badge = wrapper.get('[data-escalation-id="e1"] [data-part="sla-badge"]');
    expect(badge.get('[data-part="sla-text"]').text()).toBe('En riesgo · vence en 40 min');
    expect(badge.get('.sr-only').text()).toBe(`${es.tickets.sla.clock.take}:`);
    expect(wrapper.find('[data-escalation-id="e2"] [data-part="sla-badge"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lists every ticket of the agent\'s help desk teams with the filter, which the address keeps', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('#my-escalations-scope').setValue('team');
    await flushPromises();
    expect(replace).toHaveBeenLastCalledWith({ path: '/my-escalations', query: { scope: 'team' } });
    expect(calls.at(-1)).toEqual({ url: '/api/me/escalations', query: { scope: 'team' } });
    wrapper.unmount();
  });

  it('says when nothing is open', async () => {
    answer = () => ({ items: [], nextCursor: null, tickets: {} });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.escalations.mine.empty.title);
    wrapper.unmount();
  });

  it('asks for nothing and says why when the agent is in no help desk team', async () => {
    me.value = specialist;
    const wrapper = mountPage();
    await flushPromises();
    expect(calls).toEqual([]);
    expect(wrapper.text()).toContain(es.escalations.mine.noHelpDesk.title);
    wrapper.unmount();
  });
});
