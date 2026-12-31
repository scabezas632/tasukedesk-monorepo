// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentMe, TicketListItem } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import { createTicketAssignments } from '../../../utils/ticket-assignments';
import KanbanCard from '../KanbanCard.vue';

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
  topics: [],
  teams: [],
  agents: [
    { id: 'a1', displayName: 'Ada Agent', active: true },
    { id: 'a2', displayName: 'Bruno Baja', active: false },
  ],
  companies: [{ id: 'c1', name: 'Acme', domains: [] }],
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
  topicId: null,
  assigneeId: 'a1',
  subject: 'No puedo entrar al panel',
  excerpt: 'Hola, desde ayer no puedo iniciar sesión',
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
const NuxtLink = { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' };
const card = (overrides: Partial<TicketListItem> = {}, props: Record<string, unknown> = {}) =>
  mount(KanbanCard, { props: { item: item(overrides), lookup, now: NOW, selected: false, to: { path: '/inbox/tk1', query: { layout: 'kanban' } }, ...props }, global: { stubs: { NuxtLink } } });

// ADR-0064 §6: the card shows the row's data without the status, which the column already says, and no new personal data.
describe('a card of the kanban board', () => {
  // ADR-0191 §4: the figures of the ticket stay, and its contact is nobody's.
  it('says in the place of the subject and of the customer that the data of a ticket was erased', () => {
    const wrapper = card({ subject: null, excerpt: '', erasedAt: '2026-10-07T08:00:00.000Z', statusCategory: 'SOLVED', contact: { contactId: '00000000-0000-7000-8000-000000000000', displayName: 'Erased person', companyId: null } });
    expect(wrapper.get('[data-part="excerpt"]').text()).toBe('Datos eliminados');
    expect(wrapper.get('[data-part="client"]').text()).toBe('Persona eliminada');
  });

  it('leads with the priority tape: the priority and the time since the last message', () => {
    const wrapper = card();
    expect(wrapper.get('[data-part="code"]').text()).toBe('URG');
    expect(wrapper.get('[data-part="wait"]').text()).toBe('12m');
  });

  it('shows the number as the link that opens the ticket, keeping the query of the inbox', () => {
    const wrapper = card();
    const link = wrapper.get('[data-part="number"]');
    expect(link.text()).toBe('IBU-1042');
    expect(JSON.parse(link.attributes('href') ?? '')).toEqual({ path: '/inbox/tk1', query: { layout: 'kanban' } });
  });

  // ADR-0159 §4: the start of the message is only for a ticket with no subject.
  it('shows the subject, or the start of the message in the place of one that is not there', () => {
    expect(card().get('[data-part="subject"]').text()).toBe('No puedo entrar al panel');
    expect(card().find('[data-part="excerpt"]').exists()).toBe(false);
    const bare = card({ subject: null });
    expect(bare.find('[data-part="subject"]').exists()).toBe(false);
    expect(bare.get('[data-part="excerpt"]').text()).toContain('desde ayer');
  });

  it('names the company, the contact and the assignee by name', () => {
    const wrapper = card();
    expect(wrapper.get('[data-part="company"]').text()).toBe('Acme');
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Jane Customer');
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Ada Agent');
  });

  it('says in words that nobody has it, and marks an assignee who is no longer active', () => {
    expect(card({ assigneeId: null }).get('[data-part="assignee"]').text()).toBe(es.inbox.row.unassigned);
    expect(card().get('.card__foot [data-part="agent-mark"]').attributes('data-initials')).toBe('AA');
    expect(card({ assigneeId: 'a2' }).get('[data-part="assignee"]').text()).toBe(`Bruno Baja ${es.inbox.row.inactive}`);
  });

  it('leaves out the company of a contact without one', () => {
    expect(card({ contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: null } }).find('[data-part="company"]').exists()).toBe(false);
  });

  it('shows the SLA badge of a ticket whose target is breached', () => {
    const due = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
    const wrapper = card({ sla: { firstResponse: { state: 'RUNNING', standing: 'BREACHED', dueAt: due(-125), breachedAt: due(-125), metAt: null }, resolution: { state: 'RUNNING', standing: 'ON_TIME', dueAt: due(600), breachedAt: null, metAt: null } } });
    expect(wrapper.get('.card__foot [data-part="sla-badge"] [data-part="sla-text"]').text()).toBe('Vencido hace 2 h 5 min');
    expect(card().find('[data-part="sla-badge"]').exists()).toBe(false);
  });

  it('never shows the status, which the column already says', () => {
    const wrapper = card();
    expect(wrapper.text()).not.toContain('En progreso');
    expect(wrapper.find('[data-part="status"]').exists()).toBe(false);
  });

  it('carries the ticket and its status for the board, and marks the selected and the moving card', () => {
    const wrapper = card({}, { selected: true, moving: true });
    expect(wrapper.attributes('data-ticket-id')).toBe('tk1');
    expect(wrapper.attributes('data-status-id')).toBe('s1');
    expect(wrapper.classes()).toContain('card--selected');
    expect(wrapper.attributes('aria-busy')).toBe('true');
    expect(card().attributes('aria-busy')).toBeUndefined();
  });

  // The link covers the whole card; a link is draggable by itself, so it gives the drag to the card (ADR-0064 §4) instead of dragging its address.
  it('lets the card be dragged, not the link that covers it', () => {
    expect(card().get('[data-part="number"]').attributes('draggable')).toBe('false');
  });

  it('offers a place for the actions of a card', () => {
    const wrapper = mount(KanbanCard, {
      props: { item: item(), lookup, now: NOW, selected: false, to: '/inbox/tk1' },
      slots: { actions: '<button data-part="move">Mover</button>' },
      global: { stubs: { NuxtLink } },
    });
    expect(wrapper.find('[data-part="move"]').exists()).toBe(true);
  });
});

