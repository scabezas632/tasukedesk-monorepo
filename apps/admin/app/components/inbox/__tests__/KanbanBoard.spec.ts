// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { DOMWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { AgentMe, Status, TicketListItem, WorkflowVersion } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import { createKanbanBoard } from '../../../utils/kanban-board';
import { createKanbanMoves } from '../../../utils/kanban-moves';
import { createTicketAssignments } from '../../../utils/ticket-assignments';
import { createWorkflowVersions } from '../../../utils/workflow-versions';
import { createTicketSelection } from '../../../utils/ticket-selection';
import KanbanBoard from '../KanbanBoard.vue';

/**
 * ADR-0064 §4 and §7: a card moves by dragging it to a column or with «Cambiar estado» in its menu (what «Mover a…» was). Only the destinations of the ticket's own workflow version take the drop, the card waits for the API,
 * a refusal leaves it where it was with the reason in words, and the result is announced.
 */
const status = (id: string, name: string, category: Status['category'], archived = false): Status => ({ id, name, category, archived, syncRole: null });
const STATUSES = [status('s-new', 'Nuevo', 'NEW'), status('s-open', 'En progreso', 'OPEN'), status('s-hold', 'En espera', 'ON_HOLD'), status('s-old', 'Antiguo', 'OPEN', true)];
const lookup = createLookup({ defaultNewStatusId: 's-new', statuses: STATUSES, topics: [], teams: [], agents: [{ id: 'me', displayName: 'Ada', active: true }, { id: 'bo', displayName: 'Bruno', active: true }], companies: [] });
const viewer = { kind: 'AGENT', id: 'me', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: ['team'], tenant: { id: 'x', slug: 'default', name: 'Default' } } as unknown as AgentMe;
const edge = (fromStatusId: string, toStatusId: string) => ({ fromStatusId, toStatusId, conditions: {}, validators: [] });
const WORKFLOW = { id: 'w1', number: 1, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [edge('s-new', 's-open'), edge('s-new', 's-old')] } as unknown as WorkflowVersion;
const item = (id: string, number: string, statusId: string, workflowVersion: number | null = 1): TicketListItem => ({
  id,
  number,
  productId: 'p',
  ownerTeamId: 'team',
  priority: 'NORMAL',
  source: 'WEB',
  statusId,
  statusCategory: 'NEW',
  topicId: null,
  assigneeId: null,
  subject: `Asunto ${number}`,
  excerpt: '',
  contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: null },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T08:00:00.000Z',
  messageCount: 1,
  discard: null,
  workflowVersion,
  tagIds: [],
  companyTagIds: [],
});
const refusal = (code: string, reason?: string) => Object.assign(new Error(code), { data: { statusCode: 409, data: { code, ...(reason !== undefined && { reason }) } } });

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.innerHTML = '';
});

