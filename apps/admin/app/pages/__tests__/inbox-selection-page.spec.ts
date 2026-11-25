// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import { createLookup } from '../../utils/directory';
import type { Directory } from '../../utils/directory';
import QueuePage from '../[view]/[[id]].vue';

/**
 * The selection of the inbox page (ADR-0084 §2, §7): the boxes of the rows, `x` on the ticket with the focus, the bar with the count, «Seleccionar todo» and «Quitar selección»,
 * and a selection that a refresh of the list keeps, less the tickets that left it. The page is mounted outside Nuxt: the auto-imported composables are globals the test arranges.
 */
const item = (id: string, number: string, overrides: Record<string, unknown> = {}) => ({
  id,
  number,
  productId: 'p',
  ownerTeamId: 'team1',
  priority: 'NORMAL',
  statusId: 's-new',
  statusCategory: 'NEW',
  topicId: null,
  assigneeId: null,
  subject: `Asunto ${number}`,
  excerpt: '',
  contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: null },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T08:00:00.000Z',
  messageCount: 1,
  discard: null,
  workflowVersion: 1,
  ...overrides,
});
const directory: Directory = { defaultNewStatusId: 's-new', statuses: [{ id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [], companies: [] };

let route: { params: Record<string, string>; query: Record<string, string>; path: string };
let lists: Array<{ items: unknown[]; nextCursor: null }>;
let currentView: ReturnType<typeof ref<string>>;
/** The agent reading the page: an AGENT of the product, unless a test makes them a VIEWER (ADR-0121). */
let currentAgent: ReturnType<typeof ref<unknown>>;
let api: ReturnType<typeof vi.fn>;
let bulkCalls: unknown[];
let bulkAnswer: () => Promise<unknown>;
/** A read of the list that answers when the test says so; none reads the list at once. */
let slowList: (() => Promise<unknown>) | undefined;

beforeEach(() => {
  route = reactive({ params: { view: 'inbox' }, query: {}, path: '/inbox' });
  currentView = ref('inbox');
  currentAgent = ref({ kind: 'AGENT', id: 'me', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: [], tenant: { id: 'x', slug: 'default', name: 'Default' } });
  lists = [];
  bulkCalls = [];
  bulkAnswer = () => Promise.resolve({ results: [] });
  slowList = undefined;
  api = vi.fn((url: string, options?: { body?: unknown }) => {
    if (url === '/api/ticket-bulk-actions') {
      bulkCalls.push(options?.body);
      return bulkAnswer();
    }
    if (url.includes('/workflow-versions/')) return Promise.resolve({ id: 'w1', number: 1, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [] });
    if (slowList !== undefined) return slowList();
    const next = lists.length > 1 ? lists.shift() : lists[0];
    return Promise.resolve(next ?? { items: [], nextCursor: null });
  });
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useHead: () => undefined,
    useRoute: () => route,
    useRouter: () => ({ replace: vi.fn(() => Promise.resolve()), push: vi.fn() }),
    useApi: () => api,
    useNow: () => ref(Date.parse('2026-10-08T12:00:00.000Z')),
    useMediaQuery: () => ref(false),
    usePolling: () => undefined,
    useTicketCache: () => ({ prefetch: vi.fn() }),
    useWorkspace: () => ({
      products: { status: ref('success'), error: ref(undefined), refresh: vi.fn() },
      productList: ref([{ id: 'p', name: 'Producto Uno', prefix: 'UNO', active: true }]),
      productId: ref('p'),
      view: currentView,
      agent: currentAgent,
    }),
    // ADR-0118 §10: the custom field catalog of the product (none here), read through `useCustomFieldCatalog`.
    useAsyncData: () => ({ data: ref(null), status: ref('success'), error: ref(undefined), refresh: vi.fn() }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true), error: ref(undefined), refresh: vi.fn() }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = () => mount(QueuePage, { attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' } } } });
const press = async (key: string, target: EventTarget = document.body) => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await flushPromises();
};
const box = (wrapper: ReturnType<typeof mountPage>, id: string) => wrapper.get<HTMLInputElement>(`[data-ticket-id="${id}"] [data-part="select"]`);
const count = (wrapper: ReturnType<typeof mountPage>) => wrapper.find('[data-part="selection-count"]');

describe('the selection of the inbox page', () => {
  it('shows no bar until a ticket is marked, then the bar with how many', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="selection-bar"]').exists()).toBe(false);
    await box(wrapper, 't1').trigger('click');
    expect(count(wrapper).text()).toBe('1 seleccionado');
    wrapper.unmount();
  });

  it('marks and unmarks the ticket with the focus with x, after j moved to it', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    await press('j');
    await press('j');
    await press('x');
    expect(box(wrapper, 't2').element.checked).toBe(true);
    expect(box(wrapper, 't1').element.checked).toBe(false);
    await press('x');
    expect(box(wrapper, 't2').element.checked).toBe(false);
    wrapper.unmount();
  });

  it('marks with x the ticket whose row has the keyboard focus (Tab to its number)', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    const link = wrapper.get('[data-ticket-id="t2"] a').element as HTMLElement;
    link.focus();
    await press('x', link);
    expect(box(wrapper, 't2').element.checked).toBe(true);
    wrapper.unmount();
  });

  it('leaves x typed into a field or inside a menu alone', async () => {
    lists = [{ items: [item('t1', 'UNO-1')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    await press('j');
    const field = document.createElement('input');
    document.body.append(field);
    await press('x', field);
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    document.body.append(menu);
    await press('x', menu);
    expect(box(wrapper, 't1').element.checked).toBe(false);
    wrapper.unmount();
  });

  it('selects every loaded ticket and clears the selection from the bar', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2'), item('t3', 'UNO-3')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't2').trigger('click');
    await wrapper.get('[data-part="selection-all"]').trigger('click');
    expect(count(wrapper).text()).toBe('3 seleccionados');
    await wrapper.get('[data-part="selection-clear"]').trigger('click');
    expect(wrapper.find('[data-part="selection-bar"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the selection when the list is read again, less the tickets that left it', async () => {
    lists = [
      { items: [item('t1', 'UNO-1'), item('t2', 'UNO-2'), item('t3', 'UNO-3')], nextCursor: null },
      { items: [item('t3', 'UNO-3'), item('t1', 'UNO-1')], nextCursor: null },
    ];
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't1').trigger('click');
    await box(wrapper, 't2').trigger('click');
    await wrapper.get('[data-part="refresh"]').trigger('click');
    await flushPromises();
    expect(count(wrapper).text()).toBe('1 seleccionado');
    expect(box(wrapper, 't1').element.checked).toBe(true);
    wrapper.unmount();
  });

  it('does not open the ticket when its box is pressed', async () => {
    lists = [{ items: [item('t1', 'UNO-1')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    const box1 = box(wrapper, 't1');
    expect(box1.element.closest('a')).toBeNull();
    wrapper.unmount();
  });
});

const problem = (code: string) => Object.assign(new Error(code), { statusCode: 422, data: { data: { code } } });
const listReads = () => api.mock.calls.filter(([url]) => url === '/api/tickets').length;
/** Opens the dialog of an action of the bar, chooses its value and types the word. */
async function confirmAction(wrapper: ReturnType<typeof mountPage>, type: string, value?: string): Promise<void> {
  await wrapper.get(`[data-part="bulk-action-${type}"]`).trigger('click');
  await flushPromises();
  if (value !== undefined) await wrapper.get('dialog select').setValue(value);
  await wrapper.get('[data-part="bulk-confirm"] input').setValue('confirmar');
  await wrapper.get('dialog form').trigger('submit');
  await flushPromises();
}

// ADR-0121 §5: a viewer reads the queue with its views and filters, without row or bulk actions.
describe('the inbox page of a viewer', () => {
  it('shows the tickets with no box, no menu of the row, and marks nothing with x', async () => {
    currentAgent.value = { kind: 'AGENT', id: 'me', displayName: 'Vera', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'VIEWER' }], teamIds: [], tenant: { id: 'x', slug: 'default', name: 'Default' } };
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-ticket-id="t1"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="select"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="ticket-menu"]').exists()).toBe(false);
    await press('j');
    await press('x');
    expect(wrapper.find('[data-part="selection-bar"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the bulk actions of the inbox page (ADR-0084)', () => {
  it('offers every action but «Restaurar» on the inbox, and only «Restaurar» on the discarded list', async () => {
    lists = [{ items: [item('t1', 'UNO-1')], nextCursor: null }];
    const inbox = mountPage();
    await flushPromises();
    await box(inbox, 't1').trigger('click');
    const actions = inbox.findAll('[data-part^="bulk-action-"]').map((button) => button.text());
    expect(actions).toEqual(['Asignar', 'Prioridad', 'Tema', 'Estado', 'Relacionar', 'Descartar']);
    // One ticket cannot be related with itself.
    expect(inbox.get<HTMLButtonElement>('[data-part="bulk-action-RELATE"]').element.disabled).toBe(true);
    inbox.unmount();

    currentView.value = 'discarded';
    route.params = { view: 'discarded' };
    route.path = '/discarded';
    lists = [{ items: [item('t9', 'UNO-9', { discard: { reason: 'SPAM', discardedAt: '2026-10-08T08:00:00.000Z' } })], nextCursor: null }];
    const discarded = mountPage();
    await flushPromises();
    await box(discarded, 't9').trigger('click');
    expect(discarded.findAll('[data-part^="bulk-action-"]').map((button) => button.text())).toEqual(['Restaurar']);
    discarded.unmount();
  });

  it('applies a priority to the selected tickets after the typed word, says the result, reads the list again and keeps only the refused tickets selected', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2'), item('t3', 'UNO-3')], nextCursor: null }];
    let answer: (value: unknown) => void = () => undefined;
    bulkAnswer = () => new Promise((resolve) => (answer = resolve));
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-ticket-id="t1"] [data-part="select"]').trigger('click');
    await wrapper.get('[data-part="selection-all"]').trigger('click');
    const reads = listReads();
    await confirmAction(wrapper, 'SET_PRIORITY', 'HIGH');
    expect(bulkCalls).toEqual([{ ticketIds: ['t1', 't2', 't3'], action: { type: 'SET_PRIORITY', priority: 'HIGH' } }]);
    expect(wrapper.get('[data-part="bulk-applying"]').text()).toBe('Aplicando a 3 tickets…');
    // Nothing changes on screen before the API answers.
    expect(wrapper.get('[data-part="selection-count"]').text()).toBe('3 seleccionados');
    answer({ results: [{ ticketId: 't1', outcome: 'CHANGED' }, { ticketId: 't2', outcome: 'UNCHANGED' }, { ticketId: 't3', outcome: 'REFUSED', code: 'TICKET_NOT_MODIFIABLE' }] });
    await flushPromises();
    expect(listReads()).toBeGreaterThan(reads);
    expect(wrapper.get('[data-part="bulk-changed"]').text()).toBe('Cambiados: 1');
    expect(wrapper.get('[data-part="bulk-refusal"]').text()).toBe(`UNO-3: ${es.errors.TICKET_NOT_MODIFIABLE}`);
    expect(wrapper.get('[data-part="selection-count"]').text()).toBe('1 seleccionado');
    expect(box(wrapper, 't3').element.checked).toBe(true);
    expect(wrapper.get('[data-part="move-announcer"]').text()).toBe('Acción en bloque aplicada: 1 cambiados, 1 sin cambio, 1 rechazados.');
    await wrapper.get('[data-part="bulk-dismiss"]').trigger('click');
    expect(wrapper.find('[data-part="bulk-result"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the summary and keeps the refused tickets selected while the list is still being read again', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')], nextCursor: null }];
    bulkAnswer = () => Promise.resolve({ results: [{ ticketId: 't1', outcome: 'CHANGED' }, { ticketId: 't2', outcome: 'REFUSED', code: 'TICKET_NOT_MODIFIABLE' }] });
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't1').trigger('click');
    await box(wrapper, 't2').trigger('click');
    let finish: (value: unknown) => void = () => undefined;
    slowList = () => new Promise((resolve) => (finish = resolve)); // the list is read again slowly
    await confirmAction(wrapper, 'SET_PRIORITY', 'HIGH');
    expect(wrapper.find('[data-part="bulk-applying"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="bulk-changed"]').text()).toBe('Cambiados: 1');
    expect(wrapper.get('[data-part="selection-count"]').text()).toBe('1 seleccionado');
    // The refresh lands: the refused ticket is still listed and stays selected.
    finish({ items: [item('t2', 'UNO-2'), item('t1', 'UNO-1')], nextCursor: null });
    await flushPromises();
    expect(box(wrapper, 't2').element.checked).toBe(true);
    expect(wrapper.get('[data-part="selection-count"]').text()).toBe('1 seleccionado');
    wrapper.unmount();
  });

  it('locks the selection while the action applies, and unlocks it with the outcome', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2'), item('t3', 'UNO-3')], nextCursor: null }];
    let answer: (value: unknown) => void = () => undefined;
    bulkAnswer = () => new Promise((resolve) => (answer = resolve));
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't1').trigger('click');
    await box(wrapper, 't2').trigger('click');
    await confirmAction(wrapper, 'SET_PRIORITY', 'HIGH');
    expect(box(wrapper, 't3').element.disabled).toBe(true);
    await box(wrapper, 't3').trigger('click');
    await press('j');
    await press('j');
    await press('j');
    await press('x');
    expect(wrapper.get<HTMLButtonElement>('[data-part="selection-clear"]').element.disabled).toBe(true);
    await wrapper.get('[data-part="selection-clear"]').trigger('click');
    expect(wrapper.get('[data-part="selection-count"]').text()).toBe('2 seleccionados');
    answer({ results: [{ ticketId: 't1', outcome: 'CHANGED' }, { ticketId: 't2', outcome: 'REFUSED', code: 'TICKET_NOT_MODIFIABLE' }] });
    await flushPromises();
    expect(wrapper.get('[data-part="selection-count"]').text()).toBe('1 seleccionado');
    expect(box(wrapper, 't3').element.disabled).toBe(false);
    await box(wrapper, 't3').trigger('click');
    expect(wrapper.get('[data-part="selection-count"]').text()).toBe('2 seleccionados');
    wrapper.unmount();
  });

  it('unlocks the selection when the whole action is refused', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')], nextCursor: null }];
    bulkAnswer = () => Promise.reject(problem('TICKETS_OF_SEVERAL_PRODUCTS'));
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't1').trigger('click');
    await confirmAction(wrapper, 'SET_PRIORITY', 'LOW');
    await box(wrapper, 't2').trigger('click');
    expect(wrapper.get('[data-part="selection-count"]').text()).toBe('2 seleccionados');
    wrapper.unmount();
  });

  it('leaves the keys of the queue alone inside the open dialog of an action', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')], nextCursor: null }];
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't1').trigger('click');
    await wrapper.get('[data-part="bulk-action-SET_PRIORITY"]').trigger('click');
    await flushPromises();
    const control = wrapper.get('dialog [data-part="cancel"]').element;
    await press('j', control);
    await press('x', control);
    expect(box(wrapper, 't1').element.checked).toBe(true);
    expect(box(wrapper, 't2').element.checked).toBe(false);
    expect(wrapper.get('[data-part="selection-count"]').text()).toBe('1 seleccionado');
    wrapper.unmount();
  });

  it('keeps the summary when every ticket changed and nothing is left selected', async () => {
    lists = [{ items: [item('t1', 'UNO-1')], nextCursor: null }];
    bulkAnswer = () => Promise.resolve({ results: [{ ticketId: 't1', outcome: 'CHANGED' }] });
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't1').trigger('click');
    await confirmAction(wrapper, 'DISCARD', 'SPAM');
    expect(bulkCalls).toEqual([{ ticketIds: ['t1'], action: { type: 'DISCARD', reason: 'SPAM' } }]);
    expect(wrapper.get('[data-part="bulk-changed"]').text()).toBe('Cambiados: 1');
    expect(box(wrapper, 't1').element.checked).toBe(false);
    wrapper.unmount();
  });

  it('offers to open the main ticket after relating the selected tickets', async () => {
    lists = [{ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')], nextCursor: null }];
    bulkAnswer = () => Promise.resolve({ results: [{ ticketId: 't1', outcome: 'UNCHANGED' }, { ticketId: 't2', outcome: 'CHANGED' }] });
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't1').trigger('click');
    await box(wrapper, 't2').trigger('click');
    await confirmAction(wrapper, 'RELATE', 't1');
    expect(bulkCalls).toEqual([{ ticketIds: ['t1', 't2'], action: { type: 'RELATE', mainTicketId: 't1' } }]);
    expect(wrapper.get('[data-part="bulk-open-main"]').text()).toBe('Abrir UNO-1 para responder');
    expect(wrapper.get('[data-part="bulk-open-main"]').attributes('href')).toContain('/inbox/t1');
    wrapper.unmount();
  });

  it('says why the whole action was refused and keeps the selection', async () => {
    lists = [{ items: [item('t1', 'UNO-1')], nextCursor: null }];
    bulkAnswer = () => Promise.reject(problem('TICKETS_OF_SEVERAL_PRODUCTS'));
    const wrapper = mountPage();
    await flushPromises();
    await box(wrapper, 't1').trigger('click');
    await confirmAction(wrapper, 'SET_PRIORITY', 'LOW');
    expect(wrapper.get('[data-part="bulk-failed"]').text()).toContain(es.errors.TICKETS_OF_SEVERAL_PRODUCTS);
    expect(box(wrapper, 't1').element.checked).toBe(true);
    wrapper.unmount();
  });
});