/** A card carries the context menu of its ticket, the same as a row of the table: its «⋯» button in the foot, a right click and Shift+F10 on the card. */
it('names the customer an internal request is about, never the agent who opened it nor the tags of their company (ADR-0147)', () => {
  const wrapper = card({
    source: 'INTERNAL',
    contact: { contactId: 'ct-olga', displayName: 'Olga Opener', companyId: null },
    companyTagIds: ['tg2'],
    originCustomer: { displayName: 'Jane Customer', companyId: 'c1', contactId: null },
  });
  expect([wrapper.get('[data-part="company"]').text(), wrapper.get('[data-part="contact"]').text()]).toEqual(['Acme', 'Jane Customer']);
  expect(wrapper.find('[data-part="item-company-tags"]').exists()).toBe(false);
  expect(wrapper.text()).not.toContain('Olga Opener');
});

describe('the menu of a card', () => {
  const mounted: Array<ReturnType<typeof mount>> = [];
  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount();
    document.body.innerHTML = '';
  });
  const attached = () => {
    const wrapper = mount(KanbanCard, {
      props: { item: item(), lookup, now: NOW, selected: false, to: { path: '/inbox/tk1', query: { layout: 'kanban' } } },
      global: { stubs: { NuxtLink } },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    return wrapper;
  };
  const items = (wrapper: ReturnType<typeof attached>) => wrapper.findAll('[role="menuitem"]');

  it('has its «⋯» button in the foot, named for the ticket', () => {
    expect(attached().get('.card__foot [data-part="ticket-menu"]').attributes('aria-label')).toBe('Más acciones de IBU-1042');
  });

  it('opens the menu instead of the browser\'s on a right click on the card', async () => {
    const wrapper = attached();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
    wrapper.get('[data-part="subject"]').element.dispatchEvent(event);
    await flushPromises();
    expect(event.defaultPrevented).toBe(true);
    expect(items(wrapper).length).toBeGreaterThan(0);
  });

  it('opens it with the ContextMenu key on the focused card and gives the focus back to the card on Escape', async () => {
    const wrapper = attached();
    const link = wrapper.get('[data-part="number"]');
    (link.element as HTMLElement).focus();
    await link.trigger('keydown', { key: 'ContextMenu' });
    await flushPromises();
    expect(document.activeElement).toBe(items(wrapper)[0]?.element);
    await items(wrapper)[0]?.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(document.activeElement).toBe(link.element);
  });
});


