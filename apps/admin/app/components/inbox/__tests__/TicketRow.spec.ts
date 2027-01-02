// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { agentHueOf } from '../../../utils/agent-hue';
import { createLookup } from '../../../utils/directory';
import type { AgentMe, TicketListItem, WorkflowVersion } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createKanbanMoves } from '../../../utils/kanban-moves';
import { createTicketAssignments } from '../../../utils/ticket-assignments';
import { setSlaTimeFormat } from '../../../utils/sla-time-format';
import { createWorkflowVersions } from '../../../utils/workflow-versions';
import TicketRow from '../TicketRow.vue';

// The dates of a row are written in the browser's time zone. The spec pins one, so it reads the same on a runner anywhere in the world.
const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'UTC';
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const lookup = createLookup({
  defaultNewStatusId: 's1',
  statuses: [{ id: 's1', name: 'En progreso', category: 'OPEN', archived: false, syncRole: null }],
  topics: [{ id: 't1', name: 'Acceso', archived: false, productId: 'p', parentTopicId: null, depth: 1 }],
  teams: [],
  agents: [
    { id: 'a1', displayName: 'Ada Agent', active: true },
    { id: 'a2', displayName: 'Bruno Baja', active: false },
  ],
  companies: [{ id: 'c1', name: 'Acme', domains: [] }],
  tags: [
    { id: 'tg1', productId: 'p', name: 'Riesgo de churn', color: 'red', archived: false },
    { id: 'tg2', productId: 'p', name: 'VIP', color: null, archived: true },
  ],
});
const item = (overrides: Partial<TicketListItem> = {}): TicketListItem => ({
  id: 'tk1',
  number: 'IBU-1042',
  productId: 'p',
  ownerTeamId: 'team',
  priority: 'URGENT',
  source: 'WEB',
  statusId: 's1',
  statusCategory: 'OPEN',
  topicId: 't1',
  assigneeId: 'a1',
  subject: 'No puedo entrar al panel',
  excerpt: 'Hola, desde ayer no puedo iniciar sesión y me sale un error',
  contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: 'c1' },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T11:48:00.000Z',
  messageCount: 3,
  discard: null,
  workflowVersion: 1,
  tagIds: [],
  companyTagIds: [],
  ...overrides,
});
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const row = (overrides: Partial<TicketListItem> = {}, props: Record<string, unknown> = {}) =>
  mount(TicketRow, { props: { item: item(overrides), lookup, now: NOW, selected: false, to: '/inbox/tk1', ...props }, global: { stubs: { NuxtLink } }, attachTo: document.createElement('tbody') });

// What the API answers of a ticket whose personal data was erased (ADR-0191 §4): the figures stay, and its contact is nobody's.
const ERASED = { subject: null, excerpt: '', erasedAt: '2026-10-07T08:00:00.000Z', statusCategory: 'SOLVED', contact: { contactId: '00000000-0000-7000-8000-000000000000', displayName: 'Erased person', companyId: null } } as const;

