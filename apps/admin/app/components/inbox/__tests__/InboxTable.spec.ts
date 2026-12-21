// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import type { PropType } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { AgentMe, CustomField, TicketListItem, WorkflowVersion } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import { createKanbanMoves } from '../../../utils/kanban-moves';
import { createTicketAssignments } from '../../../utils/ticket-assignments';
import { toasts } from '../../../utils/toasts';
import { createWorkflowVersions } from '../../../utils/workflow-versions';
import { createTicketSelection } from '../../../utils/ticket-selection';
import InboxTable from '../InboxTable.vue';

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const lookup = createLookup({ defaultNewStatusId: 's1', statuses: [{ id: 's1', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [], companies: [] });
const item = (id: string, number: string): TicketListItem => ({
  id,
  number,
  productId: 'p',
  ownerTeamId: 'team',
  priority: 'NORMAL',
  source: 'WEB',
  statusId: 's1',
  statusCategory: 'NEW',
  topicId: null,
  assigneeId: null,
  subject: null,
  excerpt: 'x',
  contact: { contactId: 'ct', displayName: 'Jane', companyId: null },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T11:00:00.000Z',
  messageCount: 1,
  discard: null,
  workflowVersion: 1,
  tagIds: [],
  companyTagIds: [],
});
const NuxtLink = defineComponent({
  props: { to: { type: Object as PropType<{ path: string; query: Record<string, string> }>, required: true } },
  setup: (props, { slots }) => () => h('a', { href: `${props.to.path}?${new URLSearchParams(props.to.query).toString()}` }, slots.default?.()),
});
const table = (props: Record<string, unknown> = {}) =>
  mount(InboxTable, {
    props: { items: [item('a', 'IBU-1'), item('b', 'IBU-2')], lookup, now: NOW, selectedId: undefined, ticketLink: (ticket: TicketListItem) => ({ path: `/inbox/${ticket.id}`, query: {} }), ...props },
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });

describe('the table of the inbox', () => {
  // ADR-0159 §2: the tabs sit on the sheet of the list, and stay there when a state takes the place of the table.
  it('holds what the page puts on its sheet, over the table or over the state that takes its place', () => {
    const slots = { top: '<div data-part="on-the-sheet" />' };
    const props = { items: [item('a', 'IBU-1')], lookup, now: NOW, selectedId: undefined, ticketLink: () => ({ path: '/', query: {} }) };
    const full = mount(InboxTable, { props, slots, global: { stubs: { NuxtLink } } });
    expect(full.get('.queue-sheet').find('[data-part="on-the-sheet"]').exists()).toBe(true);
    expect(full.find('table').exists()).toBe(true);
    const empty = mount(InboxTable, { props: { ...props, items: [] }, slots: { ...slots, instead: '<p data-part="nothing" />' }, global: { stubs: { NuxtLink } } });
    expect(empty.get('.queue-sheet').find('[data-part="on-the-sheet"]').exists()).toBe(true);
    expect(empty.get('.queue-sheet').find('[data-part="nothing"]').exists()).toBe(true);
    expect(empty.find('table').exists()).toBe(false);
  });

  // ADR-0102 §5: the compact density is a mode of the whole table; tokens and container rules lay it out (DESIGN.md, Layout › Rows).
  it('says its density, comfortable unless the agent chose compact', () => {
    const comfortable = table();
    expect(comfortable.get('.inbox-table').attributes('data-density')).toBe('comfortable');
    comfortable.unmount();
    const compact = table({ density: 'compact' });
    expect(compact.get('.inbox-table').attributes('data-density')).toBe('compact');
    expect(compact.get('.inbox-table').classes()).toContain('inbox-table--compact');
    compact.unmount();
  });

  describe('while its list loads for the first time', () => {
    const placeholders = (wrapper: ReturnType<typeof table>) => wrapper.findAll('[data-part="row-placeholder"]');

    it('keeps the header and shows static rows that assistive technology does not read', () => {
      const wrapper = table({ items: [], loading: true, menu: true, selection: createTicketSelection() });
      expect(wrapper.findAll('thead th').length).toBeGreaterThan(0);
      expect(placeholders(wrapper).length).toBeGreaterThanOrEqual(3);
      for (const row of placeholders(wrapper)) {
        expect(row.attributes('aria-hidden')).toBe('true');
        expect(row.find('a, button, input').exists()).toBe(false);
      }
      wrapper.unmount();
    });

    it.each([
      ['the inbox', { menu: true, selection: createTicketSelection() }],
      ['a list with no menu and no boxes', {}],
      ['the page of a customer', { hideClient: true }],
      ['the discarded list, where no clock runs', { hideSla: true }],
      ['a list that names products', { products: [{ id: 'p', name: 'Producto' }] }],
    ])('gives every placeholder row one cell per column of %s', (_, props) => {
      const wrapper = table({ items: [], loading: true, ...props });
      const columns = wrapper.findAll('thead th').length;
      expect(placeholders(wrapper).length).toBeGreaterThan(0);
      for (const row of placeholders(wrapper)) expect(row.findAll('td')).toHaveLength(columns);
      wrapper.unmount();
    });

    it('offers no box for every loaded ticket: none is loaded yet', () => {
      const wrapper = table({ items: [], loading: true, selection: createTicketSelection() });
      expect(wrapper.get<HTMLInputElement>('[data-part="select-all"]').element.disabled).toBe(true);
      wrapper.unmount();
    });

    it('shows no placeholder row once it has its list', () => {
      const wrapper = table();
      expect(placeholders(wrapper)).toHaveLength(0);
      wrapper.unmount();
    });
  });

  it('is a table with a name, one row per ticket and its columns in order', () => {
    const wrapper = table();
    expect(wrapper.get('table').attributes('aria-label')).toBe('Tickets');
    expect(wrapper.findAll('tbody tr')).toHaveLength(2);
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual(['Prioridad', 'Ticket', 'SLA', 'Estado', 'Asignado', 'Último mensaje']);
    wrapper.unmount();
  });

  // ADR-0118 §10, ADR-0159 §3: a column per chosen custom field, after the assignee, each cell the row's value as the ticket's «Campos» reads it, empty without one.
  it('adds a column per chosen custom field, with the value of each row', () => {
    const platform = { id: 'f1', key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'app', label: 'App móvil' }], archived: false };
    const urgent = { id: 'f2', key: 'urgent', label: 'Urgente', type: 'CHECKBOX', options: [], archived: false };
    const withValues = { ...item('a', 'IBU-1'), customFields: [{ fieldId: 'f1', key: 'platform', fill: 'MANUAL', value: 'app', label: 'App móvil' }, { fieldId: 'f2', key: 'urgent', fill: 'MANUAL', value: true }] };
    const wrapper = table({ items: [withValues, item('b', 'IBU-2')], fieldColumns: [platform, urgent] });
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual(['Prioridad', 'Ticket', 'SLA', 'Estado', 'Asignado', 'Plataforma', 'Urgente', 'Último mensaje']);
    const cells = (row: number) => wrapper.findAll('tbody tr')[row]!.findAll('td.row__field').map((td) => td.text());
    expect(cells(0)).toEqual(['App móvil', 'Sí']);
    expect(cells(1)).toEqual(['', '']);
    wrapper.unmount();
  });

  it('orders the list by any of its columns, each saying whether it does and asking for the next order when it is pressed', async () => {
    const field = { id: 'f1', label: 'Plan', type: 'TEXT' } as CustomField;
    const heads = Object.fromEntries(['priority', 'subject', 'due', 'status', 'assignee', 'field:f1', 'lastMessage'].map((id) => [id, { direction: id === 'priority' ? 'ascending' : 'none', next: `${id}-next`, words: id }]));
    const wrapper = table({ heads, fieldColumns: [field], menu: true });
    const buttons = wrapper.findAll('thead th button');
    expect(buttons.map((button) => button.text())).toEqual([es.inbox.table.priority, es.inbox.table.summary, es.inbox.table.sla, es.inbox.table.status, es.inbox.table.assignee, 'Plan', es.inbox.table.lastMessage]);
    expect(wrapper.findAll('thead th[aria-sort]').map((head) => head.attributes('aria-sort'))).toEqual(['ascending', 'none', 'none', 'none', 'none', 'none', 'none']);
    for (const button of buttons) await button.trigger('click');
    expect(wrapper.emitted('order')).toEqual(['priority', 'subject', 'due', 'status', 'assignee', 'field:f1', 'lastMessage'].map((id) => [`${id}-next`]));
    wrapper.unmount();
  });

  it('leaves as plain text the head of a column that cannot order this list', () => {
    const wrapper = table({ heads: { priority: { direction: 'none', next: 'priority', words: '' } } });
    expect(wrapper.findAll('thead th button').map((button) => button.text())).toEqual([es.inbox.table.priority]);
    expect(wrapper.get('thead').text()).toContain(es.inbox.table.sla);
    wrapper.unmount();
  });

  it('passes on that the rows leave the company out when the page is about it', () => {
    const withCompany = { ...item('a', 'IBU-1'), contact: { contactId: 'ct', displayName: 'Jane', companyId: 'c1' } };
    const named = createLookup({ defaultNewStatusId: 's1', statuses: [{ id: 's1', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [], companies: [{ id: 'c1', name: 'Acme', domains: [] }] });
    const plain = table({ items: [withCompany], lookup: named });
    const about = table({ items: [withCompany], lookup: named, hideCompany: true });
    expect(plain.get('[data-part="company"]').text()).toBe('Acme');
    expect(about.find('[data-part="company"]').exists()).toBe(false);
    expect(about.get('[data-part="client"]').text()).toBe('Jane');
    plain.unmount();
    about.unmount();
  });

  it('marks only the selected ticket', () => {
    const wrapper = table({ selectedId: 'b' });
    expect(wrapper.findAll('tbody tr').map((row) => row.attributes('aria-selected'))).toEqual(['false', 'true']);
    wrapper.unmount();
  });

  it('links each row where the screen says: the link of a ticket is built by whoever shows the table', () => {
    const ticketLink = vi.fn((ticket: TicketListItem) => ({ path: `/mine/${ticket.id}`, query: { priority: 'URGENT' } }));
    const wrapper = table({ ticketLink });
    expect(wrapper.findAll('tbody a').map((a) => a.attributes('href'))).toEqual(['/mine/a?priority=URGENT', '/mine/b?priority=URGENT']);
    expect(ticketLink.mock.calls.map(([ticket]) => ticket.id)).toEqual(['a', 'b']);
    wrapper.unmount();
  });
});

/** Outside the inbox (the page of a company, of a contact) the same table shows tickets of every product of the viewer, in an order nobody toggles. */
describe('the menus of the rows of the inbox', () => {
  it('gives every row its menu and the table a last column for it, named for assistive technology', () => {
    const wrapper = table({ menu: true });
    expect(wrapper.findAll('thead th')).toHaveLength(7);
    expect(wrapper.findAll('thead th').at(-1)?.text()).toBe(es.inbox.table.actions);
    expect(wrapper.findAll('tbody [data-part="ticket-menu"]')).toHaveLength(2);
    wrapper.unmount();
  });

  it('has none unless the screen asks for them', () => {
    const wrapper = table();
    expect(wrapper.find('[data-part="ticket-menu"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

/** ADR-0064 §4 in the table: «Cambiar estado» in the menu of a row moves its ticket through the same moves as the board, waiting for the API, and the result is said. */
describe('changing a status from the table', () => {
  const statuses = [
    { id: 's1', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null },
    { id: 's2', name: 'Resuelto', category: 'SOLVED', archived: false, syncRole: null },
  ] as const;
  const moveLookup = createLookup({ defaultNewStatusId: 's1', statuses: [...statuses], topics: [], teams: [], agents: [], companies: [] });
  const WORKFLOW = { id: 'w1', number: 1, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [{ fromStatusId: 's1', toStatusId: 's2', conditions: {}, validators: [] }] } as unknown as WorkflowVersion;
  const refusal = (code: string, reason?: string) => Object.assign(new Error(code), { data: { statusCode: 409, data: { code, ...(reason !== undefined && { reason }) } } });

  function setup(transition: () => Promise<unknown> = () => Promise.resolve(undefined)) {
    const fetchVersion = vi.fn(() => Promise.resolve(WORKFLOW));
    const refresh = vi.fn(() => Promise.resolve());
    const transitionSpy = vi.fn(transition);
    const moves = createKanbanMoves({ workflows: createWorkflowVersions(fetchVersion), lookup: () => moveLookup, transition: transitionSpy, refresh });
    const wrapper = table({ lookup: moveLookup, menu: true, moves });
    return { wrapper, fetchVersion, refresh, transition: transitionSpy };
  }
  async function moveFirstRow(wrapper: ReturnType<typeof table>): Promise<void> {
    const row = wrapper.get('[data-ticket-id="a"]');
    await row.get('[data-part="ticket-menu"]').trigger('click');
    await flushPromises();
    await row.get('[data-part="menu-change-status"]').trigger('click');
    await flushPromises();
    await row.get('[data-part="move-target"][data-status-id="s2"]').trigger('click');
    await flushPromises();
  }

  it('reads the workflow versions of the rows ahead, once per version', async () => {
    const { wrapper, fetchVersion } = setup();
    await flushPromises();
    expect(fetchVersion).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('moves the ticket of a row through the API, then reads the list again and says so aloud', async () => {
    const { wrapper, transition, refresh } = setup();
    await moveFirstRow(wrapper);
    expect(transition).toHaveBeenCalledWith('a', 's2');
    expect(refresh).toHaveBeenCalled();
    const announcer = wrapper.get('[data-part="move-announcer"]');
    expect(announcer.attributes('aria-live')).toBe('polite');
    expect(announcer.text()).toBe('IBU-1 se movió a Resuelto.');
    wrapper.unmount();
  });

  it('says a refusal in an alert with the reason of the API, the open escalations when that is the validator (golden rule 6)', async () => {
    toasts.value = [];
    const { wrapper } = setup(() => Promise.reject(refusal('TRANSITION_VALIDATION_FAILED', 'NO_OPEN_ESCALATIONS')));
    await moveFirstRow(wrapper);
    expect(toasts.value).toEqual([expect.objectContaining({ kind: 'error', message: `IBU-1 no se movió a Resuelto: ${es.escalations.panel.solvedBlocked}` })]);
    expect(wrapper.get('[data-part="move-announcer"]').text()).toBe(''); // the alert says it; the polite region does not say it twice
    wrapper.unmount();
  });
});

/** ADR-0063 §3 in the table: «Asignar a» in the menu of a row gives its ticket to someone through the assignments of the page, waiting for the API; the result is said. */
describe('assigning a ticket from the table', () => {
  const people = createLookup({ defaultNewStatusId: 's1', statuses: [{ id: 's1', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [{ id: 'me', displayName: 'Ada', active: true }, { id: 'bo', displayName: 'Bruno', active: true }], companies: [] });
  const viewer = { kind: 'AGENT', id: 'me', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: ['team'], tenant: { id: 'x', slug: 'default', name: 'Default' } } as unknown as AgentMe;

  function setup(assign: () => Promise<unknown> = () => Promise.resolve(undefined)) {
    const refresh = vi.fn(() => Promise.resolve());
    const assignSpy = vi.fn(assign);
    const assignments = createTicketAssignments({ me: () => viewer, lookup: () => people, assign: assignSpy, refresh });
    const wrapper = table({ lookup: people, menu: true, assignments });
    return { wrapper, refresh, assign: assignSpy };
  }
  async function assignFirstRow(wrapper: ReturnType<typeof table>, agentId: string): Promise<void> {
    const row = wrapper.get('[data-ticket-id="a"]');
    await row.get('[data-part="ticket-menu"]').trigger('click');
    await flushPromises();
    await row.get('[data-part="menu-assign"]').trigger('click');
    await flushPromises();
    await row.get(`[data-part="assign-target"][data-agent-id="${agentId}"]`).trigger('click');
    await flushPromises();
  }

  it('gives the ticket of a row to the one pressed, then reads the list again and says so in the polite region of the moves', async () => {
    const { wrapper, assign, refresh } = setup();
    await assignFirstRow(wrapper, 'me');
    expect(assign).toHaveBeenCalledWith('a', 'me');
    expect(refresh).toHaveBeenCalled();
    const announcer = wrapper.get('[data-part="move-announcer"]');
    expect(announcer.attributes('aria-live')).toBe('polite');
    expect(announcer.text()).toBe('IBU-1 quedó asignado a Ada.');
    wrapper.unmount();
  });

  it('says a refusal in an alert with the words of its code', async () => {
    toasts.value = [];
    const { wrapper } = setup(() => Promise.reject(Object.assign(new Error('refused'), { data: { statusCode: 403, data: { code: 'ASSIGNMENT_NOT_ALLOWED' } } })));
    await assignFirstRow(wrapper, 'bo');
    expect(toasts.value).toEqual([expect.objectContaining({ kind: 'error', message: `IBU-1 no se pudo asignar: ${es.errors.ASSIGNMENT_NOT_ALLOWED}` })]);
    expect(wrapper.get('[data-part="move-announcer"]').text()).toBe('');
    wrapper.unmount();
  });
});

describe('the table of the inbox outside the inbox', () => {
  const products = [{ id: 'p', name: 'Producto Uno' }];

  it('takes the name the screen gives it', () => {
    const wrapper = table({ label: 'Tickets de la empresa' });
    expect(wrapper.get('table').attributes('aria-label')).toBe('Tickets de la empresa');
    wrapper.unmount();
  });

  it('offers no order when the screen gives it none', () => {
    const wrapper = table();
    expect(wrapper.find('thead button').exists()).toBe(false);
    expect(wrapper.get('thead th').text()).toBe(es.inbox.table.priority);
    expect(wrapper.get('thead th').attributes('aria-sort')).toBeUndefined();
    wrapper.unmount();
  });

  it('says the product of each ticket when given the products, a dash for one the viewer cannot name', () => {
    const wrapper = table({ products, items: [item('a', 'IBU-1'), { ...item('b', 'ZZZ-1'), productId: 'unknown' }] });
    expect(wrapper.findAll('thead th').map((th) => th.text())).toContain(es.contacts.history.columns.product);
    expect(wrapper.findAll('tbody [data-part="product"]').map((cell) => cell.text())).toEqual(['Producto Uno', '—']);
    wrapper.unmount();
    expect(table().find('[data-part="product"]').exists()).toBe(false);
  });

  it('leaves the client out on a screen that is about one customer', () => {
    const wrapper = table({ hideClient: true });
    expect(wrapper.find('[data-part="contact"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('has no SLA column where no clock runs, as on the discarded list', () => {
    const wrapper = table({ hideSla: true });
    expect(wrapper.findAll('thead th').map((th) => th.text())).not.toContain(es.inbox.table.sla);
    expect(wrapper.find('.row__clock').exists()).toBe(false);
    wrapper.unmount();
  });

  it('names each ticket from the directory of its own product when given one per product', () => {
    const other = createLookup({ defaultNewStatusId: 's9', statuses: [{ id: 's9', name: 'En curso', category: 'OPEN', archived: false, syncRole: null }], topics: [], teams: [], agents: [{ id: 'a9', displayName: 'Bea Otra', active: true }], companies: [] });
    const wrapper = table({ lookups: new Map([['p2', other]]), items: [item('a', 'IBU-1'), { ...item('b', 'DOS-1'), productId: 'p2', statusId: 's9', statusCategory: 'OPEN', assigneeId: 'a9' }] });
    const rows = wrapper.findAll('tbody tr');
    expect(rows[0]?.get('.row__seal [data-part="status"]').text()).toBe('Nuevo');
    expect(rows[1]?.get('.row__seal [data-part="status"]').text()).toBe('En curso');
    expect(rows[1]?.get('[data-part="assignee"]').text()).toBe('Bea Otra');
    wrapper.unmount();
  });

  it('names a status no directory knows yet by its category when asked to', () => {
    const wrapper = table({ statusFallback: 'category', items: [{ ...item('a', 'IBU-1'), statusId: 'elsewhere', statusCategory: 'OPEN' }] });
    expect(wrapper.get('tbody .row__seal [data-part="status"]').text()).toBe(es.tickets.category.OPEN);
    wrapper.unmount();
  });
});

// ADR-0084 §7: the inbox marks tickets for a bulk action: a box per row, Shift+click for a range in the order of the table, and a box in the header for every loaded ticket.
describe('the selection of the table', () => {
  const items = [item('a', 'IBU-1'), item('b', 'IBU-2'), item('c', 'IBU-3')];
  const boxes = (wrapper: ReturnType<typeof table>) => wrapper.findAll<HTMLInputElement>('tbody [data-part="select"]');

  it('has no boxes without a selection, as on the page of a company', () => {
    const wrapper = table({ items });
    expect(wrapper.find('[data-part="select"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="select-all"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('marks a ticket, then the range up to another with Shift, in the order of the table', async () => {
    const selection = createTicketSelection();
    const wrapper = table({ items, selection });
    await boxes(wrapper)[2]!.trigger('click');
    await boxes(wrapper)[0]!.trigger('click', { shiftKey: true });
    expect(selection.state.ids).toEqual(['c', 'b', 'a']);
    await flushPromises();
    expect(boxes(wrapper).map((box) => box.element.checked)).toEqual([true, true, true]);
    wrapper.unmount();
  });

  it('disables every box, the header one included, while the selection is locked', () => {
    const selection = createTicketSelection();
    selection.lock(true);
    const wrapper = table({ items, selection });
    expect(wrapper.findAll<HTMLInputElement>('[data-part="select"]').every((box) => box.element.disabled)).toBe(true);
    expect(wrapper.get<HTMLInputElement>('[data-part="select-all"]').element.disabled).toBe(true);
    wrapper.unmount();
  });

  it('marks every loaded ticket from the header, and unmarks them when all are marked', async () => {
    const selection = createTicketSelection();
    const wrapper = table({ items, selection });
    const all = wrapper.get<HTMLInputElement>('thead [data-part="select-all"]');
    expect(all.attributes('aria-label')).toBe(es.inbox.selection.selectAllLoaded);
    selection.toggle('b');
    await flushPromises();
    expect(all.element.indeterminate).toBe(true);
    await all.trigger('click');
    expect(selection.state.ids).toEqual(['b', 'a', 'c']);
    await flushPromises();
    expect(all.element.checked).toBe(true);
    await all.trigger('click');
    expect(selection.state.ids).toEqual([]);
    wrapper.unmount();
  });

  it('takes a Shift+click on the target of the header box, which Chromium drops when it extends a text selection, as a press on the box', async () => {
    const selection = createTicketSelection();
    const wrapper = table({ items, selection });
    const target = wrapper.get('thead .col-check__target');
    const all = wrapper.get<HTMLInputElement>('thead [data-part="select-all"]');
    const press = new MouseEvent('click', { shiftKey: true, bubbles: true, cancelable: true });
    target.element.dispatchEvent(press);
    expect(press.defaultPrevented, 'the target handles it, so no browser passes it on for a second press').toBe(true);
    expect(selection.state.ids).toEqual(['a', 'b', 'c']);
    await flushPromises();
    expect(all.element.checked).toBe(true);
    await target.trigger('click', { shiftKey: true });
    expect(selection.state.ids).toEqual([]);
    await flushPromises();
    expect(all.element.checked).toBe(false);
    wrapper.unmount();
  });

  it('ignores a Shift+click on the target of the header box while the selection is locked', async () => {
    const selection = createTicketSelection();
    selection.lock(true);
    const wrapper = table({ items, selection });
    await wrapper.get('thead .col-check__target').trigger('click', { shiftKey: true });
    expect(selection.state.ids).toEqual([]);
    wrapper.unmount();
  });
});