/** The assignee of a card is a picker too (the decision of 2026-10-23): the same people as «Asignar a ›» of its menu, through the board's assignments. */
describe('the assignee picker of a card', () => {
  const viewer = { kind: 'AGENT', id: 'a1', displayName: 'Ada Agent', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: ['team'], tenant: { id: 'x', slug: 'default', name: 'Default' } } as unknown as AgentMe;
  const mounted: Array<ReturnType<typeof mount>> = [];
  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount();
    document.body.innerHTML = '';
  });
  function withAssignments(overrides: Partial<TicketListItem> = {}) {
    const assign = vi.fn(() => Promise.resolve(undefined));
    const assignments = createTicketAssignments({ me: () => viewer, lookup: () => lookup, assign, refresh: () => Promise.resolve() });
    const wrapper = mount(KanbanCard, {
      props: { item: item(overrides), lookup, now: NOW, selected: false, to: { path: '/inbox/tk1', query: { layout: 'kanban' } }, assignments },
      global: { stubs: { NuxtLink } },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    return { wrapper, assign };
  }

  it('is a button in the foot, named for the ticket and who has it, that gives the ticket to the one pressed', async () => {
    const { wrapper, assign } = withAssignments();
    const picker = wrapper.get('.card__foot [data-part="assignee-picker"]');
    expect(picker.attributes('aria-label')).toBe('Cambiar el asignado de IBU-1042 (Ada Agent)');
    await picker.trigger('click');
    await flushPromises();
    const choices = wrapper.findAll('[data-part="picker-assign-target"]');
    await choices.find((choice) => choice.text() === es.inbox.row.unassigned)?.trigger('click');
    await flushPromises();
    expect(assign).toHaveBeenCalledWith('tk1', null);
  });

  // ADR-0159 §4: a ticket nobody has is taken with one press, as in the table.
  it('takes a ticket nobody has with one press', async () => {
    const { wrapper, assign } = withAssignments({ assigneeId: null });
    const take = wrapper.get('.card__foot [data-part="take"]');
    expect(take.attributes('aria-label')).toBe('Asignarme IBU-1042');
    await take.trigger('click');
    expect(assign).toHaveBeenCalledWith('tk1', 'a1');
  });

  it('is plain text for a closed ticket, and without the board\'s assignments', () => {
    expect(withAssignments({ statusCategory: 'CLOSED' }).wrapper.find('[data-part="assignee-picker"]').exists()).toBe(false);
    expect(card().find('[data-part="assignee-picker"]').exists()).toBe(false);
  });
});

// ADR-0084 §7: on the board a card has a box that marks its ticket for a bulk action, above the link that covers the card.
describe('the box of a card that marks its ticket', () => {
  it('is there only when the board marks tickets, named with the number, checked as the selection says', () => {
    expect(card().find('[data-part="select"]').exists()).toBe(false);
    const wrapper = card({}, { checkable: true, checked: true });
    const box = wrapper.get<HTMLInputElement>('.ticket-card__check [data-part="select"]');
    expect(box.attributes('aria-label')).toBe('Seleccionar IBU-1042');
    expect(box.element.checked).toBe(true);
  });

  it('is disabled, still named, while the selection is locked', () => {
    const box = card({}, { checkable: true, checked: false, checkLocked: true }).get<HTMLInputElement>('[data-part="select"]');
    expect(box.element.disabled).toBe(true);
    expect(box.attributes('aria-label')).toBe('Seleccionar IBU-1042');
  });

  it('asks for the mark on a press, and for the range with Shift', async () => {
    const wrapper = card({}, { checkable: true, checked: false });
    await wrapper.get('[data-part="select"]').trigger('click');
    await wrapper.get('[data-part="select"]').trigger('click', { shiftKey: true });
    expect(wrapper.emitted('check')).toEqual([[false], [true]]);
  });
});