describe('a row of the inbox', () => {
  it('says in the place of the subject and of the customer that the data of a ticket was erased', () => {
    const wrapper = row(ERASED);
    expect(wrapper.get('[data-part="excerpt"]').text()).toBe('Datos eliminados');
    expect(wrapper.get('[data-part="client"]').text()).toBe('Persona eliminada');
    expect(wrapper.get('[data-part="client"]').attributes('title')).toBe('Persona eliminada');
    expect(wrapper.get('[data-part="number"]').text()).toBe('IBU-1042');
  });

  // ADR-0191 §5: whoever may read it, the privacy officer, sees the row as any other.
  it('says in the place of the subject and of the customer that the data of a ticket are frozen, but to whoever may read them', () => {
    const frozenAt = '2026-10-07T08:00:00.000Z';
    const wrapper = row({ ...ERASED, erasedAt: undefined, frozenAt, contentWithheld: true, contact: { ...ERASED.contact, displayName: 'Frozen data' } } as never);
    expect(wrapper.get('[data-part="excerpt"]').text()).toBe('Datos congelados');
    expect(wrapper.get('[data-part="client"]').text()).toBe('Persona no visible');
    const read = row({ frozenAt });
    expect(read.get('[data-part="subject"]').text()).toBe('No puedo entrar al panel');
    expect(read.get('[data-part="client"]').text()).toBe('Acme · Jane Customer');
  });

  it('wears the priority tape first: priority code and time since the last message', () => {
    const wrapper = row();
    expect(wrapper.get('[data-part="code"]').text()).toBe('URG');
    expect(wrapper.get('[data-part="wait"]').text()).toBe('12m');
  });

  // ADR-0159 §3: the subject is the first line, always at the same place; the second one is the number, the channel, the company with the contact, and the tags.
  it('puts the subject on the first line of the ticket, and the number, the channel, the client and the tags on the second', () => {
    const cell = row({ tagIds: ['tg1'] }).get('.row__summary');
    const parts = cell.findAll('[data-part]').map((part) => part.attributes('data-part'));
    expect(parts.filter((part) => ['subject', 'number', 'source', 'company', 'contact', 'item-tags'].includes(part!))).toEqual(['subject', 'number', 'source', 'company', 'contact', 'item-tags']);
    expect(cell.get('[data-part="subject"]').attributes('title')).toBe('No puedo entrar al panel');
    expect(cell.get('[data-part="client"]').text()).toBe('Acme · Jane Customer');
    expect(cell.get('[data-part="client"]').attributes('title')).toBe('Acme · Jane Customer');
  });

  // ADR-0091 §4, ADR-0159 §3: one line of tags: the first, and how many more; the names of the rest are text for a screen reader, the company's told apart.
  it('shows the first tag and how many more, saying which ones are of the company', () => {
    const wrapper = row({ tagIds: ['tg1'], companyTagIds: ['tg2'] });
    expect(wrapper.get('[data-part="item-ticket-tags"]').attributes('aria-label')).toBe('Etiquetas del ticket');
    expect(wrapper.get('[data-part="item-ticket-tags"]').text()).toBe('Riesgo de churn');
    expect(wrapper.get('[data-part="tags-rest"] [aria-hidden="true"]').text()).toBe('+1');
    expect(wrapper.get('[data-part="tags-rest"] .sr-only').text()).toBe('Más etiquetas: VIP (archivada) (de la empresa)');
    expect(wrapper.get('[data-part="item-tags"]').attributes('title')).toBe('Riesgo de churn, VIP (archivada) (de la empresa)');
    expect(row({ tagIds: ['tg1'] }).find('[data-part="tags-rest"]').exists()).toBe(false);
    expect(row().find('[data-part="item-tags"]').exists()).toBe(false);
  });

  it('introduces the tag of the company by its word when the ticket has none', () => {
    const tags = row({ companyTagIds: ['tg2'] }).get('[data-part="item-tags"]');
    expect(tags.get('ul').attributes('aria-label')).toBe('Etiquetas de la empresa');
    expect(tags.get('[data-part="tags-company"]').text()).toBe('Empresa');
    expect(tags.get('[data-part="tag"]').text()).toContain('(archivada)');
  });

  // Where the ticket came from, compact: an icon named for assistive technology, with the same words as its tooltip.
  it.each([['WEB', 'Widget'], ['EMAIL', 'Correo'], ['API', 'API'], ['INTERNAL', 'Solicitud interna']] as const)('shows the source %s as an icon named «Canal: %s»', (source, words) => {
    const mark = row({ source }).get('[data-part="source"]');
    expect(mark.get('svg').attributes('aria-label')).toBe(`Canal: ${words}`);
    expect(mark.attributes('title')).toBe(`Canal: ${words}`);
  });

  it('leaves the company out when the page is already about it, and the contact leads', () => {
    const wrapper = row({}, { hideCompany: true });
    expect(wrapper.find('[data-part="company"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="client"]').text()).toBe('Jane Customer');
  });

  it('shows the number as the link and the status in its own seal column', () => {
    const wrapper = row();
    expect(wrapper.get('[data-part="number"]').text()).toBe('IBU-1042');
    expect(wrapper.get('.row__seal [data-part="status"]').text()).toBe('En progreso');
    expect(wrapper.get('.row__seal .seal__kanji').text()).toBe('進');
    expect(wrapper.get('.row__seal [data-part="category"]').text()).toBe(', categoría Abierto'); // visually hidden: the row stays one line
  });

  // The status is read on every row without opening it: its word is text for a screen reader, the kanji is decoration.
  it('exposes the status text of the row, and keeps the kanji of the seal away from assistive technology', () => {
    const wrapper = row({ statusCategory: 'SOLVED' });
    expect(wrapper.get('.row__seal').text()).toContain('En progreso');
    expect(wrapper.get('.row__seal [data-part="seal"]').attributes('aria-hidden')).toBe('true');
    expect(wrapper.get('.row__seal .seal').attributes('title')).toBe('Resuelto');
    expect(wrapper.get('.row__seal .seal__kanji').text()).toBe('済');
  });

  it('leaves the start of the message to the ticket when there is a subject', () => {
    const wrapper = row();
    expect(wrapper.get('[data-part="subject"]').text()).toBe('No puedo entrar al panel');
    expect(wrapper.find('[data-part="excerpt"]').exists()).toBe(false);
  });

  it('shows the start of the first message in the place of a subject that is not there', () => {
    const wrapper = row({ subject: null });
    expect(wrapper.find('[data-part="subject"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="excerpt"]').text()).toContain('desde ayer no puedo iniciar sesión');
  });

  it('names the contact, the company and the assignee, by name and never by id', () => {
    const wrapper = row();
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Jane Customer');
    expect(wrapper.get('[data-part="company"]').text()).toBe('Acme');
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Ada Agent');
    expect(wrapper.text()).not.toContain('a1');
  });

  it('says what is missing in words: no assignee, and nothing for a contact without company', () => {
    const wrapper = row({ contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: null }, assigneeId: null });
    expect(wrapper.find('[data-part="company"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="client"]').text()).toBe('Jane Customer');
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Sin asignar');
  });

  // F58, F59: an id the directory cannot name is not "nobody": it reads as a dash, in every cell that names a record.
  it('shows a dash, not "Sin asignar", for an assignee the directory does not know', () => {
    const wrapper = row({ assigneeId: 'ghost' });
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('—');
    expect(wrapper.text()).not.toContain('ghost');
  });

  it('shows a dash for a company the directory does not know', () => {
    expect(row({ contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: 'ghost' } }).get('[data-part="company"]').text()).toBe('—');
  });

  it('marks an assignee who is no longer active, and shows a dash for a status the directory does not know', () => {
    const wrapper = row({ assigneeId: 'a2', statusId: 'unknown' });
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Bruno Baja (inactivo)');
    expect(wrapper.get('.row__seal [data-part="status"]').text()).toBe('—');
  });

  it('opens the ticket from the subject, and is named by number and subject for a screen reader', () => {
    const wrapper = row();
    const link = wrapper.get('a');
    expect(link.attributes('href')).toBe('/inbox/tk1');
    expect(link.text()).toContain('IBU-1042');
  });

  it('marks the selected row for assistive technology, not only by color', () => {
    expect(row({}, { selected: true }).get('tr').attributes('aria-selected')).toBe('true');
    expect(row().get('tr').attributes('aria-selected')).toBe('false');
  });

  it('shows the discard stamp with its restore deadline when the ticket is discarded', () => {
    const wrapper = row({ discard: { reason: 'SPAM', discardedAt: '2026-10-01T09:00:00.000Z' } });
    expect(wrapper.get('[data-part="stamp"]').text()).toBe('Descartado');
    expect(wrapper.find('.row__seal [data-part="stamp"]').exists()).toBe(true); // the stamp, word only, takes the place of the seal in the Estado column
    expect(wrapper.find('.row__seal .seal').exists()).toBe(false);
    expect(wrapper.get('.row__seal .sr-only').text()).toBe('En progreso'); // the status is still text for a screen reader
    expect(wrapper.find('.row__summary [data-part="stamp"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="reason"]').exists()).toBe(false);
    // The deadline is short and sits beside the stamp, not under the assignee; the whole sentence is its title.
    const deadline = wrapper.get('.row__seal [data-part="deadline"]');
    expect(deadline.text()).toBe('hasta 31 oct');
    expect(deadline.attributes('title')).toContain('Se puede restaurar hasta el');
    expect(wrapper.find('.row__assignee [data-part="deadline"]').exists()).toBe(false);
    expect(wrapper.get('.row__assignee [data-part="assignee"]').text()).toBe('Ada Agent');
  });

  it('shows no restore deadline for a ticket moved to another product, which is never restored (ADR-0095 section 3)', () => {
    const wrapper = row({ discard: { reason: 'MOVED', discardedAt: '2026-10-01T09:00:00.000Z' } });
    expect(wrapper.find('.row__seal [data-part="stamp"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="deadline"]').exists()).toBe(false);
  });

  it('shows no stamp for a ticket that is not discarded', () => {
    expect(row().find('[data-part="stamp"]').exists()).toBe(false);
  });

  // ADR-0058 §4, ADR-0159 §3: the most urgent clock in words, in a column of its own, with the name of the clock under it.
  describe('the SLA of the row', () => {
    const due = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
    const clocks = (standing: 'BREACHED' | 'AT_RISK', minutes: number) => ({
      firstResponse: { state: 'RUNNING', standing, dueAt: due(minutes), breachedAt: standing === 'BREACHED' ? due(minutes) : null, metAt: null } as const,
      resolution: { state: 'RUNNING', standing: 'ON_TIME', dueAt: due(600), breachedAt: null, metAt: null } as const,
    });

    it('is in its own column: the badge and the clock it is about', () => {
      const cell = row({ sla: clocks('BREACHED', -125) }).get('.row__clock');
      expect(cell.get('[data-part="sla-text"]').text()).toBe('Vencido hace 2 h 5 min');
      expect(cell.get('[data-part="sla-badge"]').attributes('data-tone')).toBe('breached');
      expect(cell.get('[data-part="sla-clock"]').text()).toBe('Primera respuesta');
      expect(cell.get('[data-part="sla-clock"]').attributes('aria-hidden')).toBe('true'); // the badge already says it to a screen reader
    });

    it('says a ticket at risk in short, with the words of the risk for a screen reader', () => {
      const badge = row({ sla: clocks('AT_RISK', 25) }).get('.row__clock [data-part="sla-badge"]');
      expect(badge.get('[data-part="sla-text"]').text()).toBe('Vence en 25 min');
      expect(badge.get('.sr-only').text()).toBe('Primera respuesta, en riesgo:');
    });

    it('writes the moment in the place of the clock for an agent who asked for the time left and the moment', () => {
      setSlaTimeFormat('both');
      const cell = row({ sla: clocks('AT_RISK', 25) }).get('.row__clock');
      expect(cell.get('[data-part="sla-text"]').text()).toBe('Vence en 25 min');
      expect(cell.get('[data-part="sla-clock"]').text()).toBe('08-10-2026 12:25');
      setSlaTimeFormat(undefined);
    });
  });

  // ADR-0159 §3: how long ago the last message was, and how many there are: the waiting time left the tape for this column.
  it('says how long ago the last message was, with its moment, and how many messages there are', () => {
    const cell = row().get('.row__last');
    expect(cell.get('time').text()).toBe('hace 12 min');
    expect(cell.get('time').attributes('datetime')).toBe('2026-10-08T11:48:00.000Z');
    expect(cell.get('time').attributes('title')).toContain('11:48');
    expect(cell.get('[data-part="message-count"]').text()).toBe('3 mensajes');
    expect(row({ messageCount: 1 }).get('[data-part="message-count"]').text()).toBe('1 mensaje');
  });

  it('wears the mark of the assignee beside their name, and an empty ring for nobody', () => {
    expect(row().get('.row__assignee [data-part="agent-mark"]').attributes('data-initials')).toBe('AA');
    expect(row({ assigneeId: null }).get('.row__assignee [data-part="agent-mark"]').classes()).toContain('agent-mark--nobody');
  });

  it('shows no SLA badge without clocks, nor for targets met or stopped', () => {
    expect(row().find('[data-part="sla-badge"]').exists()).toBe(false);
    const met = { state: 'MET', standing: 'MET', dueAt: '2026-10-08T13:00:00.000Z', breachedAt: null, metAt: '2026-10-08T11:00:00.000Z' } as const;
    const stopped = { state: 'STOPPED', standing: 'STOPPED', dueAt: null, breachedAt: null, metAt: null } as const;
    expect(row({ sla: { firstResponse: met, resolution: stopped } }).find('[data-part="sla-badge"]').exists()).toBe(false);
  });
});

