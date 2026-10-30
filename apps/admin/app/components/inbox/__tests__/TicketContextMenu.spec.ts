// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import type { AgentMe, Status, TicketListItem, WorkflowVersion } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import { createKanbanMoves } from '../../../utils/kanban-moves';
import { createTicketAssignments } from '../../../utils/ticket-assignments';
import { toasts } from '../../../utils/toasts';
import { createWorkflowVersions } from '../../../utils/workflow-versions';
import TicketContextMenu from '../TicketContextMenu.vue';

const item = (overrides: Partial<TicketListItem> = {}): TicketListItem => ({
  id: 't1',
  number: 'UNO-1',
  productId: 'p',
  ownerTeamId: 'team',
  priority: 'NORMAL',
  source: 'WEB',
  statusId: 's-new',
  statusCategory: 'NEW',
  topicId: null,
  assigneeId: null,
  subject: 'Sin acceso',
  excerpt: '',
  contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: null },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T08:00:00.000Z',
  messageCount: 1,
  discard: null,
  workflowVersion: 1,
  tagIds: [],
  companyTagIds: [],
  ...overrides,
});
const TO = { path: '/inbox/t1', query: { layout: 'kanban' } };

const mounted: Array<ReturnType<typeof mount>> = [];
// The copy tests replace the browser's clipboard; it is put back after each one, so no other test sees the stub.
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;
beforeEach(() => {
  writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  toasts.value = [];
});
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.innerHTML = '';
  if (clipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard');
  else Object.defineProperty(navigator, 'clipboard', clipboard);
});