async function setup(transition: (ticketId: string, statusId: string) => Promise<unknown> = () => Promise.resolve(undefined), assign: (ticketId: string, agentId: string | null) => Promise<unknown> = () => Promise.resolve(undefined)) {
  const pages: Record<string, TicketListItem[]> = { 's-new': [item('t1', 'UNO-1', 's-new'), item('t2', 'UNO-2', 's-new', null)], 's-old': [item('t3', 'UNO-3', 's-old')] };
  const fetchPage = vi.fn((statusId: string) => Promise.resolve({ items: pages[statusId] ?? [], nextCursor: null }));
  const board = createKanbanBoard<TicketListItem>({
    statuses: () => STATUSES,
    categories: undefined,
    fetchPage,
    fetchCounts: (ids) => Promise.resolve(ids.map((statusId) => ({ statusId, count: pages[statusId]?.length ?? 0, capped: false }))),
  });
  await board.start();
  const transitionSpy = vi.fn(transition);
  const moves = createKanbanMoves({ workflows: createWorkflowVersions(() => Promise.resolve(WORKFLOW)), lookup: () => lookup, transition: transitionSpy, refresh: (ids) => board.refreshColumns(ids) });
  const assignSpy = vi.fn(assign);
  const assignments = createTicketAssignments({ me: () => viewer, lookup: () => lookup, assign: assignSpy, refresh: (ticket) => board.refreshColumns([ticket.statusId]) });
  const wrapper = mount(KanbanBoard, {
    props: { board, moves, assignments, lookup, now: Date.parse('2026-10-08T12:00:00.000Z'), view: 'inbox', query: { layout: 'kanban' }, selectedId: undefined },
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' } } },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  await flushPromises();
  return { wrapper, board, pages, fetchPage, transition: transitionSpy, assign: assignSpy };
}

const card = (wrapper: Awaited<ReturnType<typeof setup>>['wrapper'], id: string) => wrapper.get(`[data-ticket-id="${id}"]`);
const column = (wrapper: Awaited<ReturnType<typeof setup>>['wrapper'], statusId: string) => wrapper.get(`section[data-status-id="${statusId}"]`);
const announcer = (wrapper: Awaited<ReturnType<typeof setup>>['wrapper']) => wrapper.get('[data-part="move-announcer"]');
/** Opens the menu of a card and its «Cambiar estado» submenu. */
async function openStatusMenu(wrapper: Awaited<ReturnType<typeof setup>>['wrapper'], id: string): Promise<void> {
  await card(wrapper, id).get('[data-part="ticket-menu"]').trigger('click');
  await flushPromises();
  await card(wrapper, id).get('[data-part="menu-change-status"]').trigger('click');
  await flushPromises();
}
/**
 * The data of the drag in progress: the browser keeps one data transfer for a whole drag, from `dragstart` to `drop`. `dragstart` starts it over; a test replaces it to model
 * something else dropped (a file) while the board still thinks a card is dragged.
 */
let dragData = new Map<string, string>();
/** A drag event as the browser sends it: cancelable, with a data transfer the board writes its effect and its payload into. */
function drag(
  target: Pick<DOMWrapper<Element>, 'element'>,
  type: string,
): Event & { dataTransfer: { dropEffect: string; effectAllowed: string; setData: ReturnType<typeof vi.fn>; getData: (format: string) => string; readonly types: string[] } } {
  if (type === 'dragstart') dragData = new Map();
  const event = new Event(type, { bubbles: true, cancelable: true });
  const data = dragData;
  const dataTransfer = {
    dropEffect: 'none',
    effectAllowed: 'uninitialized',
    setData: vi.fn((format: string, value: string) => void data.set(format, value)),
    getData: (format: string) => data.get(format) ?? '',
    get types() {
      return [...data.keys()];
    },
  };
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  target.element.dispatchEvent(event);
  return event as never;
}

describe('the columns of the kanban board', () => {
  // With no statuses there are no columns: the board says so plainly, without the card and Tasu of a page.
  it('says there are no columns with a plain empty state', async () => {
    const board = createKanbanBoard<TicketListItem>({
      statuses: () => [],
      categories: undefined,
      fetchPage: () => Promise.resolve({ items: [], nextCursor: null }),
      fetchCounts: () => Promise.resolve([]),
    });
    await board.start();
    const moves = createKanbanMoves({ workflows: createWorkflowVersions(() => Promise.resolve(WORKFLOW)), lookup: () => lookup, transition: () => Promise.resolve(undefined), refresh: (ids) => board.refreshColumns(ids) });
    const wrapper = mount(KanbanBoard, {
      props: { board, moves, lookup, now: Date.parse('2026-10-08T12:00:00.000Z'), view: 'inbox', query: { layout: 'kanban' }, selectedId: undefined },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    await flushPromises();
    expect(wrapper.text()).toContain(es.inbox.kanban.noColumns);
    expect(wrapper.get('.state--empty').classes()).not.toContain('state--card');
    expect(wrapper.find('[data-part="tasu"]').exists()).toBe(false);
  });

  it('gives the head of each column its breached tickets', async () => {
    const { wrapper } = await setup();
    await wrapper.setProps({ breachedOf: (statusId: string) => (statusId === 's-new' ? { count: 1, capped: false } : undefined) });
    expect(column(wrapper, 's-new').get('[data-part="breached"]').text()).toBe('1 vencido');
    expect(column(wrapper, 's-old').find('[data-part="breached"]').exists()).toBe(false);
  });

  // ADR-0159 §4: with every column folded for having no tickets, the page says why in the room they leave.
  it('leaves the room to the words of the page while it holds no ticket, and not once the agent opened a column', async () => {
    const board = createKanbanBoard<TicketListItem>({ statuses: () => STATUSES, categories: undefined, fetchPage: () => Promise.resolve({ items: [], nextCursor: null }), fetchCounts: (ids) => Promise.resolve(ids.map((statusId) => ({ statusId, count: 0, capped: false }))) });
    const moves = createKanbanMoves({ workflows: createWorkflowVersions(() => Promise.resolve(WORKFLOW)), lookup: () => lookup, transition: () => Promise.resolve(), refresh: () => Promise.resolve() });
    const wrapper = mount(KanbanBoard, {
      props: { board, moves, lookup, now: 0, view: 'inbox', query: {}, selectedId: undefined },
      slots: { empty: '<p data-part="nothing">Nada</p>' },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    expect(wrapper.find('[data-part="nothing"]').exists()).toBe(false); // not known yet
    await board.start();
    await flushPromises();
    expect(wrapper.find('[data-part="nothing"]').exists()).toBe(true);
    await wrapper.get('section[data-status-id="s-hold"] [data-part="toggle"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="nothing"]').exists()).toBe(false);
  });

  // A status added to the directory while the board is on screen gets its column with its cards, not a column that loads until the next refresh.
  it('reads the cards of a column that a new status of the directory added', async () => {
    const statuses = ref<Status[]>([...STATUSES]);
    const fetchPage = vi.fn((statusId: string) => Promise.resolve({ items: statusId === 's-wait' ? [item('t8', 'UNO-8', 's-wait')] : [], nextCursor: null }));
    const board = createKanbanBoard<TicketListItem>({ statuses: () => statuses.value, categories: undefined, fetchPage, fetchCounts: (ids) => Promise.resolve(ids.map((statusId) => ({ statusId, count: statusId === 's-wait' ? 1 : 0, capped: false }))) });
    await board.start();
    const moves = createKanbanMoves({ workflows: createWorkflowVersions(() => Promise.resolve(WORKFLOW)), lookup: () => lookup, transition: () => Promise.resolve(), refresh: () => Promise.resolve() });
    const wrapper = mount(KanbanBoard, {
      props: { board, moves, lookup, now: Date.parse('2026-10-08T12:00:00.000Z'), view: 'inbox', query: {}, selectedId: undefined },
      global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' } } },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    await flushPromises();
    statuses.value = [...STATUSES, status('s-wait', 'Esperando', 'WAITING_CUSTOMER')];
    await flushPromises();
    expect(fetchPage).toHaveBeenCalledWith('s-wait', undefined, undefined);
    expect(wrapper.get('section[data-status-id="s-wait"]').find('[data-ticket-id="t8"]').exists()).toBe(true);
  });
});

describe('moving a card on the kanban board', () => {
  it('lets a card in a workflow be dragged, and not one in none, whose menu has no destination to offer either', async () => {
    const { wrapper } = await setup();
    expect(card(wrapper, 't1').attributes('draggable')).toBe('true');
    expect(card(wrapper, 't2').attributes('draggable')).toBe('false');
    await openStatusMenu(wrapper, 't2');
    expect(card(wrapper, 't2').findAll('[data-part="move-target"]')).toHaveLength(0);
    expect(card(wrapper, 't2').get('[data-part="move-note"]').text()).toBe(es.inbox.kanban.move.none);
  });

  // ADR-0121 §5: a viewer reads the board with no actions: no card is dragged and its menu changes nothing.
  it('drags no card and offers no change in the menus of a board read only', async () => {
    const { wrapper } = await setup();
    await wrapper.setProps({ readOnly: true });
    expect(card(wrapper, 't1').attributes('draggable')).toBe('false');
    await card(wrapper, 't1').get('[data-part="ticket-menu"]').trigger('click');
    await flushPromises();
    expect(card(wrapper, 't1').find('[data-part="menu-change-status"]').exists()).toBe(false);
    expect(card(wrapper, 't1').find('[data-part="menu-assign"]').exists()).toBe(false);
  });

  it('highlights while dragging only the columns its workflow version reaches, never an archived one, and only those take the drop', async () => {
    const { wrapper } = await setup();
    const started = drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    expect(started.dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'UNO-1');
    expect(started.dataTransfer.effectAllowed).toBe('move');
    expect(column(wrapper, 's-open').attributes('data-drop-target')).toBe('true');
    for (const other of ['s-new', 's-hold', 's-old']) expect(column(wrapper, other).attributes('data-drop-target')).toBe('false');

    const over = drag(column(wrapper, 's-open'), 'dragover');
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe('move');
    for (const other of ['s-hold', 's-old', 's-new']) expect(drag(column(wrapper, other), 'dragover').defaultPrevented).toBe(false);

    drag(card(wrapper, 't1'), 'dragend');
    await flushPromises();
    expect(column(wrapper, 's-open').attributes('data-drop-target')).toBeUndefined();
  });

  it('moves the card dropped on a destination through the API, busy until it answers, then reads both columns again and announces it', async () => {
    let answer: () => void = () => undefined;
    const { wrapper, pages, fetchPage, transition } = await setup(() => new Promise<void>((resolve) => (answer = resolve)));
    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    drag(column(wrapper, 's-open'), 'drop');
    await flushPromises();
    expect(transition).toHaveBeenCalledWith('t1', 's-open');
    expect(card(wrapper, 't1').attributes('aria-busy')).toBe('true');
    expect(column(wrapper, 's-new').find('[data-ticket-id="t1"]').exists()).toBe(true); // not optimistic
    pages['s-open'] = [item('t1', 'UNO-1', 's-open')];
    pages['s-new'] = [item('t2', 'UNO-2', 's-new', null)];
    fetchPage.mockClear();
    answer();
    await flushPromises();
    expect(fetchPage.mock.calls.map(([statusId]) => statusId).sort()).toEqual(['s-new', 's-open']);
    expect(column(wrapper, 's-open').find('[data-ticket-id="t1"]').exists()).toBe(true);
    expect(column(wrapper, 's-new').find('[data-ticket-id="t1"]').exists()).toBe(false);
    expect(announcer(wrapper).attributes('aria-live')).toBe('polite');
    expect(announcer(wrapper).text()).toBe('UNO-1 se movió a En progreso.');
  });

  // ADR-0159 §4: the columns that take the card are marked, the others step back; the one the card is in stays as it is, and the one under the pointer says so.
  it('steps back only the columns that do not take the card, and marks the one under it', async () => {
    const { wrapper } = await setup();
    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    const refused = ['s-new', 's-open', 's-hold', 's-old'].filter((id) => column(wrapper, id).classes().includes('column--refused'));
    expect(refused).toEqual(['s-hold', 's-old']);
    expect(card(wrapper, 't1').classes()).toContain('card--dragging');
    expect(column(wrapper, 's-open').find('[data-part="drop-hint"]').exists()).toBe(false);
    drag(column(wrapper, 's-open'), 'dragover');
    await flushPromises();
    expect(column(wrapper, 's-open').classes()).toContain('column--hot');
    expect(column(wrapper, 's-open').get('[data-part="drop-hint"]').text()).toBe('Suelta aquí'); // it is empty, so it is a strip, and still a destination
    drag(column(wrapper, 's-hold'), 'dragover');
    await flushPromises();
    expect(column(wrapper, 's-open').classes()).not.toContain('column--hot');
    drag(card(wrapper, 't1'), 'dragend');
    await flushPromises();
    expect(wrapper.findAll('.column--refused, .column--hot, .card--dragging')).toHaveLength(0);
  });

  it('ignores a drop on a column that is not a destination', async () => {
    const { wrapper, transition } = await setup();
    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    drag(column(wrapper, 's-hold'), 'drop');
    await flushPromises();
    expect(transition).not.toHaveBeenCalled();
  });

  it('leaves a refused card where it was and says why, on the card and aloud', async () => {
    const { wrapper } = await setup(() => Promise.reject(refusal('TRANSITION_VALIDATION_FAILED')));
    drag(card(wrapper, 't1'), 'dragstart');
    drag(column(wrapper, 's-open'), 'drop');
    await flushPromises();
    expect(column(wrapper, 's-new').find('[data-ticket-id="t1"]').exists()).toBe(true);
    expect(card(wrapper, 't1').attributes('aria-busy')).toBeUndefined();
    const reason = es.errors.TRANSITION_VALIDATION_FAILED;
    expect(wrapper.get('[data-part="move-error"][data-for="t1"]').text()).toBe(reason);
    expect(announcer(wrapper).text()).toBe(`UNO-1 no se movió a En progreso: ${reason}`);
  });

  it('says the open escalations when the validator that refused the move is NO_OPEN_ESCALATIONS, on the card and aloud', async () => {
    const { wrapper } = await setup(() => Promise.reject(refusal('TRANSITION_VALIDATION_FAILED', 'NO_OPEN_ESCALATIONS')));
    drag(card(wrapper, 't1'), 'dragstart');
    drag(column(wrapper, 's-open'), 'drop');
    await flushPromises();
    const reason = es.escalations.panel.solvedBlocked;
    expect(wrapper.get('[data-part="move-error"][data-for="t1"]').text()).toBe(reason);
    expect(announcer(wrapper).text()).toBe(`UNO-1 no se movió a En progreso: ${reason}`);
  });

  it('moves a card with «Cambiar estado» in its menu, which lists the same destinations a drag highlights', async () => {
    const { wrapper, transition } = await setup();
    await openStatusMenu(wrapper, 't1');
    const targets = card(wrapper, 't1').findAll('[data-part="move-target"]');
    expect(targets.map((target) => target.text())).toEqual(['En progreso']);
    await targets[0]?.trigger('click');
    await flushPromises();
    expect(transition).toHaveBeenCalledWith('t1', 's-open');
    expect(announcer(wrapper).text()).toBe('UNO-1 se movió a En progreso.');
  });

  // Review R3-announce-repeat: the same refusal twice has the same words; the live region must change anyway, or a screen reader says nothing the second time.
  it('says aloud a refusal that repeats the last one word for word', async () => {
    const { wrapper } = await setup(() => Promise.reject(refusal('TRANSITION_VALIDATION_FAILED')));
    drag(card(wrapper, 't1'), 'dragstart');
    drag(column(wrapper, 's-open'), 'drop');
    await flushPromises();
    const said = announcer(wrapper).text();
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    observer.observe(announcer(wrapper).element, { childList: true, characterData: true, subtree: true });
    drag(card(wrapper, 't1'), 'dragstart');
    drag(column(wrapper, 's-open'), 'drop');
    await flushPromises();
    changes.push(...observer.takeRecords());
    observer.disconnect();
    expect(announcer(wrapper).text()).toBe(said);
    expect(changes.length).toBeGreaterThan(0);
  });
});

// Review R3-stale-drag: the board forgets a drag that ended where it could not see it, and moves only the card the drag carries.
/** ADR-0063 §3 on the board: «Asignar a» in the menu of a card gives its ticket to someone through the assignments of the page, waiting for the API; the result is said, a refusal on the card too. */
describe('assigning a card on the kanban board', () => {
  async function assignFirstCard(wrapper: Awaited<ReturnType<typeof setup>>['wrapper'], agentId: string): Promise<void> {
    await card(wrapper, 't1').get('[data-part="ticket-menu"]').trigger('click');
    await flushPromises();
    await card(wrapper, 't1').get('[data-part="menu-assign"]').trigger('click');
    await flushPromises();
    await card(wrapper, 't1').get(`[data-part="assign-target"][data-agent-id="${agentId}"]`).trigger('click');
    await flushPromises();
  }

  it('gives the ticket to the one pressed, reads its column again and says so aloud', async () => {
    const { wrapper, assign, fetchPage } = await setup();
    fetchPage.mockClear();
    await assignFirstCard(wrapper, 'bo');
    expect(assign).toHaveBeenCalledWith('t1', 'bo');
    expect(fetchPage.mock.calls.map(([statusId]) => statusId)).toEqual(['s-new']);
    expect(announcer(wrapper).text()).toBe('UNO-1 quedó asignado a Bruno.');
  });

  it('leaves a refused card as it was and says why, on the card and aloud', async () => {
    const { wrapper } = await setup(undefined, () => Promise.reject(Object.assign(new Error('refused'), { data: { statusCode: 422, data: { code: 'ASSIGNEE_NOT_IN_PRODUCT' } } })));
    await assignFirstCard(wrapper, 'bo');
    const reason = es.errors.ASSIGNEE_NOT_IN_PRODUCT;
    expect(wrapper.get('[data-part="assign-error"][data-for="t1"]').text()).toBe(reason);
    expect(announcer(wrapper).text()).toBe(`UNO-1 no se pudo asignar: ${reason}`);
  });
});

describe('a drag that ended out of sight', () => {
  it('stops highlighting when the card is dropped where nothing takes it', async () => {
    const { wrapper, transition } = await setup();
    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    drag(column(wrapper, 's-hold'), 'drop');
    await flushPromises();
    expect(column(wrapper, 's-open').attributes('data-drop-target')).toBeUndefined();
    expect(transition).not.toHaveBeenCalled();
  });

  it('stops highlighting when the dragged card leaves the lists, which sends no dragend', async () => {
    const { wrapper, board, pages } = await setup();
    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    pages['s-new'] = [item('t2', 'UNO-2', 's-new', null)];
    await board.refresh();
    await flushPromises();
    expect(column(wrapper, 's-open').attributes('data-drop-target')).toBeUndefined();
  });

  it('moves nothing when what is dropped is not the dragged card, such as a file, and forgets the drag', async () => {
    const { wrapper, transition } = await setup();
    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    dragData = new Map([['Files', '']]);
    expect(drag(column(wrapper, 's-open'), 'dragover').defaultPrevented).toBe(false);
    drag(column(wrapper, 's-open'), 'drop');
    await flushPromises();
    expect(transition).not.toHaveBeenCalled();
    expect(column(wrapper, 's-open').attributes('data-drop-target')).toBeUndefined();
  });
});

// A board wider than the screen scrolls sideways under a dragged card that nears one of its edges, so a card reaches a column out of sight.
describe('scrolling the board while a card is dragged near its edges', () => {
  /** The frames the board asked for, run one at a time by the test. */
  let frames: Array<FrameRequestCallback | undefined> = [];
  const runFrame = (): void => {
    const pending = frames.map((callback, index) => [index, callback] as const).filter(([, callback]) => callback !== undefined);
    frames = frames.map(() => undefined);
    for (const [, callback] of pending) callback?.(0);
  };
  const pendingFrames = (): number => frames.filter((callback) => callback !== undefined).length;

  afterEach(() => {
    vi.unstubAllGlobals();
    frames = [];
  });

  async function scrollingSetup() {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => void (frames[id - 1] = undefined));
    const context = await setup();
    const columns = context.wrapper.get('.kanban__columns');
    const element = columns.element as HTMLElement;
    element.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}) });
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: 2000 });
    Object.defineProperty(element, 'clientWidth', { configurable: true, value: 800 });
    element.scrollLeft = 400;
    return { ...context, columns, element };
  }

  /** A `dragover` with the pointer at `x` over the columns, as the browser sends it over any column, a destination or not. */
  function dragOverAt(target: Pick<DOMWrapper<Element>, 'element'>, x: number): void {
    const event = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clientX', { value: x });
    Object.defineProperty(event, 'dataTransfer', { value: { dropEffect: 'none', types: [...dragData.keys()] } });
    target.element.dispatchEvent(event);
  }

  it('scrolls forward near the right edge and back near the left one, faster the closer the pointer is', async () => {
    const { wrapper, columns, element } = await scrollingSetup();
    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    dragOverAt(column(wrapper, 's-hold'), 790);
    runFrame();
    const near = element.scrollLeft - 400;
    expect(near).toBeGreaterThan(0);
    dragOverAt(columns, 760);
    const before = element.scrollLeft;
    runFrame();
    expect(element.scrollLeft - before).toBeGreaterThan(0);
    expect(element.scrollLeft - before).toBeLessThan(near);
    dragOverAt(columns, 5);
    const back = element.scrollLeft;
    runFrame();
    expect(element.scrollLeft).toBeLessThan(back);
  });

  it('stops when the pointer leaves the edge zone', async () => {
    const { wrapper, columns, element } = await scrollingSetup();
    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    dragOverAt(columns, 790);
    runFrame();
    dragOverAt(columns, 400);
    const at = element.scrollLeft;
    runFrame();
    expect(element.scrollLeft).toBe(at);
    expect(pendingFrames()).toBe(0);
  });

  it('stops on the drop, on the end of the drag and when the board goes away', async () => {
    const { wrapper, columns } = await scrollingSetup();
    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    dragOverAt(columns, 790);
    drag(column(wrapper, 's-hold'), 'drop');
    await flushPromises();
    expect(pendingFrames()).toBe(0);

    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    dragOverAt(columns, 790);
    drag(card(wrapper, 't1'), 'dragend');
    await flushPromises();
    expect(pendingFrames()).toBe(0);

    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    dragOverAt(columns, 790);
    expect(pendingFrames()).toBe(1);
    wrapper.unmount();
    mounted.splice(mounted.indexOf(wrapper), 1);
    expect(pendingFrames()).toBe(0);
  });

  it('does not scroll for a drag that is not one of its cards, such as a file', async () => {
    const { columns, element } = await scrollingSetup();
    dragData = new Map([['Files', '']]);
    dragOverAt(columns, 790);
    runFrame();
    expect(element.scrollLeft).toBe(400);
    expect(pendingFrames()).toBe(0);
  });

  it('stops at the end of the board', async () => {
    const { wrapper, columns, element } = await scrollingSetup();
    element.scrollLeft = 1200;
    drag(card(wrapper, 't1'), 'dragstart');
    await flushPromises();
    dragOverAt(columns, 790);
    runFrame();
    expect(element.scrollLeft).toBe(1200);
    expect(pendingFrames()).toBe(0);
  });
});

