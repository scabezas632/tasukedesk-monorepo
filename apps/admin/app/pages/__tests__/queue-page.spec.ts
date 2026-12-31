// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import { createLookup } from '../../utils/directory';
import type { Directory } from '../../utils/directory';
import QueuePage from '../[view]/[[id]].vue';
import { usePanelTasu } from '../../composables/usePanelTasu';

/**
 * The failure paths of the queue page (which store it creates, and when it creates none): no product to work in, a list that cannot be read, a product list that cannot be read and a directory
 * that cannot be read. The page is mounted outside Nuxt, so the auto-imported composables are globals the test arranges.
 */
const problem = (code: string) => Object.assign(new Error(code), { statusCode: 500, data: { data: { code } } });
const item = (id: string, number: string) => ({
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
});

const directory: Directory = { defaultNewStatusId: 's-new', statuses: [{ id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [], companies: [] };

let route: { params: Record<string, string>; query: Record<string, string>; path: string };
let listCalls: number;
let listOutcome: Array<() => unknown>;
let workspace: { products: { status: ReturnType<typeof ref<string>>; error: ReturnType<typeof ref<unknown>>; refresh: ReturnType<typeof vi.fn> }; productList: ReturnType<typeof ref<unknown[]>>; productId: ReturnType<typeof ref<string | undefined>> };
let directoryState: { error: ReturnType<typeof ref<unknown>>; refresh: ReturnType<typeof vi.fn>; ready: ReturnType<typeof ref<boolean>> };
let currentView: ReturnType<typeof ref<string>>;
let replace: ReturnType<typeof vi.fn>;
let listQueries: unknown[];
let head: { title: () => string | undefined } | undefined;
/** ADR-0118 §10: what the custom field catalog of the product answers (`null`: none read). */
let fieldCatalog: ReturnType<typeof ref<unknown>>;

beforeEach(() => {
  route = reactive({ params: { view: 'inbox' }, query: {}, path: '/inbox' });
  listCalls = 0;
  listOutcome = [];
  currentView = ref('inbox');
  replace = vi.fn(() => Promise.resolve());
  listQueries = [];
  head = undefined;
  fieldCatalog = ref(null);
  workspace = { products: { status: ref('success'), error: ref(undefined), refresh: vi.fn() }, productList: ref([{ id: 'p', name: 'Producto Uno', prefix: 'UNO', active: true }]), productId: ref<string | undefined>('p') };
  directoryState = { error: ref(undefined), refresh: vi.fn(), ready: ref(true) };
  const api = vi.fn((url: string, options?: { query?: unknown }) => {
    // The menus of the rows read the workflow version of the tickets ahead (ADR-0064 §4): not a read of the list.
    if (url.includes('/workflow-versions/')) return Promise.resolve({ id: 'w1', number: 1, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [] });
    // Nor are the counts of the tabs and of the SLA filters (ADR-0159).
    if (url === '/api/tickets/status-counts') return Promise.resolve({ counts: [] });
    listQueries.push(options?.query);
    listCalls += 1;
    const next = listOutcome.shift();
    return Promise.resolve().then(() => (next === undefined ? { items: [], nextCursor: null } : next()));
  });
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useHead: (input: { title: () => string | undefined }) => {
      head = input;
    },
    useRoute: () => route,
    useRouter: () => ({ replace, push: vi.fn() }),
    useApi: () => api,
    useNow: () => ref(Date.parse('2026-10-08T12:00:00.000Z')),
    useMediaQuery: () => ref(false),
    usePolling: () => undefined,
    useTicketCache: () => ({ prefetch: vi.fn() }),
    useWorkspace: () => ({ ...workspace, view: currentView, agent: ref(undefined) }),
    // ADR-0118 §10: the custom field catalog of the product (none here), read through `useCustomFieldCatalog`.
    useAsyncData: () => ({ data: fieldCatalog, status: ref('success'), error: ref(undefined), refresh: vi.fn() }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: directoryState.ready, error: directoryState.error, refresh: directoryState.refresh }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = () => mount(QueuePage, { attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } } });

describe('the title of the browser tab', () => {
  it.each(['inbox', 'assigned', 'unassigned', 'discarded'] as const)('names the %s queue, the same as the heading of the page', async (view) => {
    currentView.value = view;
    route.params.view = view;
    const wrapper = mountPage();
    await flushPromises();
    expect(head?.title()).toBe(es.shell.queue[view]);
    expect(wrapper.find('h1').text()).toBe(es.shell.queue[view]);
    wrapper.unmount();
  });
});

describe('the queue page while its list loads for the first time', () => {
  /** An answer of the list that stays pending until the test lets it go. */
  function heldList(): (answer: () => unknown) => void {
    let release: (answer: () => unknown) => void = () => undefined;
    const held = new Promise<() => unknown>((resolve) => (release = resolve));
    listOutcome = [() => held.then((answer) => answer())];
    return (answer) => release(answer);
  }
  const placeholders = (wrapper: ReturnType<typeof mountPage>) => wrapper.findAll('[data-part="row-placeholder"]');
  const refresh = (wrapper: ReturnType<typeof mountPage>) => wrapper.find<HTMLButtonElement>('[data-part="refresh"]');

  it('keeps the frame of the list: the header, the static rows and the refresh, which waits for the list', async () => {
    const release = heldList();
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.findAll('thead th').length).toBeGreaterThan(0);
    expect(placeholders(wrapper).length).toBeGreaterThanOrEqual(3);
    expect(refresh(wrapper).exists()).toBe(true);
    expect(refresh(wrapper).element.disabled).toBe(true);

    release(() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null }));
    await flushPromises();
    expect(placeholders(wrapper)).toHaveLength(0);
    expect(wrapper.text()).toContain('Asunto UNO-1');
    expect(refresh(wrapper).element.disabled).toBe(false);
    wrapper.unmount();
  });

  it('still says it is loading, as a busy status, for screen readers only', async () => {
    heldList();
    const wrapper = mountPage();
    await flushPromises();
    const status = wrapper.get('[role="status"]');
    expect(status.text()).toBe(es.inbox.loading);
    expect(status.attributes('aria-busy')).toBe('true');
    expect(status.element.closest('.sr-only')).not.toBeNull();
    wrapper.unmount();
  });

  it('gives what had the focus in the table to the refresh when a new order leaves the list empty', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    wrapper.get<HTMLButtonElement>('thead button.sort').element.focus();
    route.query = { sort: 'newest' };
    await flushPromises();
    expect(wrapper.find('table').exists()).toBe(false);
    expect(document.activeElement).toBe(refresh(wrapper).element);
    wrapper.unmount();
  });

  it('leaves the focus alone when the list empties while it is elsewhere', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    const outside = document.body.appendChild(document.createElement('button'));
    outside.focus();
    route.query = { sort: 'newest' };
    await flushPromises();
    expect(document.activeElement).toBe(outside);
    outside.remove();
    wrapper.unmount();
  });

  it('gives what had the focus in the table to the retry when the new read fails', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null }), () => Promise.reject(problem('RATE_LIMITED'))];
    const wrapper = mountPage();
    await flushPromises();
    wrapper.get<HTMLButtonElement>('thead button.sort').element.focus();
    route.query = { sort: 'newest' };
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.findAll('button').find((button) => button.text() === es.common.retry)?.element);
    wrapper.unmount();
  });

  it('keeps the refresh in its place when the list cannot be read, and the retry still reads it', async () => {
    listOutcome = [() => Promise.reject(problem('RATE_LIMITED')), () => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.errors.RATE_LIMITED);
    expect(placeholders(wrapper)).toHaveLength(0);
    expect(refresh(wrapper).exists()).toBe(true);
    expect(refresh(wrapper).element.disabled).toBe(true);
    expect(listCalls).toBe(1);

    await wrapper.findAll('button').find((button) => button.text() === es.common.retry)!.trigger('click');
    await flushPromises();
    expect(listCalls).toBe(2);
    expect(wrapper.text()).toContain('Asunto UNO-1');
    expect(refresh(wrapper).element.disabled).toBe(false);
    wrapper.unmount();
  });

  it('keeps one table from the placeholders to the rows, so what has the focus in its header stays', async () => {
    const release = heldList();
    const wrapper = mountPage();
    await flushPromises();
    const sort = wrapper.get<HTMLButtonElement>('thead button.sort').element;
    sort.focus();

    release(() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null }));
    await flushPromises();
    expect(wrapper.text()).toContain('Asunto UNO-1');
    expect(wrapper.get('thead button.sort').element).toBe(sort);
    expect(document.activeElement).toBe(sort);
    wrapper.unmount();
  });

  it('leaves the rows on screen while a loaded list is refreshed', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    heldList();
    await refresh(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Asunto UNO-1');
    expect(placeholders(wrapper)).toHaveLength(0);
    expect(wrapper.find('[role="status"][aria-busy="true"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows a board that waits for its columns no table placeholders, and says it is loading in sight', async () => {
    route.query = { layout: 'kanban' };
    directoryState.ready.value = false;
    const wrapper = mountPage();
    await flushPromises();
    expect(placeholders(wrapper)).toHaveLength(0);
    expect(wrapper.find('table').exists()).toBe(false);
    const status = wrapper.get('[role="status"]');
    expect(status.text()).toBe(es.inbox.loading);
    expect(status.element.closest('.sr-only')).toBeNull();
    wrapper.unmount();
  });
});

describe('the queue page when it cannot show a queue', () => {
  it('asks for no tickets when the agent has no product, and says so', async () => {
    workspace.productList.value = [];
    workspace.productId.value = undefined;
    const wrapper = mountPage();
    await flushPromises();
    expect(listCalls).toBe(0);
    expect(wrapper.text()).toContain(es.inbox.noProduct.title);
    wrapper.unmount();
  });

  it('says why a list could not be read, and asks again when the agent retries', async () => {
    listOutcome = [() => Promise.reject(problem('RATE_LIMITED'))];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.errors.RATE_LIMITED);
    expect(wrapper.text()).not.toContain('Asunto UNO-1');

    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const retry = wrapper.findAll('button').find((button) => button.text() === es.common.retry)!;
    await retry.trigger('click');
    await flushPromises();
    expect(listCalls).toBe(2);
    expect(wrapper.text()).toContain('Asunto UNO-1');
    expect(wrapper.text()).not.toContain(es.errors.RATE_LIMITED);
    wrapper.unmount();
  });

  it('shows the error of the product list with a retry that reads the products again, and no queue under it', async () => {
    workspace.products.error.value = problem('API_UNREACHABLE');
    workspace.productList.value = [];
    workspace.productId.value = undefined;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.errors.API_UNREACHABLE);
    expect(wrapper.text()).not.toContain(es.inbox.noProduct.title);
    await wrapper.findAll('button').find((button) => button.text() === es.common.retry)!.trigger('click');
    expect(workspace.products.refresh).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('says why the names could not be read and reads them again on retry, without hiding the queue', async () => {
    directoryState.error.value = problem('API_UNREACHABLE');
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.errors.API_UNREACHABLE);
    expect(wrapper.text()).toContain('Asunto UNO-1');
    await wrapper.findAll('button').find((button) => button.text() === es.common.retry)!.trigger('click');
    expect(directoryState.refresh).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
});

// ADR-0058 §4: no clock runs on a discarded ticket, so the discarded list neither offers «Vencidos» nor sends it, and an address that still carries it is cleaned.
describe('the discarded list with «Vencidos» in the address', () => {
  it('asks for the discarded tickets without the breached filter, and takes it out of the address', async () => {
    currentView.value = 'discarded';
    route.params = { view: 'discarded' };
    route.path = '/discarded';
    route.query = { breached: 'true', priority: 'URGENT' };
    const wrapper = mountPage();
    await flushPromises();
    expect(listQueries[0]).toMatchObject({ discarded: 'true', priority: ['URGENT'] });
    expect(listQueries[0]).not.toHaveProperty('breached');
    expect(replace).toHaveBeenCalledWith({ path: '/discarded', query: { priority: 'URGENT' } });
    expect(wrapper.find('[data-part="breached"]').exists()).toBe(false);
    wrapper.unmount();
  });
});


// ADR-0161 §5: the heads and the select ask for the same orders, and the address keeps the one chosen.
describe('the order of the queue page', () => {
  const heads = (wrapper: ReturnType<typeof mountPage>) => wrapper.findAll('thead th button').map((button) => button.text());
  const page = async (query: Record<string, string> = {}): Promise<ReturnType<typeof mountPage>> => {
    route.query = query;
    listOutcome = [() => ({ items: [item('a', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    return wrapper;
  };

  it('opens by priority, and orders by the column that is pressed', async () => {
    const wrapper = await page();
    expect(listQueries[0]).toMatchObject({ sort: 'triage' });
    expect(wrapper.get('thead th.col-tape').attributes('aria-sort')).toBe('ascending');
    await wrapper.get('thead th.col-ticket button').trigger('click');
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox', query: { sort: 'subject' } });
    wrapper.unmount();
  });

  it('asks the API for the order of the address, and turns it around and back from its head', async () => {
    const wrapper = await page({ sort: 'lastMessage-desc' });
    expect(listQueries[0]).toMatchObject({ sort: 'lastMessage', direction: 'desc' });
    expect(wrapper.get('thead th.col-last').attributes('aria-sort')).toBe('descending');
    expect(wrapper.get<HTMLSelectElement>('#filter-sort').element.value).toBe('lastMessage-desc');
    await wrapper.get('thead th.col-last button').trigger('click');
    expect(replace).toHaveBeenLastCalledWith({ path: '/inbox', query: { sort: 'lastMessage' } });
    wrapper.unmount();
  });

  it('does not order by the SLA where no clock runs, and keeps it in the address for the list where one does', async () => {
    const wrapper = await page({ sort: 'due-desc', status: 'SOLVED' });
    expect(listQueries[0]).toMatchObject({ sort: 'triage' });
    expect(heads(wrapper)).not.toContain(es.inbox.table.sla);
    expect(wrapper.get('thead th.col-clock').text()).toBe(es.inbox.table.sla);
    expect(replace).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('orders by no column while a text is searched, where the relevance does', async () => {
    const wrapper = await page();
    await wrapper.get('input[type="search"]').setValue('factura');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(heads(wrapper)).toEqual([]);
    wrapper.unmount();
  });
});

// ADR-0118 §10: the clauses by custom field value and the columns of the address reach the list once the product's catalog is read; a field it lacks is left out of both.
describe('the custom field filter and columns of the queue page', () => {
  const PLATFORM = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
  const GONE = '3d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
  const catalog = { productId: 'p', maxActiveFields: 50, topicRules: [], fields: [{ id: PLATFORM, key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }], archived: false, fill: 'MANUAL', source: 'STATIC', trust: null, help: null, condition: null, defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false }] };

  it('asks the list for the clauses and the columns, and shows a column per chosen field', async () => {
    fieldCatalog.value = catalog;
    route.query = { field: `${PLATFORM}:is:web`, column: PLATFORM };
    listOutcome = [() => ({ items: [{ ...item('a', 'UNO-1'), customFields: [{ fieldId: PLATFORM, key: 'platform', fill: 'MANUAL', value: 'web', label: 'Web' }] }], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(listQueries[0]).toMatchObject({ customField: [`${PLATFORM}:is:web`], customFieldColumn: [PLATFORM] });
    expect(wrapper.findAll('thead th.col-field').map((th) => th.text())).toEqual(['Plataforma']);
    expect(wrapper.get('td.row__field').text()).toBe('Web');
    wrapper.unmount();
  });

  it('waits for the catalog when the address names a field, then leaves out and cleans what the product lacks', async () => {
    route.query = { field: [`${GONE}:is:web`, `${PLATFORM}:is:web`] as unknown as string, column: GONE, priority: 'URGENT' };
    const wrapper = mountPage();
    await flushPromises();
    expect(listCalls).toBe(0);
    fieldCatalog.value = catalog;
    await flushPromises();
    expect(listQueries[0]).toMatchObject({ customField: [`${PLATFORM}:is:web`], priority: ['URGENT'] });
    expect(listQueries[0]).not.toHaveProperty('customFieldColumn');
    expect(replace).toHaveBeenCalledWith({ path: '/inbox', query: { priority: 'URGENT', field: `${PLATFORM}:is:web` } });
    wrapper.unmount();
  });
});

// ADR-0190: the empty states of the queues, with the Tasu of a construction company.
describe('what Tasu says in an empty queue', () => {
  const { wear } = usePanelTasu();
  beforeEach(() => wear('construction'));
  afterEach(() => wear('general'));
  const says = es.tasu.construction.says;
  async function lineOf(): Promise<string | undefined> {
    const wrapper = mountPage();
    await flushPromises();
    const line = wrapper.find('[data-part="tasu-line"]');
    const text = line.exists() ? line.text() : undefined;
    wrapper.unmount();
    return text;
  }

  it('is glad when nothing is left, and looked everywhere when nothing matches', async () => {
    expect(Object.values(says.allClear)).toContain(await lineOf());
    route.query = { priority: 'URGENT' };
    expect(await lineOf()).toBe(says.noResults.first);
  });

  it('says nothing in the discarded tickets, without a product, nor when the list could not be read', async () => {
    currentView.value = 'discarded';
    route.params.view = 'discarded';
    expect(await lineOf()).toBeUndefined();
    currentView.value = 'inbox';
    route.params.view = 'inbox';
    listOutcome = [() => Promise.reject(new Error('down'))];
    expect(await lineOf()).toBeUndefined();
    workspace.productList.value = [];
    workspace.productId.value = undefined;
    expect(await lineOf()).toBeUndefined();
  });
});
