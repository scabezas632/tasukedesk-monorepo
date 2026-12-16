// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mount } from '@vue/test-utils';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EscalationSummary } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import type { QueueTicket } from '../../../utils/escalations';
import EscalationTable from '../EscalationTable.vue';

// The dates of a row are written in the browser's time zone. The spec pins one, so it reads the same on a runner anywhere in the world.
const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'UTC';
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
afterEach(() => {
  document.body.innerHTML = '';
});

const NOW = Date.parse('2026-10-15T12:00:00.000Z');
const lookup = createLookup({
  defaultNewStatusId: '',
  statuses: [],
  topics: [],
  teams: [{ id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: [], productId: 'p' }],
  agents: [{ id: 'tomas', displayName: 'Tomás Técnico', active: true }],
  companies: [],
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
  tk1: { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar desde ayer', priority: 'HIGH' },
  tk2: { number: 'IBU-8', subject: null, excerpt: 'Tampoco me deja', priority: 'LOW' },
  tk3: null,
};
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const table = (items: EscalationSummary[], props: Record<string, unknown> = {}) =>
  mount(EscalationTable, { props: { items, tickets, lookup, now: NOW, ...props }, global: { stubs: { NuxtLink } }, attachTo: document.body });

describe('the table of a team queue', () => {
  it('is a table with a name and the columns of the queue: priority, ticket, state, level, taker and opened', () => {
    const wrapper = table([summary('e1'), summary('e2')]);
    expect(wrapper.get('table').attributes('aria-label')).toBe(es.escalations.queue.table.label);
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual([
      es.escalations.queue.table.priority,
      es.escalations.queue.table.summary,
      es.escalations.queue.table.state,
      es.escalations.queue.table.level,
      es.escalations.queue.table.taker,
      es.escalations.queue.table.opened,
    ]);
    expect(wrapper.findAll('tbody tr').map((row) => row.attributes('data-escalation-id'))).toEqual(['e1', 'e2']);
  });

  it('leads with the priority of the ticket and the time the escalation has waited at this level', () => {
    const row = table([summary('e1')]).get('[data-escalation-id="e1"]');
    expect(row.get('[data-part="code"]').text()).toBe(es.tickets.tape.code.HIGH);
    expect(row.get('[data-part="wait"]').text()).toBe('3h');
  });

  it('opens the escalation from its ticket number, with the subject and the start of the message beside it', () => {
    const row = table([summary('e1')]).get('[data-escalation-id="e1"]');
    expect(row.get('[data-part="number"]').text()).toBe('IBU-7');
    expect(row.get('[data-part="number"]').attributes('href')).toBe('/escalations/e1');
    expect(row.get('[data-part="subject"]').text()).toBe('Exportar obras');
    expect(row.get('[data-part="excerpt"]').text()).toBe('No puedo exportar desde ayer');
  });

  it('names the first ticket of an escalation about several, and counts the others', () => {
    const row = table([summary('e1', { ticketIds: ['tk2', 'tk1', 'tk3'] })]).get('[data-escalation-id="e1"]');
    expect(row.get('[data-part="number"]').text()).toBe('IBU-8');
    expect(row.get('[data-part="more"]').text()).toContain('+2');
    expect(row.get('[data-part="more"] .sr-only').text()).toBe(es.escalations.queue.table.more.split(' | ')[1]!.replace('{n}', '2'));
    expect(row.find('[data-part="subject"]').exists()).toBe(false);
    expect(row.get('[data-part="excerpt"]').text()).toBe('Tampoco me deja');
    expect(table([summary('e2')]).find('[data-part="more"]').exists()).toBe(false);
  });

  it('lists an escalation whose ticket the API does not name, without a tape', () => {
    const row = table([summary('e1', { ticketIds: ['tk3'] })]).get('[data-escalation-id="e1"]');
    expect(row.get('[data-part="number"]').text()).toBe(es.escalations.queue.unknownTicket);
    expect(row.find('[data-part="code"]').exists()).toBe(false);
  });

  it('shows the state, how it stands against its level target, the level, who took it and when it opened', () => {
    const sla = { take: { state: 'RUNNING', standing: 'BREACHED', dueAt: '2026-10-15T11:30:00.000Z', breachedAt: '2026-10-15T11:30:00.000Z' }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-16T12:00:00.000Z' } } as const;
    const wrapper = table([summary('e1', { sla }), summary('e2', { state: 'IN_PROGRESS', takerId: 'tomas' }), summary('e3', { state: 'IN_PROGRESS', takerId: 'gone' })]);
    const first = wrapper.get('[data-escalation-id="e1"]');
    expect(first.get('.row__state [data-part="escalation-state"]').text()).toBe(es.escalations.state.PENDING);
    expect(first.get('.row__state [data-part="sla-badge"]').attributes('data-tone')).toBe('breached');
    expect(first.find('.row__summary [data-part="sla-badge"]').exists()).toBe(false); // nothing between the number and the subject, so the subjects line up
    expect(first.get('[data-part="level"]').text()).toBe('2'); // the column says what it is; on a phone, where the head is hidden, the word comes from `data-label`
    expect(first.get('[data-part="level"]').attributes('data-label')).toBe(es.escalations.queue.table.level);
    expect(first.get('[data-part="taker"]').text()).toBe(es.escalations.card.notTaken);
    expect(first.get('[data-part="opened"]').text()).toBe('13 oct');
    expect(wrapper.get('[data-escalation-id="e2"] [data-part="taker"]').text()).toBe('Tomás Técnico');
    expect(wrapper.get('[data-escalation-id="e3"] [data-part="taker"]').text()).toBe('—');
    expect(wrapper.find('[data-escalation-id="e2"] [data-part="sla-badge"]').exists()).toBe(false);
  });

  // ADR-0130 §6: a PENDING one with a holder is assigned, not taken.
  it('says «Asignada a …» in the column of who holds it for a PENDING escalation that is assigned', () => {
    const wrapper = table([summary('e1', { takerId: 'tomas' }), summary('e2', { state: 'IN_PROGRESS', takerId: 'tomas' })]);
    expect(wrapper.get('[data-escalation-id="e1"] [data-part="taker"]').text()).toBe('Asignada a Tomás Técnico');
    expect(wrapper.get('[data-escalation-id="e2"] [data-part="taker"]').text()).toBe('Tomás Técnico');
  });

  it('shows nothing of the customer (golden rule 7)', () => {
    const wrapper = table([summary('e1')]);
    expect(wrapper.find('.row__client').exists()).toBe(false);
    expect(wrapper.find('[data-part="contact"]').exists()).toBe(false);
  });
});

describe('the table of «Mis derivaciones»', () => {
  const mine = (items: EscalationSummary[], props: Record<string, unknown> = {}) => table(items, { variant: 'mine', ...props });

  it('has the columns of the help desk: priority, ticket, target team, state and age', () => {
    expect(mine([summary('e1')]).findAll('thead th').map((th) => th.text())).toEqual([
      es.escalations.queue.table.priority,
      es.escalations.queue.table.summary,
      es.escalations.mine.columns.team,
      es.escalations.mine.columns.state,
      es.escalations.mine.columns.age,
    ]);
    expect(mine([summary('e1')], { closed: true }).findAll('thead th').at(-1)?.text()).toBe(es.escalations.mine.columns.closed);
  });

  it('opens the first ticket at its escalations, and shows the SLA badge beside the state', () => {
    const sla = { take: { state: 'RUNNING', standing: 'BREACHED', dueAt: '2026-10-15T11:30:00.000Z', breachedAt: '2026-10-15T11:30:00.000Z' }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-16T12:00:00.000Z' } } as const;
    const row = mine([summary('e1', { sla, ticketIds: ['tk1', 'tk2'] })]).get('[data-escalation-id="e1"]');
    expect(row.get('[data-part="number"]').attributes('href')).toBe('/inbox/tk1#escalations');
    expect(row.get('[data-part="more"]').text()).toContain('+1');
    expect(row.get('.row__state [data-part="sla-badge"]').attributes('data-tone')).toBe('breached');
    expect(row.find('.row__summary [data-part="sla-badge"]').exists()).toBe(false);
    expect(row.find('[data-part="taker"]').exists()).toBe(false);
  });

  it('names the team from the directory of the product of each row, a dash when none knows it', () => {
    const other = createLookup({ defaultNewStatusId: '', statuses: [], topics: [], teams: [{ id: 'billing', name: 'Facturación', level: 2, helpDesk: false, memberIds: [], productId: 'q' }], agents: [], companies: [] });
    const wrapper = mine([summary('e1'), summary('e2', { productId: 'q', teamId: 'billing' }), summary('e3', { productId: 'r', teamId: 'ops' })], { lookups: new Map([['q', other]]) });
    expect(wrapper.get('[data-escalation-id="e1"] [data-part="team"]').text()).toBe('Tecnología');
    expect(wrapper.get('[data-escalation-id="e2"] [data-part="team"]').text()).toBe('Facturación');
    expect(wrapper.get('[data-escalation-id="e3"] [data-part="team"]').text()).toBe('—');
  });

  it('says how long each one has been open, or when it closed', () => {
    const wrapper = mine([summary('e1'), summary('e2', { state: 'RESOLVED', closedAt: '2026-10-14T12:00:00.000Z' })]);
    expect(wrapper.get('[data-escalation-id="e1"] [data-part="age"]').text()).toBe('2 d');
    expect(wrapper.get('[data-escalation-id="e2"] [data-part="age"]').text()).toBe(es.escalations.mine.closedOn.replace('{date}', '14 oct 2026'));
  });
});

// The widths of the columns and the container queries that hide them hang from the modifiers of the sheet (the age is short while open, a date once closed). happy-dom measures nothing, so the spec checks
// the hooks the stylesheet relies on: each view wears its modifiers, and the stylesheet names no modifier that no view wears.
describe('the hooks of the column widths', () => {
  const views = [
    { name: 'a team queue', props: { variant: 'queue' }, modifiers: ['escalation-table--queue'] },
    { name: 'the open «Mis derivaciones»', props: { variant: 'mine' }, modifiers: ['escalation-table--mine'] },
    { name: 'the closed «Mis derivaciones»', props: { variant: 'mine', closed: true }, modifiers: ['escalation-table--mine', 'escalation-table--closed'] },
  ] as const;
  const modifiersOf = (classes: string[]): string[] => classes.filter((name) => name.startsWith('escalation-table--')).sort();

  it.each(views)('marks the sheet of $name with its modifiers, so its widths and breakpoints apply', ({ props, modifiers }) => {
    const wrapper = table([summary('e1', { closedAt: '2026-10-14T12:00:00.000Z' })], props);
    const sheet = wrapper.get('.queue-sheet');
    expect(sheet.classes()).toContain('escalation-table');
    expect(modifiersOf(sheet.classes())).toEqual([...modifiers].sort());
    // The age the modifiers size is in the head and in each row of «Mis derivaciones» only.
    const mine = props.variant === 'mine';
    expect(sheet.find('th.col-age').exists()).toBe(mine);
    expect(sheet.find('td.row__age').exists()).toBe(mine);
  });

  it('styles no modifier that no view wears', () => {
    const style = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../EscalationTable.vue'), 'utf8').split('<style')[1] ?? '';
    const styled = [...new Set([...style.matchAll(/\.(escalation-table--[\w-]+)/g)].map((match) => match[1] ?? ''))].sort();
    expect(styled.length).toBeGreaterThan(0);
    expect(styled.filter((name) => !views.some((view) => (view.modifiers as readonly string[]).includes(name)))).toEqual([]);
  });
});

// ADR-0155: under the summary, the topic of the first ticket (its whole path) and its tags, named from the directory of the escalation's product.
describe('the topic and the tags of the ticket of a row', () => {
  const classified = createLookup({
    defaultNewStatusId: '',
    statuses: [],
    topics: [
      { id: 't-billing', name: 'Facturación', parentTopicId: null, depth: 1, archived: false, productId: 'p' },
      { id: 't-charges', name: 'Cobros', parentTopicId: 't-billing', depth: 2, archived: false, productId: 'p' },
    ],
    teams: [{ id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: [], productId: 'p' }],
    agents: [],
    companies: [],
    tags: [
      { id: 'g-vip', name: 'VIP', color: null, archived: false, productId: 'p' },
      { id: 'g-urgent', name: 'Urgente', color: null, archived: false, productId: 'p' },
    ],
  });
  const marked: Record<string, QueueTicket | null> = {
    tk1: { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH', topicId: 't-charges', tagIds: ['g-vip', 'g-urgent'] },
    tk2: { number: 'IBU-8', subject: null, excerpt: 'Tampoco me deja', priority: 'LOW', topicId: null, tagIds: [] },
  };
  const path = ['Facturación', 'Cobros'].join(es.common.pathSeparator);

  it.each(['queue', 'mine'] as const)('shows the topic path and the tags of the first ticket under its summary (%s)', (variant) => {
    const row = table([summary('e1', { ticketIds: ['tk1', 'tk2'] })], { tickets: marked, lookup: classified, variant }).get('[data-escalation-id="e1"]');
    const marks = row.get('.row__summary [data-part="ticket-marks"]');
    expect(marks.get('[data-part="topic"]').text()).toBe(`${es.escalations.queue.topic} ${path}`);
    expect(marks.get('[data-part="topic"] .sr-only').text()).toBe(es.escalations.queue.topic);
    expect(marks.findAll('[data-part="tag"]').map((tag) => tag.text())).toEqual(['VIP', 'Urgente']);
  });

  it('shows the tags alone when the ticket has no topic, and nothing under the summary when it has neither', () => {
    const tagged = table([summary('e1')], { tickets: { tk1: { ...marked.tk1!, topicId: null } }, lookup: classified }).get('[data-escalation-id="e1"]');
    expect(tagged.find('[data-part="topic"]').exists()).toBe(false);
    expect(tagged.findAll('[data-part="tag"]')).toHaveLength(2);
    const plain = table([summary('e2', { ticketIds: ['tk2'] })], { tickets: marked, lookup: classified }).get('[data-escalation-id="e2"]');
    expect(plain.find('[data-part="ticket-marks"]').exists()).toBe(false);
    const unknown = table([summary('e3', { ticketIds: ['tk3'] })], { tickets: { tk3: null }, lookup: classified }).get('[data-escalation-id="e3"]');
    expect(unknown.find('[data-part="ticket-marks"]').exists()).toBe(false);
  });

  it('shows a dash for a topic its directory cannot name', () => {
    const row = table([summary('e1')], { tickets: { tk1: { ...marked.tk1!, topicId: 't-gone', tagIds: [] } }, lookup: classified }).get('[data-escalation-id="e1"]');
    expect(row.get('[data-part="topic"]').text()).toBe(`${es.escalations.queue.topic} —`);
  });

  it('names them from the directory of the product of each row in «Mis derivaciones»', () => {
    const lookups = new Map([['p', classified]]);
    const row = table([summary('e1')], { tickets: marked, lookups, variant: 'mine' }).get('[data-escalation-id="e1"]');
    expect(row.get('[data-part="topic"]').text()).toBe(`${es.escalations.queue.topic} ${path}`);
    expect(row.findAll('[data-part="tag"]').map((tag) => tag.text())).toEqual(['VIP', 'Urgente']);
  });
});
