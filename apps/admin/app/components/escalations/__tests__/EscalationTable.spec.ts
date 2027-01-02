// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EscalationSummary } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import { createEscalationMoves } from '../../../utils/escalation-moves';
import type { QueueTicket } from '../../../utils/escalations';
import type { OrderHead } from '../../../utils/column-order';
import { helpDesk, specialist } from './fixtures';
import EscalationTable from '../EscalationTable.vue';

afterEach(() => {
  document.body.innerHTML = '';
});

const NOW = Date.parse('2026-10-15T12:00:00.000Z');
const lookup = createLookup({
  defaultNewStatusId: '',
  statuses: [],
  topics: [
    { id: 't-billing', name: 'Facturación', parentTopicId: null, depth: 1, archived: false, productId: 'p' },
    { id: 't-charges', name: 'Cobros', parentTopicId: 't-billing', depth: 2, archived: false, productId: 'p' },
  ],
  teams: [{ id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: [], productId: 'p' }],
  agents: [{ id: 'tomas', displayName: 'Tomás Técnico', active: true }],
  companies: [],
  tags: [
    { id: 'g-vip', name: 'VIP', color: null, archived: false, productId: 'p' },
    { id: 'g-urgent', name: 'Urgente', color: null, archived: false, productId: 'p' },
  ],
});
const summary = (id: string, overrides: Partial<EscalationSummary> = {}): EscalationSummary => ({
  id,
  ticketIds: ['tk1'],
  tickets: [],
  state: 'PENDING',
  teamId: 'tech',
  level: 2,
  redirectCount: 0,
  takerId: null,
  productId: 'p',
  ownerTeamId: 'desk',
  openedAt: '2026-10-13T10:00:00.000Z',
  legStartedAt: '2026-10-15T09:00:00.000Z',
  ...overrides,
});
const tickets: Record<string, QueueTicket | null> = {
  tk1: { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar desde ayer', priority: 'HIGH', topicId: 't-charges', tagIds: ['g-vip', 'g-urgent'] },
  tk2: { number: 'IBU-8', subject: null, excerpt: 'Tampoco me deja', priority: 'LOW' },
  tk3: null,
};
const sla = { take: { state: 'RUNNING', standing: 'BREACHED', dueAt: '2026-10-15T11:30:00.000Z', breachedAt: '2026-10-15T11:30:00.000Z' }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-16T12:00:00.000Z' } } as const;
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const api = vi.fn(() => Promise.resolve({}));
const movesOf = () => createEscalationMoves({ api, refresh: () => Promise.resolve() });
const table = (items: EscalationSummary[], props: Record<string, unknown> = {}, slots: Record<string, string> = {}) =>
  mount(EscalationTable, { props: { items, tickets, lookup, now: NOW, variant: 'queue', moves: movesOf(), me: specialist, ...props }, slots, global: { stubs: { NuxtLink } }, attachTo: document.body });
const rowOf = (item: EscalationSummary, props: Record<string, unknown> = {}) => table([item], props).get(`[data-escalation-id="${item.id}"]`);
const words = es.escalations.table;

// ADR-0161 §2: one fact per column, the same on both screens.
describe('the table of escalations', () => {
  it('is a table with a name and a column per fact', () => {
    const wrapper = table([summary('e1'), summary('e2')]);
    expect(wrapper.get('table').attributes('aria-label')).toBe(words.label);
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual([words.priority, words.ticket, words.sla, words.state, words.team, words.holder, words.actions]);
    expect(wrapper.findAll('tbody tr').map((row) => row.attributes('data-escalation-id'))).toEqual(['e1', 'e2']);
    expect(table([], { variant: 'mine' }).findAll('thead th').map((th) => th.text())).toContain(words.targetTeam);
  });

  it('says that the data of the customer are frozen in the place of the subject, and offers to take nothing (ADR-0191 §5)', () => {
    const frozen = { frozenAt: '2026-10-14T10:00:00.000Z', contentWithheld: true } as const;
    const item = summary('e1', { tickets: [{ id: 'tk1', number: 'IBU-7', subject: null, excerpt: '', priority: 'HIGH', ...frozen }] });
    const row = rowOf(item, { tickets: { tk1: { number: 'IBU-7', subject: null, excerpt: '', priority: 'HIGH', ...frozen } } });
    expect(row.get('[data-part="excerpt"]').text()).toBe('Datos congelados');
    expect(row.find('[data-part="take"]').exists()).toBe(false);
  });

  it('leads with the priority, and with the subject over the number that opens the escalation', () => {
    const row = rowOf(summary('e1'));
    expect(row.get('.row__tape [data-part="code"]').text()).toBe(es.tickets.tape.code.HIGH);
    expect(row.get('[data-part="wait"]').text()).toBe('3h'); // shown on a phone only
    expect(row.get('[data-part="number"]').text()).toBe('IBU-7');
    expect(row.get('[data-part="number"]').attributes('href')).toBe('/escalations/e1');
    expect(row.get('[data-part="subject"]').text()).toBe('Exportar obras');
    expect(row.find('[data-part="excerpt"]').exists()).toBe(false);
  });

  it('opens the ticket at its escalations from «Mis derivaciones»', () => {
    expect(rowOf(summary('e1'), { variant: 'mine' }).get('[data-part="number"]').attributes('href')).toBe('/inbox/tk1#escalations');
  });

  it('counts the other tickets of an escalation about several, and shows the message only in the place of a subject', () => {
    const row = rowOf(summary('e1', { ticketIds: ['tk2', 'tk1', 'tk3'] }));
    expect(row.get('[data-part="number"]').text()).toBe('IBU-8');
    expect(row.get('[data-part="more"] [aria-hidden]').text()).toBe('+2');
    expect(row.get('[data-part="more"] .sr-only').text()).toBe(words.more.split(' | ')[1]!.replace('{n}', '2'));
    expect(row.get('[data-part="excerpt"]').text()).toBe('Tampoco me deja');
    expect(rowOf(summary('e2')).find('[data-part="more"]').exists()).toBe(false);
  });

  it('lists an escalation whose ticket the API does not name, without a tape', () => {
    const row = rowOf(summary('e1', { ticketIds: ['tk3'] }));
    expect(row.get('[data-part="number"]').text()).toBe(es.escalations.queue.unknownTicket);
    expect(row.find('[data-part="code"]').exists()).toBe(false);
  });

  it('says under the subject the topic path and the first tag of the ticket (ADR-0155), and the product in «Mis derivaciones»', () => {
    const about = rowOf(summary('e1')).get('.ticket__about');
    expect(about.get('[data-part="topic"]').attributes('title')).toBe(['Facturación', 'Cobros'].join(es.common.pathSeparator));
    expect(about.get('[data-part="topic"] .sr-only').text()).toBe(es.escalations.queue.topic);
    expect(about.findAll('[data-part="tag"]').map((tag) => tag.text())).toEqual(['VIP']);
    expect(about.get('[data-part="tags-rest"]').text()).toContain('+1');
    expect(about.find('[data-part="product"]').exists()).toBe(false);
    expect(rowOf(summary('e1'), { variant: 'mine', productName: () => 'Portal de obras' }).get('[data-part="product"]').text()).toBe('Portal de obras');
    expect(rowOf(summary('e2', { ticketIds: ['tk2'] })).find('.ticket__about').exists()).toBe(false);
  });

  it('shows a dash for a topic its directory cannot name', () => {
    const row = rowOf(summary('e1'), { tickets: { tk1: { ...tickets.tk1!, topicId: 't-gone' } } });
    expect(row.get('[data-part="topic"]').attributes('title')).toBe('—');
  });

  it('shows the clock that asks for something and which one it is, in a column of its own', () => {
    const row = rowOf(summary('e1', { sla }));
    expect(row.get('.row__clock [data-part="sla-badge"]').attributes('data-tone')).toBe('breached');
    expect(row.get('.row__clock [data-part="sla-text"]').text()).toBe('Vencido hace 30 min');
    expect(row.get('.row__clock [data-part="sla-clock"]').text()).toBe(es.tickets.sla.clock.take);
    expect(rowOf(summary('e2')).find('[data-part="sla-badge"]').exists()).toBe(false);
  });

  it('says the state with how long ago it opened, or closed', () => {
    const open = rowOf(summary('e1')).get('.row__state');
    expect(open.get('[data-part="escalation-state"]').text()).toBe(es.escalations.state.PENDING);
    expect(open.get('[data-part="age"]').text()).toBe('Abierta hace 2 d');
    expect(open.get('[data-part="age"]').attributes('datetime')).toBe('2026-10-13T10:00:00.000Z');
    const closed = rowOf(summary('e2', { state: 'RESOLVED', closedAt: '2026-10-15T09:00:00.000Z' })).get('.row__state');
    expect(closed.get('[data-part="age"]').text()).toBe('Cerrada hace 3 h');
    expect(closed.get('[data-part="age"]').attributes('datetime')).toBe('2026-10-15T09:00:00.000Z');
  });

  it('names the team and its level from the directory of the product of each row, a dash when none knows it', () => {
    const other = createLookup({ defaultNewStatusId: '', statuses: [], topics: [], teams: [{ id: 'billing', name: 'Facturación', level: 3, helpDesk: false, memberIds: [], productId: 'q' }], agents: [], companies: [] });
    const wrapper = table([summary('e1'), summary('e2', { productId: 'q', teamId: 'billing', level: 3 }), summary('e3', { productId: 'r', teamId: 'ops' })], { variant: 'mine', lookups: new Map([['q', other]]) });
    const cell = (id: string, part: string) => wrapper.get(`[data-escalation-id="${id}"] [data-part="${part}"]`).text();
    expect([cell('e1', 'team'), cell('e1', 'level')]).toEqual(['Tecnología', 'Nivel 2']);
    expect([cell('e2', 'team'), cell('e2', 'level')]).toEqual(['Facturación', 'Nivel 3']);
    expect(cell('e3', 'team')).toBe('—');
  });

  it('shows nothing of the customer (golden rule 7)', () => {
    const wrapper = table([summary('e1')]);
    expect(wrapper.find('[data-part="client"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="contact"]').exists()).toBe(false);
  });
});

describe('who holds an escalation of the table', () => {
  const holder = (item: EscalationSummary, props: Record<string, unknown> = {}) => rowOf(item, props).get('.row__assignee');

  it('is their mark and name, and one assigned but not taken says so (ADR-0130 §6)', () => {
    const taken = holder(summary('e1', { state: 'IN_PROGRESS', takerId: 'tomas' }));
    expect(taken.get('[data-part="holder"]').text()).toBe('Tomás Técnico');
    expect(taken.find('[data-part="not-taken"]').exists()).toBe(false);
    const assigned = holder(summary('e2', { takerId: 'tomas' }));
    expect(assigned.get('[data-part="holder"]').text()).toBe('Tomás Técnico');
    expect(assigned.get('[data-part="not-taken"]').text()).toBe(es.escalations.row.notTaken);
    expect(holder(summary('e3', { state: 'IN_PROGRESS', takerId: 'gone' })).get('[data-part="holder"]').text()).toBe('—');
  });

  it('is taken with one press when nobody has it and the viewer is of its team', async () => {
    const wrapper = table([summary('e1')]);
    const take = wrapper.get('[data-part="take"]');
    expect(take.text()).toBe(es.escalations.row.take);
    expect(take.attributes('aria-label')).toBe('Tomar IBU-7');
    await take.trigger('click');
    expect(api).toHaveBeenLastCalledWith('/api/escalations/e1/take', { method: 'POST' });
  });

  it('passes the focus on to the number when the escalation is taken in place', async () => {
    const wrapper = table([summary('e1')]);
    (wrapper.get('[data-part="take"]').element as HTMLElement).focus();
    await wrapper.setProps({ items: [summary('e1', { state: 'IN_PROGRESS', takerId: 'tomas' })] });
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.get('[data-part="number"]').element);
  });

  it('only reads «Sin tomar» for whoever cannot take it, and in «Mis derivaciones»', () => {
    for (const props of [{ me: helpDesk }, { variant: 'mine' }]) {
      const cell = holder(summary('e1'), props);
      expect(cell.find('[data-part="take"]').exists()).toBe(false);
      expect(cell.get('[data-part="holder"]').text()).toBe(es.escalations.row.notTaken);
    }
  });
});

describe('the menu of a row', () => {
  it('opens the escalation and moves it to the states it reaches, as the card does', async () => {
    const wrapper = table([summary('e1', { state: 'IN_PROGRESS', takerId: 'tomas' })]);
    await wrapper.get('.row__menu [data-part="escalation-menu"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="menu-open"]').attributes('href')).toBe('/escalations/e1');
    await wrapper.get('[data-part="menu-change-status"]').trigger('click');
    expect(wrapper.findAll('[data-part="move-target"]').map((target) => target.attributes('data-state'))).toEqual(['PENDING', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']);
    await wrapper.get('[data-part="move-target"][data-state="PENDING"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenLastCalledWith('/api/escalations/e1/release', { method: 'POST' });
  });
});

describe('the sheet of the table', () => {
  it('orders by the heads the page gives, and says the others as plain words', async () => {
    const head: OrderHead = { direction: 'ascending', next: 'due-desc', words: 'Vence antes' };
    const wrapper = table([summary('e1')], { heads: { due: head } });
    expect(wrapper.get('th.col-clock').attributes('aria-sort')).toBe('ascending');
    await wrapper.get('th.col-clock button').trigger('click');
    expect(wrapper.emitted('order')).toEqual([['due-desc']]);
    expect(wrapper.find('th.col-state button').exists()).toBe(false);
  });

  it('holds the place of the rows while the list loads, unsaid, with a cell per column', () => {
    const wrapper = table([], { loading: true });
    const rows = wrapper.findAll('[data-part="row-placeholder"]');
    expect(rows.length).toBeGreaterThan(3);
    expect(rows[0]?.attributes('aria-hidden')).toBe('true');
    expect(rows[0]?.findAll('td')).toHaveLength(wrapper.findAll('thead th').length);
  });

  it('is as dense as the agent prefers, with what the page puts over the head and in the place of the rows', () => {
    const wrapper = table([], { density: 'compact' }, { top: '<p id="tabs" />', instead: '<p id="nothing" />' });
    expect(wrapper.get('.queue-sheet').classes()).toContain('queue-sheet--compact');
    expect(wrapper.find('.queue-sheet #tabs').exists()).toBe(true);
    expect(wrapper.find('.queue-sheet #nothing').exists()).toBe(true);
    expect(wrapper.find('table').exists()).toBe(false);
  });
});