// The board is as tall as the screen below it, whatever is above it (the head, the filters, an alert), so only it scrolls and not the page as well.
describe('the height of the board', () => {
  let observed: Array<{ callback: ResizeObserverCallback; targets: Element[]; disconnected: boolean }> = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    observed = [];
  });

  function stubResizeObserver(): void {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly entry: (typeof observed)[number];
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback, targets: [], disconnected: false };
          observed.push(this.entry);
        }
        observe(target: Element): void {
          this.entry.targets.push(target);
        }
        unobserve(): void {}
        disconnect(): void {
          this.entry.disconnected = true;
        }
      },
    );
  }

  const resize = (): void => {
    for (const entry of observed) entry.callback([], entry as unknown as ResizeObserver);
  };

  it('keeps where the columns start on the page, read again whenever the page resizes, so the columns end at the bottom of the screen', async () => {
    stubResizeObserver();
    const { wrapper } = await setup();
    const element = wrapper.get('.kanban__columns').element as HTMLElement;
    expect(observed.flatMap((entry) => entry.targets)).toContain(document.documentElement);

    element.getBoundingClientRect = () => ({ left: 0, right: 800, top: 150, bottom: 600, width: 800, height: 450, x: 0, y: 150, toJSON: () => ({}) });
    resize();
    await flushPromises();
    expect(element.style.getPropertyValue('--kanban-top')).toBe('150px');

    element.getBoundingClientRect = () => ({ left: 0, right: 800, top: 210, bottom: 600, width: 800, height: 390, x: 0, y: 210, toJSON: () => ({}) });
    resize();
    await flushPromises();
    expect(element.style.getPropertyValue('--kanban-top')).toBe('210px');

    wrapper.unmount();
    mounted.splice(0);
    expect(observed.every((entry) => entry.disconnected)).toBe(true);
  });
});