function menu(props: Record<string, unknown> = {}) {
  const wrapper = mount(TicketContextMenu, {
    props: { item: item(), to: TO, ...props },
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' } } },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
}
const trigger = (wrapper: ReturnType<typeof menu>) => wrapper.get('[data-part="ticket-menu"]');
const items = (wrapper: ReturnType<typeof menu>) => wrapper.findAll('[role="menuitem"]');
const item$ = (wrapper: ReturnType<typeof menu>, part: string) => wrapper.get(`[data-part="${part}"]`);

/** The context menu of a ticket of the inbox: the same menu behind its «⋯» button, a right click, Shift+F10 and a long press (the row and the card open it at a point). */
describe('the menu of a ticket in the inbox', () => {
  it('is a «⋯» button named for the ticket that opens a menu, closed at first', () => {
    const wrapper = menu();
    expect(trigger(wrapper).attributes('aria-label')).toBe('Más acciones de UNO-1');
    expect(trigger(wrapper).attributes('aria-haspopup')).toBe('menu');
    expect(trigger(wrapper).attributes('aria-expanded')).toBe('false');
    expect(items(wrapper)).toHaveLength(0);
  });

  it('opens a menu of its actions, in order, with the focus on the first one', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="menu-panel"]').attributes('role')).toBe('menu');
    expect(items(wrapper).map((entry) => entry.text())).toEqual([es.inbox.menu.open, es.inbox.menu.openInNewTab, es.inbox.menu.copyUrl, es.inbox.menu.copyNumber]);
    expect(document.activeElement).toBe(items(wrapper)[0]?.element);
  });

  it('opens the ticket where its row does, and in another tab of the browser', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    expect(item$(wrapper, 'menu-open').attributes('href')).toBe(JSON.stringify(TO));
    const tab = item$(wrapper, 'menu-open-tab');
    expect(tab.attributes('href')).toBe(JSON.stringify(TO));
    expect(tab.attributes('target')).toBe('_blank');
    expect(tab.attributes('rel')).toBe('noopener');
  });

  it('copies the whole address of the ticket, says so, and gives the focus back to its button', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await item$(wrapper, 'menu-copy-url').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/inbox/t1`);
    expect(toasts.value).toEqual([expect.objectContaining({ kind: 'success', message: 'URL de UNO-1 copiada.' })]);
    expect(items(wrapper)).toHaveLength(0);
    expect(document.activeElement).toBe(trigger(wrapper).element);
  });

  it('copies the number of the ticket and says so', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await item$(wrapper, 'menu-copy-number').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('UNO-1');
    expect(toasts.value).toEqual([expect.objectContaining({ kind: 'success', message: 'UNO-1 copiado.' })]);
  });

  it('says so when the browser refuses the clipboard', async () => {
    writeText.mockRejectedValue(new Error('NotAllowedError'));
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await item$(wrapper, 'menu-copy-number').trigger('click');
    await flushPromises();
    expect(toasts.value).toEqual([expect.objectContaining({ kind: 'error', message: es.inbox.menu.copyFailed })]);
  });

  it('opens at a point for whoever hangs it from a row or a card, and gives the focus back to what they say', async () => {
    const wrapper = menu();
    const link = document.createElement('a');
    link.href = '#row';
    document.body.append(link);
    await (wrapper.vm as unknown as { openAt: (point?: { x: number; y: number }, back?: HTMLElement | null) => Promise<void> }).openAt({ x: 30, y: 40 }, link);
    await nextTick();
    expect(items(wrapper)).toHaveLength(4);
    expect(document.activeElement).toBe(items(wrapper)[0]?.element);
    await items(wrapper)[0]?.trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(items(wrapper)).toHaveLength(0);
    expect(document.activeElement).toBe(link);
  });
});

/**
 * «Cambiar estado ›» (ADR-0064 §4, §7): the destinations of the ticket's own workflow version, the same a drag on the board highlights, in a submenu. A press asks the API through the
 * moves of the screen (`createKanbanMoves`), which waits for the answer and announces it; a ticket with nowhere to go, or that never moves (discarded, closed), says so in words.
 */
describe('changing the status from the menu of a ticket', () => {
  const status = (id: string, name: string, category: Status['category']): Status => ({ id, name, category, archived: false, syncRole: null });
  const lookup = createLookup({
    defaultNewStatusId: 's-new',
    statuses: [status('s-new', 'Nuevo', 'NEW'), status('s-open', 'En progreso', 'OPEN'), status('s-done', 'Resuelto', 'SOLVED')],
    topics: [],
    teams: [],
    agents: [],
    companies: [],
  });
  const edge = (fromStatusId: string, toStatusId: string) => ({ fromStatusId, toStatusId, conditions: {}, validators: [] });
  const WORKFLOW = { id: 'w1', number: 1, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [edge('s-new', 's-done'), edge('s-new', 's-open')] } as unknown as WorkflowVersion;

  function withMoves(fetch: () => Promise<WorkflowVersion> = () => Promise.resolve(WORKFLOW), ticket: TicketListItem = item()) {
    const transition = vi.fn<(ticketId: string, statusId: string) => Promise<unknown>>(() => Promise.resolve(undefined));
    const moves = createKanbanMoves({ workflows: createWorkflowVersions(fetch), lookup: () => lookup, transition, refresh: () => Promise.resolve() });
    return { wrapper: menu({ item: ticket, moves }), transition, moves };
  }
  const parent = (wrapper: ReturnType<typeof menu>) => wrapper.get('[data-part="menu-change-status"]');
  const targets = (wrapper: ReturnType<typeof menu>) => wrapper.findAll('[data-part="move-target"]');
  async function openSubmenu(wrapper: ReturnType<typeof menu>): Promise<void> {
    await trigger(wrapper).trigger('click');
    await flushPromises();
    await parent(wrapper).trigger('click');
    await flushPromises();
  }

  it('is one more item, last, that says it opens a submenu', async () => {
    const { wrapper } = withMoves();
    await trigger(wrapper).trigger('click');
    expect(items(wrapper).at(-1)?.text()).toContain(es.inbox.menu.changeStatus);
    expect(parent(wrapper).attributes('aria-haspopup')).toBe('menu');
    expect(parent(wrapper).attributes('aria-expanded')).toBe('false');
    expect(targets(wrapper)).toHaveLength(0);
  });

  it('lists the destinations of its workflow in their order, with the focus on the first, and moves the ticket to the one pressed', async () => {
    const { wrapper, transition } = withMoves();
    await openSubmenu(wrapper);
    expect(parent(wrapper).attributes('aria-expanded')).toBe('true');
    expect(wrapper.get('[data-part="status-menu"]').attributes('role')).toBe('menu');
    expect(wrapper.get('[data-part="status-menu"]').attributes('aria-label')).toBe('Cambiar el estado de UNO-1');
    expect(targets(wrapper).map((target) => target.text())).toEqual(['En progreso', 'Resuelto']);
    expect(targets(wrapper).map((target) => target.attributes('data-status-id'))).toEqual(['s-open', 's-done']);
    expect(document.activeElement).toBe(targets(wrapper)[0]?.element);
    await targets(wrapper)[1]?.trigger('click');
    await flushPromises();
    expect(transition).toHaveBeenCalledWith('t1', 's-done');
    expect(items(wrapper)).toHaveLength(0); // the menu closes once the move is asked for
  });

  it('opens with ArrowRight (Enter and Space press it) and closes with ArrowLeft or Escape, back on its item, the menu still open', async () => {
    const { wrapper } = withMoves();
    await trigger(wrapper).trigger('click');
    await flushPromises();
    (parent(wrapper).element as HTMLElement).focus();
    await parent(wrapper).trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(document.activeElement).toBe(targets(wrapper)[0]?.element);
    await targets(wrapper)[0]?.trigger('keydown', { key: 'ArrowDown' });
    expect(document.activeElement).toBe(targets(wrapper)[1]?.element);
    await targets(wrapper)[1]?.trigger('keydown', { key: 'ArrowDown' });
    expect(document.activeElement).toBe(targets(wrapper)[0]?.element); // around, inside the submenu
    await targets(wrapper)[0]?.trigger('keydown', { key: 'ArrowLeft' });
    await flushPromises();
    expect(targets(wrapper)).toHaveLength(0);
    expect(document.activeElement).toBe(parent(wrapper).element);
    await parent(wrapper).trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    await targets(wrapper)[0]?.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(targets(wrapper)).toHaveLength(0);
    expect(items(wrapper).length).toBeGreaterThan(0);
    expect(document.activeElement).toBe(parent(wrapper).element);
  });

  it.each([
    ['while the destinations are read', () => new Promise<WorkflowVersion>(() => undefined), item(), es.inbox.kanban.move.loading],
    ['when they could not be read', () => Promise.reject(new Error('offline')), item(), es.inbox.kanban.move.failed],
    ['when the ticket is in no workflow', undefined, item({ workflowVersion: null }), es.inbox.kanban.move.none],
    ['for a discarded ticket, which never moves', undefined, item({ discard: { reason: 'SPAM', discardedAt: '2026-10-08T08:00:00.000Z' } }), es.inbox.menu.still.discarded],
    ['for a closed ticket, which never moves', undefined, item({ statusCategory: 'CLOSED' }), es.inbox.menu.still.closed],
  ])('says so %s, with no destination to press', async (_, fetch, ticket, text) => {
    const { wrapper, transition } = withMoves(fetch, ticket);
    await openSubmenu(wrapper);
    expect(targets(wrapper)).toHaveLength(0);
    expect(wrapper.get('[data-part="move-note"]').text()).toBe(text);
    expect(transition).not.toHaveBeenCalled();
  });

  it('has no status to change on a screen that gives it no moves', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    expect(wrapper.find('[data-part="menu-change-status"]').exists()).toBe(false);
  });
});


/**
 * «Asignar a ›» (ADR-0063 §3): who the ticket can be given to, the same the detail offers, in a submenu beside «Cambiar estado ›»: «Asignarme» first, the other active agents of the
 * product, «Sin asignar»; the current one marked. A press asks the API through the assignments of the screen (`createTicketAssignments`), which waits for the answer and announces it.
 */
describe('assigning a ticket from its menu', () => {
  const agent = (id: string, displayName: string, active = true) => ({ id, displayName, active });
  const lookup = createLookup({ defaultNewStatusId: 's-new', statuses: [], topics: [], teams: [], agents: [agent('me', 'Ada'), agent('bo', 'Bruno'), agent('gone', 'Gonzalo', false)], companies: [] });
  const viewer = { kind: 'AGENT', id: 'me', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: ['team'], tenant: { id: 'x', slug: 'default', name: 'Default' } } as unknown as AgentMe;

  function withAssignments(ticket: TicketListItem = item()) {
    const assign = vi.fn<(ticketId: string, agentId: string | null) => Promise<unknown>>(() => Promise.resolve(undefined));
    const assignments = createTicketAssignments({ me: () => viewer, lookup: () => lookup, assign, refresh: () => Promise.resolve() });
    return { wrapper: menu({ item: ticket, assignments }), assign };
  }
  const parent = (wrapper: ReturnType<typeof menu>) => wrapper.get('[data-part="menu-assign"]');
  const choices = (wrapper: ReturnType<typeof menu>) => wrapper.findAll('[data-part="assign-target"]');
  async function openSubmenu(wrapper: ReturnType<typeof menu>): Promise<void> {
    await trigger(wrapper).trigger('click');
    await flushPromises();
    await parent(wrapper).trigger('click');
    await flushPromises();
  }

  it('is one more item, last, that says it opens a submenu', async () => {
    const { wrapper } = withAssignments();
    await trigger(wrapper).trigger('click');
    expect(items(wrapper).at(-1)?.text()).toContain(es.inbox.menu.assignTo);
    expect(parent(wrapper).attributes('aria-haspopup')).toBe('menu');
    expect(parent(wrapper).attributes('aria-expanded')).toBe('false');
  });

  it('lists «Asignarme», the others and «Sin asignar», the current one checked, with the focus on the first, and gives the ticket to the one pressed', async () => {
    const { wrapper, assign } = withAssignments(item({ assigneeId: 'bo' }));
    await openSubmenu(wrapper);
    const submenu = wrapper.get('[data-part="assign-menu"]');
    expect(submenu.attributes('role')).toBe('menu');
    expect(submenu.attributes('aria-label')).toBe('Asignar UNO-1 a');
    expect(choices(wrapper).map((choice) => choice.text())).toEqual([es.inbox.assign.me, 'Bruno', es.inbox.row.unassigned]);
    expect(choices(wrapper).map((choice) => choice.attributes('role'))).toEqual(['menuitemradio', 'menuitemradio', 'menuitemradio']);
    expect(choices(wrapper).map((choice) => choice.attributes('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(document.activeElement).toBe(choices(wrapper)[0]?.element);
    await choices(wrapper)[0]?.trigger('click');
    await flushPromises();
    expect(assign).toHaveBeenCalledWith('t1', 'me');
    expect(items(wrapper)).toHaveLength(0); // the menu closes once the assignment is asked for
  });

  it('takes the ticket away from who has it with «Sin asignar»', async () => {
    const { wrapper, assign } = withAssignments(item({ assigneeId: 'bo' }));
    await openSubmenu(wrapper);
    await choices(wrapper).at(-1)?.trigger('click');
    await flushPromises();
    expect(assign).toHaveBeenCalledWith('t1', null);
  });

  it('shows a current assignee who is no longer active, marked and not pressable', async () => {
    const { wrapper } = withAssignments(item({ assigneeId: 'gone' }));
    await openSubmenu(wrapper);
    const gone = choices(wrapper).find((choice) => choice.attributes('data-agent-id') === 'gone');
    expect(gone?.text()).toBe(`Gonzalo ${es.inbox.row.inactive}`);
    expect(gone?.attributes('aria-checked')).toBe('true');
    expect(gone?.attributes('disabled')).toBeDefined();
  });

  it('says the people are read while the signed-in agent is not, then lists them, «Asignarme» first', async () => {
    const signedIn = ref<AgentMe>();
    const assignments = createTicketAssignments({ me: () => signedIn.value, lookup: () => lookup, assign: () => Promise.resolve(), refresh: () => Promise.resolve() });
    const wrapper = menu({ item: item({ assigneeId: 'gone' }), assignments });
    await openSubmenu(wrapper);
    expect(wrapper.get('[data-part="assign-note"]').text()).toBe(es.inbox.assign.loading);
    expect(choices(wrapper)).toHaveLength(0);
    signedIn.value = viewer;
    await flushPromises();
    expect(wrapper.find('[data-part="assign-note"]').exists()).toBe(false);
    expect(choices(wrapper).map((choice) => choice.attributes('data-agent-id'))).toEqual(['me', 'bo', 'gone', 'none']);
  });

  it('keeps its own arrows, and closes back onto its item', async () => {
    const { wrapper } = withAssignments();
    await trigger(wrapper).trigger('click');
    await flushPromises();
    (parent(wrapper).element as HTMLElement).focus();
    await parent(wrapper).trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(document.activeElement).toBe(choices(wrapper)[0]?.element);
    await choices(wrapper)[0]?.trigger('keydown', { key: 'End' });
    expect(document.activeElement).toBe(choices(wrapper).at(-1)?.element);
    await choices(wrapper).at(-1)?.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(choices(wrapper)).toHaveLength(0);
    expect(document.activeElement).toBe(parent(wrapper).element);
  });

  it('opens one submenu at a time: «Asignar a» closes «Cambiar estado», which comes before it', async () => {
    const moves = createKanbanMoves({ workflows: createWorkflowVersions(() => new Promise<WorkflowVersion>(() => undefined)), lookup: () => lookup, transition: () => Promise.resolve(), refresh: () => Promise.resolve() });
    const assignments = createTicketAssignments({ me: () => viewer, lookup: () => lookup, assign: () => Promise.resolve(), refresh: () => Promise.resolve() });
    const wrapper = menu({ moves, assignments });
    await trigger(wrapper).trigger('click');
    await flushPromises();
    expect(items(wrapper).slice(-2).map((entry) => entry.attributes('data-part'))).toEqual(['menu-change-status', 'menu-assign']);
    await wrapper.get('[data-part="menu-change-status"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="status-menu"]').exists()).toBe(true);
    await parent(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="status-menu"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="assign-menu"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="menu-change-status"]').attributes('aria-expanded')).toBe('false');
  });

  it.each([
    ['discarded', item({ discard: { reason: 'SPAM', discardedAt: '2026-10-08T08:00:00.000Z' } }), es.inbox.assign.still.discarded],
    ['closed', item({ statusCategory: 'CLOSED' }), es.inbox.assign.still.closed],
  ])('says in words that a %s ticket takes no assignee', async (_, ticket, text) => {
    const { wrapper, assign } = withAssignments(ticket);
    await openSubmenu(wrapper);
    expect(choices(wrapper)).toHaveLength(0);
    expect(wrapper.get('[data-part="assign-note"]').text()).toBe(text);
    expect(assign).not.toHaveBeenCalled();
  });

  it('has no assignee to change on a screen that gives it no assignments', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    expect(wrapper.find('[data-part="menu-assign"]').exists()).toBe(false);
  });
});