// ADR-0147: the contact of an internal request is the agent who opened it; the row names the customer it is about.
describe('the customer of an internal request in a row', () => {
  const request = { source: 'INTERNAL', contact: { contactId: 'ct-olga', displayName: 'Olga Opener', companyId: 'ghost' } } as const;

  it('shows the original customer and their company, without the tags of the company of the agent', () => {
    const wrapper = row({ ...request, companyTagIds: ['tg2'], tagIds: ['tg1'], originCustomer: { displayName: 'Jane Customer', companyId: 'c1', contactId: null } });
    expect([wrapper.get('[data-part="contact"]').text(), wrapper.get('[data-part="client"]').attributes('title')]).toEqual(['Jane Customer', 'Acme · Jane Customer']);
    expect(wrapper.get('[data-part="company"]').text()).toBe('Acme');
    expect(wrapper.get('[data-part="item-ticket-tags"]').text()).toBe('Riesgo de churn');
    expect(wrapper.find('[data-part="item-company-tags"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Olga Opener');
  });

  it('names the company even on the page of another one, which lists the ticket by the agent who opened it', () => {
    expect(row({ originCustomer: { displayName: 'Jane Customer', companyId: 'c1', contactId: null } }, { hideCompany: true }).get('[data-part="company"]').text()).toBe('Acme');
  });

  it('shows the stored contact when the original customer is not known', () => {
    expect(row({ source: 'INTERNAL', contact: { contactId: 'ct-olga', displayName: 'Olga Opener', companyId: null } }).get('[data-part="contact"]').text()).toBe('Olga Opener');
  });
});

describe('a row of the inbox outside the inbox', () => {
  it('names a status the directory does not know by its category, when the screen asks for it', () => {
    const wrapper = row({ statusId: 'elsewhere', statusCategory: 'OPEN' }, { statusFallback: 'category' });
    expect(wrapper.get('.row__seal [data-part="status"]').text()).toBe('Abierto');
  });

  it('says its product when given one, and has no product cell otherwise', () => {
    expect(row({}, { productName: 'Producto Uno' }).get('[data-part="product"]').text()).toBe('Producto Uno');
    expect(row().find('[data-part="product"]').exists()).toBe(false);
  });

  it('has no client cell when the screen is about one customer', () => {
    const wrapper = row({}, { hideClient: true });
    expect(wrapper.find('[data-part="contact"]').exists()).toBe(false);
  });
});

/** The rows of the inbox carry the context menu of their ticket (`menu`): its «⋯» button in the last cell, a right click and Shift+F10 on the row open the same menu. */
describe('the menu of a row of the inbox', () => {
  const mounted: Array<ReturnType<typeof mount>> = [];
  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount();
    document.body.innerHTML = '';
  });
  /** A row in a table of the page, so the focus can move. */
  const inTable = (props: Record<string, unknown> = {}) => {
    const table = document.createElement('table');
    const body = document.createElement('tbody');
    table.append(body);
    document.body.append(table);
    const wrapper = mount(TicketRow, { props: { item: item(), lookup, now: NOW, selected: false, to: '/inbox/tk1', menu: true, ...props }, global: { stubs: { NuxtLink } }, attachTo: body });
    mounted.push(wrapper);
    return wrapper;
  };
  const items = (wrapper: ReturnType<typeof inTable>) => wrapper.findAll('[role="menuitem"]');

  it('has its «⋯» button in a last cell of its own, named for the ticket', () => {
    const wrapper = inTable();
    const cells = wrapper.findAll('td');
    expect(cells.at(-1)?.classes()).toContain('row__menu');
    expect(cells.at(-1)?.get('[data-part="ticket-menu"]').attributes('aria-label')).toBe('Más acciones de IBU-1042');
  });

  it('opens the menu instead of the browser\'s on a right click on the row', async () => {
    const wrapper = inTable();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 20 });
    wrapper.get('[data-part="subject"]').element.dispatchEvent(event);
    await flushPromises();
    expect(event.defaultPrevented).toBe(true);
    expect(items(wrapper).length).toBeGreaterThan(0);
  });

  it('opens it with Shift+F10 on the focused row, with the focus in the menu, and gives it back to the row on Escape', async () => {
    const wrapper = inTable();
    const link = wrapper.get('[data-part="number"]');
    (link.element as HTMLElement).focus();
    await link.trigger('keydown', { key: 'F10', shiftKey: true });
    await flushPromises();
    expect(document.activeElement).toBe(items(wrapper)[0]?.element);
    await items(wrapper)[0]?.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(items(wrapper)).toHaveLength(0);
    expect(document.activeElement).toBe(link.element);
  });

  it('leaves the browser\'s menu and the cells alone outside the inbox, where a row has no menu', () => {
    const wrapper = inTable({ menu: false });
    expect(wrapper.find('.row__menu').exists()).toBe(false);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    wrapper.get('[data-part="subject"]').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});