// ADR-0084 §7: the cards are marked for a bulk action as the rows are; Shift+click marks a range within the column.
describe('the selection on the board', () => {
  it('has no boxes without a selection', async () => {
    const { wrapper } = await setup();
    expect(wrapper.find('[data-part="select"]').exists()).toBe(false);
  });

  it('disables the boxes of the cards while the selection is locked', async () => {
    const { wrapper } = await setup();
    const selection = createTicketSelection();
    selection.lock(true);
    await wrapper.setProps({ selection });
    await flushPromises();
    expect(card(wrapper, 't1').get<HTMLInputElement>('[data-part="select"]').element.disabled).toBe(true);
  });

  it('marks a card, then the range of its column up to another with Shift; a card of another column is marked alone', async () => {
    const { wrapper, pages, board } = await setup();
    pages['s-new'] = [item('t1', 'UNO-1', 's-new'), item('t2', 'UNO-2', 's-new'), item('t4', 'UNO-4', 's-new')];
    await board.refresh();
    const selection = createTicketSelection();
    await wrapper.setProps({ selection });
    await flushPromises();
    await card(wrapper, 't4').get('[data-part="select"]').trigger('click');
    await card(wrapper, 't1').get('[data-part="select"]').trigger('click', { shiftKey: true });
    expect(selection.state.ids).toEqual(['t4', 't2', 't1']);
    await card(wrapper, 't3').get('[data-part="select"]').trigger('click', { shiftKey: true });
    expect(selection.state.ids).toEqual(['t4', 't2', 't1', 't3']);
    await flushPromises();
    expect(card(wrapper, 't2').get<HTMLInputElement>('[data-part="select"]').element.checked).toBe(true);
  });
});