/**
 * In the inbox the status seal and the assignee of a row are pickers too (the decision of 2026-10-23, «Celda + menú»): a press opens, right there, the same destinations as «Cambiar estado ›»
 * and the same people as «Asignar a ›» of the ticket's menu, through the same moves and assignments. A ticket that takes no change (discarded, closed) keeps them as plain text.
 */
describe('the pickers of a row of the inbox', () => {
  const pickerLookup = createLookup({
    defaultNewStatusId: 's1',
    statuses: [
      { id: 's1', name: 'En progreso', category: 'OPEN', archived: false, syncRole: null },
      { id: 's2', name: 'Resuelto', category: 'SOLVED', archived: false, syncRole: null },
    ],
    topics: [],
    teams: [],
    agents: [
      { id: 'me', displayName: 'Ada Agent', active: true },
      { id: 'bo', displayName: 'Bruno Baja', active: true },
    ],
    companies: [],
  });
  const viewer = { kind: 'AGENT', id: 'me', displayName: 'Ada Agent', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: ['team'], tenant: { id: 'x', slug: 'default', name: 'Default' } } as unknown as AgentMe;
  const WORKFLOW = { id: 'w1', number: 1, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [{ fromStatusId: 's1', toStatusId: 's2', conditions: {}, validators: [] }] } as unknown as WorkflowVersion;
  const mounted: Array<ReturnType<typeof mount>> = [];
  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount();
    document.body.innerHTML = '';
  });
  function inInbox(overrides: Partial<TicketListItem> = {}, props: Record<string, unknown> = {}) {
    const transition = vi.fn(() => Promise.resolve(undefined));
    const assign = vi.fn(() => Promise.resolve(undefined));
    const moves = createKanbanMoves({ workflows: createWorkflowVersions(() => Promise.resolve(WORKFLOW)), lookup: () => pickerLookup, transition, refresh: () => Promise.resolve() });
    const assignments = createTicketAssignments({ me: () => viewer, lookup: () => pickerLookup, assign, refresh: () => Promise.resolve() });
    const table = document.createElement('table');
    const body = document.createElement('tbody');
    table.append(body);
    document.body.append(table);
    const wrapper = mount(TicketRow, {
      props: { item: item({ assigneeId: 'bo', ...overrides }), lookup: pickerLookup, now: NOW, selected: false, to: '/inbox/tk1', menu: true, moves, assignments, ...props },
      global: { stubs: { NuxtLink } },
      attachTo: body,
    });
    mounted.push(wrapper);
    return { wrapper, transition, assign };
  }
  const statusPicker = (wrapper: ReturnType<typeof inInbox>['wrapper']) => wrapper.get('.row__seal [data-part="status-picker"]');
  const assigneePicker = (wrapper: ReturnType<typeof inInbox>['wrapper']) => wrapper.get('.row__assignee [data-part="assignee-picker"]');

  it('makes the seal a button named for the ticket and its status, that opens a menu of its destinations with the focus on the first', async () => {
    const { wrapper, transition } = inInbox();
    expect(statusPicker(wrapper).attributes('aria-label')).toBe('Cambiar el estado de IBU-1042 (En progreso)');
    expect(statusPicker(wrapper).attributes('aria-haspopup')).toBe('menu');
    expect(statusPicker(wrapper).get('[data-part="status"]').text()).toBe('En progreso'); // the seal and its word stay what the cell shows
    await statusPicker(wrapper).trigger('click');
    await flushPromises();
    const targets = wrapper.findAll('[data-part="picker-status-target"]');
    expect(targets.map((target) => target.text())).toEqual(['Resuelto']);
    expect(targets[0]?.find('[data-part="mark"] .seal').exists()).toBe(true); // the seal of where it goes, beside the word
    expect(document.activeElement).toBe(targets[0]?.element);
    await targets[0]?.trigger('click');
    await flushPromises();
    expect(transition).toHaveBeenCalledWith('tk1', 's2');
    expect(wrapper.find('[data-part="picker-status-target"]').exists()).toBe(false);
    expect(document.activeElement).toBe(statusPicker(wrapper).element); // the focus goes back to the seal
  });

  it('makes the assignee a button that lists «Asignarme», the others and «Sin asignar», the current one checked, and gives the ticket to the one pressed', async () => {
    const { wrapper, assign } = inInbox();
    expect(assigneePicker(wrapper).attributes('aria-label')).toBe('Cambiar el asignado de IBU-1042 (Bruno Baja)');
    expect(assigneePicker(wrapper).get('[data-part="assignee"]').text()).toBe('Bruno Baja');
    expect(assigneePicker(wrapper).get('[data-part="agent-mark"]').attributes('data-initials')).toBe('BB');
    await assigneePicker(wrapper).trigger('click');
    await flushPromises();
    const choices = wrapper.findAll('[data-part="picker-assign-target"]');
    expect(choices.map((choice) => choice.text())).toEqual([es.inbox.assign.me, 'Bruno Baja', es.inbox.row.unassigned]);
    expect(choices.map((choice) => choice.attributes('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(choices.map((choice) => choice.get('[data-part="agent-mark"]').attributes('data-initials'))).toEqual(['AA', 'BB', undefined]); // nobody is the empty ring
    // The tone of each agent's id (ADR-0102 §2.6); nobody's ring has none.
    expect(choices.map((choice) => choice.get('[data-part="agent-mark"]').attributes('data-hue'))).toEqual([agentHueOf('a1'), agentHueOf('bo'), undefined]);
    expect(document.activeElement).toBe(choices[0]?.element);
    await choices[0]?.trigger('keydown', { key: 'ArrowDown' });
    expect(document.activeElement).toBe(choices[1]?.element);
    await choices[0]?.trigger('click');
    await flushPromises();
    expect(assign).toHaveBeenCalledWith('tk1', 'me');
  });

  // ADR-0159 §3: a ticket nobody has is taken with one press; giving it to somebody else is in the menu of the ticket («Asignar a»).
  it('offers «Asignarme» in one press on a ticket nobody has', async () => {
    const { wrapper, assign } = inInbox({ assigneeId: null });
    const take = wrapper.get('.row__assignee [data-part="take"]');
    expect(take.text()).toBe('Asignarme');
    expect(take.attributes('aria-label')).toBe('Asignarme IBU-1042');
    expect(wrapper.find('[data-part="assignee-picker"]').exists()).toBe(false);
    await take.trigger('click');
    await flushPromises();
    expect(assign).toHaveBeenCalledWith('tk1', 'me');
  });

  it('gives the focus to the assignee once the ticket is taken, instead of losing it with the button', async () => {
    const { wrapper } = inInbox({ assigneeId: null });
    const take = wrapper.get('[data-part="take"]');
    (take.element as HTMLElement).focus();
    const taken = take.trigger('click');
    await wrapper.setProps({ item: item({ assigneeId: 'me' }) });
    await taken;
    await flushPromises();
    expect(document.activeElement).toBe(assigneePicker(wrapper).element);
  });

  it('keeps the picker on a ticket nobody has for an agent who cannot take it', () => {
    const assignments = createTicketAssignments({ me: () => ({ ...viewer, id: 'elsewhere' }), lookup: () => pickerLookup, assign: () => Promise.resolve(), refresh: () => Promise.resolve() });
    const { wrapper } = inInbox({ assigneeId: null }, { assignments });
    expect(wrapper.find('[data-part="take"]').exists()).toBe(false);
    expect(assigneePicker(wrapper).get('[data-part="assignee"]').text()).toBe('Sin asignar');
  });

  it('says the people are read while the signed-in agent is not, then lists them with the focus on the first', async () => {
    const signedIn = ref<AgentMe>();
    const assignments = createTicketAssignments({ me: () => signedIn.value, lookup: () => pickerLookup, assign: () => Promise.resolve(), refresh: () => Promise.resolve() });
    const { wrapper } = inInbox({}, { assignments });
    (assigneePicker(wrapper).element as HTMLElement).focus();
    await assigneePicker(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="picker-assign-note"]').text()).toBe(es.inbox.assign.loading);
    expect(wrapper.findAll('[data-part="picker-assign-target"]')).toHaveLength(0);
    signedIn.value = viewer;
    await flushPromises();
    const choices = wrapper.findAll('[data-part="picker-assign-target"]');
    expect(choices.map((choice) => choice.text())).toEqual([es.inbox.assign.me, 'Bruno Baja', es.inbox.row.unassigned]);
    expect(wrapper.find('[data-part="picker-assign-note"]').exists()).toBe(false);
    expect(document.activeElement).toBe(choices[0]?.element);
  });

  /** Destinations that are read when the picker opens: the gate opens when the test says so. */
  function slowMoves() {
    let release: () => void = () => undefined;
    const workflows = createWorkflowVersions(() => new Promise<WorkflowVersion>((resolve) => (release = () => resolve(WORKFLOW))));
    const moves = createKanbanMoves({ workflows, lookup: () => pickerLookup, transition: () => Promise.resolve(undefined), refresh: () => Promise.resolve() });
    return { moves, release: () => release() };
  }
  async function openSeal(wrapper: ReturnType<typeof inInbox>['wrapper']): Promise<void> {
    (statusPicker(wrapper).element as HTMLElement).focus();
    await statusPicker(wrapper).trigger('click');
    await flushPromises();
  }

  it('says the destinations are read, then puts the focus on the first when they arrive, even when another part of the screen started the read', async () => {
    const { moves, release } = slowMoves();
    const { wrapper } = inInbox({}, { moves });
    void moves.prepare([item()]); // the ticket menu asked first
    await openSeal(wrapper);
    expect(wrapper.get('[data-part="picker-status-note"]').text()).toBe(es.inbox.kanban.move.loading);
    release();
    await flushPromises();
    const targets = wrapper.findAll('[data-part="picker-status-target"]');
    expect(targets.map((target) => target.text())).toEqual(['Resuelto']);
    expect(document.activeElement).toBe(targets[0]?.element);
  });

  it('leaves the focus where the user put it while the destinations were read', async () => {
    const { moves, release } = slowMoves();
    const { wrapper } = inInbox({}, { moves });
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    await openSeal(wrapper);
    elsewhere.focus(); // Tab out of the open picker
    release();
    await flushPromises();
    expect(wrapper.findAll('[data-part="picker-status-target"]')).toHaveLength(1);
    expect(document.activeElement).toBe(elsewhere);
  });

  it('stays closed, and leaves the focus alone, when it was closed before the destinations arrived', async () => {
    const { moves, release } = slowMoves();
    const { wrapper } = inInbox({}, { moves });
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    await openSeal(wrapper);
    await wrapper.get('[data-part="menu-panel"]').trigger('keydown', { key: 'Escape' });
    await flushPromises();
    elsewhere.focus();
    release();
    await flushPromises();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    expect(statusPicker(wrapper).attributes('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(elsewhere);
  });

  it('closes on Escape with the focus back on its button, and asks nothing', async () => {
    const { wrapper, assign } = inInbox();
    await assigneePicker(wrapper).trigger('click');
    await flushPromises();
    await wrapper.findAll('[data-part="picker-assign-target"]')[0]?.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(wrapper.find('[data-part="picker-assign-target"]').exists()).toBe(false);
    expect(document.activeElement).toBe(assigneePicker(wrapper).element);
    expect(assign).not.toHaveBeenCalled();
  });

  it('leaves the ticket menu of the row alone: a right click on a picker still opens it', async () => {
    const { wrapper } = inInbox();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 20 });
    assigneePicker(wrapper).element.dispatchEvent(event);
    await flushPromises();
    expect(event.defaultPrevented).toBe(true);
    expect(wrapper.find('[data-part="menu-assign"]').exists()).toBe(true);
  });

  it.each([
    ['discarded', { discard: { reason: 'SPAM' as const, discardedAt: '2026-10-08T08:00:00.000Z' } }],
    ['closed', { statusCategory: 'CLOSED' as const }],
  ])('keeps the status and the assignee as text for a %s ticket, which takes no change', (_, overrides) => {
    const { wrapper } = inInbox({ assigneeId: null, ...overrides });
    expect(wrapper.find('[data-part="take"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="status-picker"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="assignee-picker"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Sin asignar');
  });

  it('has no pickers outside the inbox, where a row has no menu', () => {
    const { wrapper } = inInbox({}, { menu: false });
    expect(wrapper.find('[data-part="status-picker"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="assignee-picker"]').exists()).toBe(false);
  });
});

// ADR-0084 §7: in the inbox a row has a box that marks its ticket for a bulk action, named with its number, above the link that opens the ticket.
describe('the box of a row that marks its ticket', () => {
  it('is there only when the list marks tickets, named with the number of the ticket, checked as the selection says', () => {
    expect(row().find('[data-part="select"]').exists()).toBe(false);
    const wrapper = row({}, { checkable: true, checked: true });
    const box = wrapper.get<HTMLInputElement>('td.row__check input[type="checkbox"]');
    expect(box.attributes('aria-label')).toBe('Seleccionar IBU-1042');
    expect(box.element.checked).toBe(true);
    // The box comes first, before the tape.
    expect(wrapper.findAll('td')[0]?.classes()).toContain('row__check');
  });

  it('is disabled, still named, while the selection is locked', () => {
    const box = row({}, { checkable: true, checked: true, checkLocked: true }).get<HTMLInputElement>('[data-part="select"]');
    expect(box.element.disabled).toBe(true);
    expect(box.attributes('aria-label')).toBe('Seleccionar IBU-1042');
  });

  it('asks for the mark on a press, and for the range with Shift, and does not open the ticket', async () => {
    const wrapper = row({}, { checkable: true, checked: false });
    const box = wrapper.get<HTMLInputElement>('[data-part="select"]');
    await box.trigger('click');
    await box.trigger('click', { shiftKey: true });
    expect(wrapper.emitted('check')).toEqual([[false], [true]]);
    // The box shows what the selection says, not the press: nothing marked it.
    await flushPromises();
    expect(box.element.checked).toBe(false);
  });
});
