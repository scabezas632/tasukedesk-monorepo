// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref, watch } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import { createLookup } from '../../utils/directory';
import type { Directory } from '../../utils/directory';
import CompanyPage from '../companies/[companyId].vue';

/**
 * The page of one company (ADR-0032, updated): its name and domains, and the history of its tickets in the product in use (the snapshot of each ticket says the company). Mounted outside
 * Nuxt, so the auto-imported composables are globals the test arranges and what the page asks of the API can be read.
 */
const COMPANY = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const problem = (code: string, statusCode = 404) => Object.assign(new Error(code), { statusCode, data: { data: { code } } });
const item = (id: string, number: string, subject = `Asunto ${number}`) => ({
  id,
  number,
  productId: 'p',
  ownerTeamId: 'team1',
  priority: 'NORMAL',
  statusId: 's-new',
  statusCategory: 'NEW',
  topicId: null,
  assigneeId: null,
  subject,
  excerpt: '',
  contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: COMPANY },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T08:00:00.000Z',
  messageCount: 1,
  discard: null,
});
const acme = { id: COMPANY, name: 'Acme', domains: ['acme.test', 'acme.example'] };
const directory: Directory = {
  defaultNewStatusId: 's-new',
  statuses: [{ id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }],
  topics: [],
  teams: [],
  agents: [],
  companies: [{ id: COMPANY, name: 'Acme', domains: [] }],
  tags: [{ id: 'tg-vip', productId: 'p', name: 'VIP', color: null, archived: false }],
};

type Agent = { platformAdmin: boolean; memberships: unknown[] } | undefined;
let route: { params: Record<string, string>; path: string; query: Record<string, string> };
let agent: Ref<Agent>;
let productId: Ref<string | undefined>;
let calls: Array<{ url: string; query?: Record<string, unknown> }>;
let companyOutcome: Array<() => unknown>;
let listOutcome: Array<() => unknown>;
let policiesOutcome: Array<() => unknown>;
let contactsOutcome: Array<() => unknown>;
let submitted: unknown[];
let followed: boolean;
let slackStatus: string;
let refreshDirectory: ReturnType<typeof vi.fn>;
let router: { replace: ReturnType<typeof vi.fn>; push: ReturnType<typeof vi.fn> };
const POLICIES = {
  items: [
    { productId: 'p2', productName: 'Producto Dos', policyId: 'pol-0', policyName: 'Estándar', assigned: false },
    { productId: 'p', productName: 'Producto Uno', policyId: 'pol-1', policyName: 'Premium', assigned: true },
  ],
};

beforeEach(() => {
  route = reactive({ params: { companyId: COMPANY }, path: `/companies/${COMPANY}`, query: {} });
  agent = ref<Agent>({ platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }] });
  productId = ref<string | undefined>('p');
  calls = [];
  companyOutcome = [];
  listOutcome = [];
  policiesOutcome = [];
  contactsOutcome = [];
  submitted = [];
  followed = false;
  slackStatus = 'AVAILABLE';
  refreshDirectory = vi.fn(() => Promise.resolve());
  const api = vi.fn((url: string, options?: { query?: Record<string, unknown>; method?: string }) => {
    calls.push({ url, ...(options?.query === undefined ? {} : { query: options.query }) });
    if (url.endsWith('/directory')) return Promise.resolve().then(() => (url === '/api/products/p/directory' ? directory : { ...directory, statuses: [{ id: 's-dos', name: 'En curso', category: 'OPEN', archived: false, syncRole: null }], agents: [{ id: 'a9', displayName: 'Bea Dos', active: true }] }));
    if (url === '/api/me/subscriptions') return Promise.resolve({ items: followed ? [{ target: 'COMPANY', targetId: COMPANY, name: 'Acme', companyName: null, createdAt: '2026-12-03T10:00:00.000Z' }] : [] });
    if (url === `/api/me/subscriptions/companies/${COMPANY}`) {
      followed = options?.method === 'PUT';
      return Promise.resolve(undefined);
    }
    if (url === '/api/me/slack-direct-messages') return Promise.resolve({ status: slackStatus });
    if (url === '/api/contacts') {
      const next = contactsOutcome.shift();
      return Promise.resolve().then(() => (next === undefined ? { items: [], nextCursor: null } : next()));
    }
    if (url === `/api/companies/${COMPANY}/tags`) return Promise.resolve({ items: [{ productId: 'p', productName: 'Producto Uno', tagIds: ['tg-vip'] }] });
    if (url.endsWith('/sla-policies')) {
      const next = policiesOutcome.shift();
      return Promise.resolve().then(() => (next === undefined ? POLICIES : next()));
    }
    const queue = url === '/api/tickets' ? listOutcome : companyOutcome;
    const next = queue.shift();
    return Promise.resolve().then(() => (next === undefined ? (url === '/api/tickets' ? { items: [], nextCursor: null } : acme) : next()));
  });
  // The router moves the reactive route, as Nuxt's does: the page reads its tab back from the address.
  const go = (to: { query?: Record<string, string> }): Promise<void> => {
    route.query = { ...(to.query ?? {}) };
    return Promise.resolve();
  };
  router = { replace: vi.fn(go), push: vi.fn(go) };
  Object.assign(globalThis, {
    useRouter: () => router,
    definePageMeta: () => undefined,
    useHead: () => undefined,
    useRoute: () => route,
    useApi: () => api,
    useNow: () => ref(Date.parse('2026-10-08T12:00:00.000Z')),
    useWorkspace: () => ({
      me: { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) },
      agent,
      productId,
      productList: ref([{ id: 'p', name: 'Producto Uno', prefix: 'UNO', active: true }, { id: 'p2', name: 'Producto Dos', prefix: 'DOS', active: true }]),
      products: { status: ref('success'), error: ref(undefined), refresh: vi.fn() },
    }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true), error: ref(undefined), refresh: refreshDirectory }),
    // The submit of the dialogs: what it was asked to send, then the reading again it was given.
    useConfigSubmit: (refresh: () => Promise<unknown>) => async (action: unknown) => {
      submitted.push(action);
      await refresh();
      return { ok: true };
    },
    useAsyncData: (_key: string, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>();
      const error = ref<unknown>();
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
        }
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const NuxtLink = { props: ['to'], template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>' };
const mountPage = () => mount(CompanyPage, { attachTo: document.body, global: { stubs: { NuxtLink } } });
const listCalls = () => calls.filter((call) => call.url === '/api/tickets');
const policyCalls = () => calls.filter((call) => call.url.endsWith('/sla-policies'));
const contactCalls = () => calls.filter((call) => call.url === '/api/contacts');

describe('the page of a company', () => {
  // Product owner decision (2026-10-15): the history spans every product of the viewer, as the contact page does; the API scopes the list to what the agent may read.
  it('shows its name and its domains, and the tickets whose snapshot has the company, in every product of the viewer: no product filter is sent', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1'), item('tk2', 'UNO-2')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Acme');
    expect(wrapper.findAll('[data-part="domain"]').map((d) => d.text())).toEqual(['acme.test', 'acme.example']);
    expect(wrapper.text()).toContain('Asunto UNO-1');
    expect(wrapper.text()).toContain('Asunto UNO-2');
    expect(calls[0]).toEqual({ url: `/api/companies/${COMPANY}` });
    expect(listCalls()[0]?.query).toEqual({ companyId: COMPANY, sort: 'newest', limit: 30 });
    expect(listCalls()[0]?.query).not.toHaveProperty('productId');
    wrapper.unmount();
  });

  it('puts the way back to the registry inside the frame of the page, above its title', async () => {
    const wrapper = mountPage();
    await flushPromises();
    const back = wrapper.get('section.cfg nav [data-part="back"]');
    expect(back.attributes('href')).toBe('/companies');
    expect(back.text()).toBe(es.companies.back);
    wrapper.unmount();
  });

  it('lists the domains as a real list: every child of the list is an item', async () => {
    const wrapper = mountPage();
    await flushPromises();
    const children = [...wrapper.get('ul.cfg-chips').element.children];
    expect(children).toHaveLength(2);
    expect(children.every((child) => child.tagName === 'LI')).toBe(true);
    wrapper.unmount();
  });

  it('says the customer and the product of each ticket, and not the company again: the page is about it', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1'), { ...item('tk2', 'DOS-1'), productId: 'p2' }], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    const rows = wrapper.findAll('tbody tr');
    expect(rows[0]?.get('[data-part="contact"]').text()).toBe('Jane Customer');
    expect(rows[0]?.get('[data-part="product"]').text()).toBe('Producto Uno');
    expect(rows[1]?.get('[data-part="product"]').text()).toBe('Producto Dos');
    expect(wrapper.get('tbody').text()).not.toContain('Acme');
    expect(wrapper.find('tbody [data-part="company"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the tickets in the table of the inbox, named from the directory of each ticket\'s own product', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1'), { ...item('tk2', 'DOS-1'), productId: 'p2', statusId: 's-dos', statusCategory: 'OPEN', assigneeId: 'a9' }], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    const table = wrapper.get('.inbox table');
    expect(table.attributes('aria-label')).toBe(es.companies.history.title);
    const rows = table.findAll('tbody tr');
    expect(rows[0]?.get('.row__seal [data-part="status"]').text()).toBe('Nuevo');
    expect(rows[0]?.get('[data-part="assignee"]').text()).toBe(es.inbox.row.unassigned);
    expect(rows[1]?.get('.row__seal [data-part="status"]').text()).toBe('En curso');
    expect(rows[1]?.get('[data-part="assignee"]').text()).toBe('Bea Dos');
    expect(calls.filter((call) => call.url.endsWith('/directory')).map((call) => call.url).sort()).toEqual(['/api/products/p/directory', '/api/products/p2/directory']);
    expect(table.find('thead button').exists()).toBe(false); // the history has one order: nothing to toggle
    wrapper.unmount();
  });

  it('names the status of a ticket by its category while the directory of its product is not there', async () => {
    listOutcome = [() => ({ items: [{ ...item('tk3', 'TRE-1'), productId: 'p3', statusId: 's-tres', statusCategory: 'ON_HOLD' }], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('.row__seal [data-part="status"]').text()).toBe(es.tickets.category.ON_HOLD);
    wrapper.unmount();
  });

  it('offers the way back to the registry', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe('/companies');
    wrapper.unmount();
  });

  it('opens a ticket in the inbox, where the detail is', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.findAll('a[href="/inbox/tk1"]').length).toBeGreaterThan(0);
    wrapper.unmount();
  });

  it('says in words that the company has no ticket the viewer can see', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.companies.history.empty.title);
    wrapper.unmount();
  });

  it('pages the history: load more asks with the cursor and adds the rows, and the end is said', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: 'c2' }), () => ({ items: [item('tk2', 'UNO-2')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).not.toContain('Asunto UNO-2');
    await wrapper.findAll('button').find((b) => b.text() === es.inbox.loadMore)!.trigger('click');
    await flushPromises();
    expect(listCalls()[1]?.query).toEqual({ companyId: COMPANY, sort: 'newest', limit: 30, cursor: 'c2' });
    expect(wrapper.text()).toContain('Asunto UNO-1');
    expect(wrapper.text()).toContain('Asunto UNO-2');
    expect(wrapper.text()).toContain(es.inbox.end);
    wrapper.unmount();
  });

  it('never shows an address: the rows carry the name the list gives, and nothing else of the customer', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('Jane Customer');
    expect(wrapper.html()).not.toMatch(/@/);
    wrapper.unmount();
  });

  // The page is reused when the agent goes from one company to another: nothing of the first may stay on screen under the second's address.
  it('shows nothing of the previous company while the next one loads, and its history is the next one\'s', async () => {
    const OTHER = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a10';
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Acme');
    let release: (value: unknown) => void = () => undefined;
    companyOutcome = [() => new Promise((resolve) => (release = resolve))];
    listOutcome = [() => ({ items: [item('tk9', 'UNO-9')], nextCursor: null })];
    route.params.companyId = OTHER;
    await flushPromises();
    expect(wrapper.text()).not.toContain('Acme');
    expect(wrapper.findAll('[data-part="domain"]')).toHaveLength(0);
    expect(wrapper.text()).not.toContain('Asunto UNO-1');
    expect(listCalls()).toHaveLength(1); // the history of the new company waits for the company itself
    release({ id: OTHER, name: 'Globex', domains: ['globex.test'] });
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Globex');
    expect(wrapper.findAll('[data-part="domain"]').map((d) => d.text())).toEqual(['globex.test']);
    expect(listCalls()[1]?.query).toMatchObject({ companyId: OTHER });
    expect(wrapper.text()).toContain('Asunto UNO-9');
    wrapper.unmount();
  });

  it('says why the company could not be read, and reads it again on retry', async () => {
    companyOutcome = [() => Promise.reject(problem('COMPANY_NOT_FOUND'))];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.errors.COMPANY_NOT_FOUND);
    expect(listCalls()).toEqual([]);
    companyOutcome = [() => acme];
    await wrapper.findAll('button').find((b) => b.text() === es.common.retry)!.trigger('click');
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Acme');
    wrapper.unmount();
  });

  it('keeps the company on screen when the history cannot be read, says why, and asks again on retry', async () => {
    listOutcome = [() => Promise.reject(problem('RATE_LIMITED', 429)), () => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Acme');
    expect(wrapper.text()).toContain(es.errors.RATE_LIMITED);
    await wrapper.findAll('button').find((b) => b.text() === es.common.retry)!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Asunto UNO-1');
    wrapper.unmount();
  });

  it('does not depend on the product in use: the history is the same with another product or none chosen, and is not read again', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    productId.value = undefined;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('Asunto UNO-1');
    const before = listCalls().length;
    productId.value = 'p';
    await flushPromises();
    expect(listCalls().length).toBe(before);
    expect(wrapper.text()).toContain('Asunto UNO-1');
    wrapper.unmount();
  });

  it('asks for nothing of an agent with no role anywhere, and says the screen is not theirs', async () => {
    agent.value = { platformAdmin: false, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    expect(calls).toEqual([]);
    expect(wrapper.text()).toContain(es.config.forbiddenMember.title);
    wrapper.unmount();
  });

  // R3: the organization admin without a role in any product may read the registry (ADR-0038) but sees no ticket of any product (ADR-0057 §2): the history is not asked for, and the page
  // says why instead of showing an empty table.
  it('asks no history for an organization admin without a role in a product, and says they have no product to see tickets in', async () => {
    agent.value = { platformAdmin: true, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Acme');
    expect(listCalls()).toEqual([]);
    expect(wrapper.text()).toContain(es.companies.history.noMembership.title);
    expect(wrapper.text()).toContain(es.companies.history.noMembership.text);
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows a dash for the product of a ticket whose product the viewer cannot name', async () => {
    listOutcome = [() => ({ items: [{ ...item('tk9', 'ZZZ-1'), productId: 'unknown' }], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('tbody [data-part="product"]').text()).toBe(es.common.none);
    expect(wrapper.text()).toContain('Asunto ZZZ-1');
    wrapper.unmount();
  });

  // ADR-0060 §6: read only, the policy the company has in each product of the viewer: the assigned one by its name, or the default one said as such.
  it('says the SLA policy of the company in each product of the viewer, the default one in words, with nothing to change', async () => {
    route.query = { tab: 'policies' };
    const wrapper = mountPage();
    await flushPromises();
    const section = wrapper.get('[data-part="company-sla-policies"]');
    expect(section.attributes('role')).toBe('tabpanel');
    expect(section.findAll('dt').map((term) => term.text())).toEqual(['Producto Dos', 'Producto Uno']);
    expect(section.findAll('dd').map((value) => value.text())).toEqual([es.companies.slaPolicies.default.replace('{name}', 'Estándar'), 'Premium']);
    expect(section.find('button, select, input').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the company on screen when its policies cannot be read, and says why', async () => {
    policiesOutcome = [() => Promise.reject(problem('API_UNREACHABLE', 502))];
    route.query = { tab: 'policies' };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Acme');
    expect(wrapper.get('[data-part="company-sla-policies"]').text()).toContain(es.errors.API_UNREACHABLE);
    wrapper.unmount();
  });

  it('asks no policy for an organization admin without a role in a product', async () => {
    agent.value = { platformAdmin: true, memberships: [] };
    route.query = { tab: 'policies' };
    const wrapper = mountPage();
    await flushPromises();
    expect(policyCalls()).toEqual([]);
    expect(wrapper.find('[data-part="company-sla-policies"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

const tabNames = (wrapper: ReturnType<typeof mountPage>) => wrapper.findAll('[role="tab"]').map((tab) => tab.text());
const selectedTab = (wrapper: ReturnType<typeof mountPage>) => wrapper.get('[role="tab"][aria-selected="true"]').text();
const clickTab = async (wrapper: ReturnType<typeof mountPage>, name: string): Promise<void> => {
  await wrapper.findAll('[role="tab"]').find((tab) => tab.text() === name)!.trigger('click');
  await flushPromises();
};

// ADR-0140 §1, S8: «Seguir» in the header of the page, for an agent with a role in a product.
describe('the follow button of the page of a company', () => {
  const header = (wrapper: ReturnType<typeof mountPage>) => wrapper.get('[data-part="follow-button"]');

  it('offers «Seguir» in the header of the page, as its action', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(header(wrapper).text()).toBe('Seguir');
    expect(header(wrapper).classes()).toContain('btn--action');
    expect(calls.map((call) => call.url)).toContain('/api/me/subscriptions');
    wrapper.unmount();
  });

  it('follows the company, and says so with what the agent will get', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await header(wrapper).trigger('click');
    await flushPromises();
    expect(calls.map((call) => call.url)).toContain(`/api/me/subscriptions/companies/${COMPANY}`);
    expect(header(wrapper).text()).toBe('Dejar de seguir');
    expect(document.body.textContent).toContain('Ahora sigues a Acme');
    expect(document.body.textContent).toContain('Te avisaremos en la campana cuando se abra un ticket de esta empresa o se le vincule uno.');
    expect(document.body.querySelector('[data-part="follow-slack"]')).not.toBeNull();
    wrapper.unmount();
  });

  it('shows «Dejar de seguir» when the company is already followed', async () => {
    followed = true;
    const wrapper = mountPage();
    await flushPromises();
    expect(header(wrapper).text()).toBe('Dejar de seguir');
    expect(header(wrapper).classes()).toContain('btn--secondary');
    wrapper.unmount();
  });

  it('shows no button to an organization admin without a role in a product, who sees the registry only', async () => {
    agent.value = { platformAdmin: true, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="follow-button"]').exists()).toBe(false);
    expect(calls.map((call) => call.url)).not.toContain('/api/me/subscriptions');
    wrapper.unmount();
  });
});

describe('the tabs of the page of a company', () => {
  it('keeps the name and the domains above the tabs, and opens on «Tickets»', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[role="tablist"]').attributes('aria-label')).toBe(es.companies.tabs.label);
    expect(selectedTab(wrapper)).toBe(es.companies.tabs.tickets);
    expect(wrapper.get('[role="tabpanel"]').attributes('aria-label')).toBe(es.companies.tabs.tickets);
    const tablist = wrapper.get('[role="tablist"]').element;
    expect(wrapper.get('h1').element.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(wrapper.get('[data-part="domain"]').element.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    wrapper.unmount();
  });

  it('shows a member the tabs that have a panel: «Tickets», «Contactos», «Políticas» and «Etiquetas»', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(tabNames(wrapper)).toEqual([es.companies.tabs.tickets, es.companies.tabs.contacts, es.companies.tabs.policies, es.companies.tabs.tags]);
    wrapper.unmount();
  });

  it('reads the policies only when «Políticas» opens, and the history only while «Tickets» has been open', async () => {
    route.query = { tab: 'policies' };
    const wrapper = mountPage();
    await flushPromises();
    expect(listCalls()).toEqual([]);
    expect(policyCalls()).toHaveLength(1);
    await clickTab(wrapper, es.companies.tabs.tickets);
    expect(listCalls()).toHaveLength(1);
    await clickTab(wrapper, es.companies.tabs.policies);
    await clickTab(wrapper, es.companies.tabs.tickets);
    expect(listCalls()).toHaveLength(1); // kept while the page shows the same company
    expect(policyCalls()).toHaveLength(1);
    wrapper.unmount();
  });

  it('puts the tab in the address by replacing it, and leaves the default tab out', async () => {
    route.query = { tab: 'tickets' };
    const wrapper = mountPage();
    await flushPromises();
    await clickTab(wrapper, es.companies.tabs.policies);
    expect(router.replace).toHaveBeenLastCalledWith({ path: `/companies/${COMPANY}`, query: { tab: 'policies' } });
    expect(router.push).not.toHaveBeenCalled();
    expect(selectedTab(wrapper)).toBe(es.companies.tabs.policies);
    expect(wrapper.find('[data-part="company-sla-policies"]').exists()).toBe(true);
    await clickTab(wrapper, es.companies.tabs.tickets);
    expect(router.replace).toHaveBeenLastCalledWith({ path: `/companies/${COMPANY}`, query: {} });
    wrapper.unmount();
  });

  it('follows the address: a link to a tab opens it, and going back to the plain address opens «Tickets»', async () => {
    route.query = { tab: 'policies' };
    const wrapper = mountPage();
    await flushPromises();
    expect(selectedTab(wrapper)).toBe(es.companies.tabs.policies);
    route.query = {};
    await flushPromises();
    expect(selectedTab(wrapper)).toBe(es.companies.tabs.tickets);
    expect(wrapper.find('[data-part="company-sla-policies"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens «Tickets» when the address names a tab that does not exist or that the viewer cannot use', async () => {
    for (const tab of ['nonsense', 'settings']) {
      route.query = { tab };
      const wrapper = mountPage();
      await flushPromises();
      expect(selectedTab(wrapper)).toBe(es.companies.tabs.tickets);
      wrapper.unmount();
    }
  });

  it('moves between the tabs with the arrow keys', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[role="tab"][aria-selected="true"]').trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(selectedTab(wrapper)).toBe(es.companies.tabs.contacts);
    await wrapper.get('[role="tab"][aria-selected="true"]').trigger('keydown', { key: 'End' });
    await flushPromises();
    expect(selectedTab(wrapper)).toBe(es.companies.tabs.tags);
    wrapper.unmount();
  });

  // ADR-0091 §3: «Etiquetas» reads the tags of the company in each product of the viewer when it opens, named from each product's catalog.
  it('reads the tags of the company only when «Etiquetas» opens, and names them from the catalog of each product', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(calls.some((call) => call.url.endsWith('/tags'))).toBe(false);
    await clickTab(wrapper, es.companies.tabs.tags);
    await flushPromises();
    expect(calls.filter((call) => call.url === `/api/companies/${COMPANY}/tags`)).toHaveLength(1);
    const section = wrapper.get('[data-part="company-tags"]');
    expect(section.attributes('role')).toBe('tabpanel');
    expect(section.get('[data-product-id="p"]').findAll('[data-part="tag-name"]').map((name) => name.text())).toEqual(['VIP']);
    expect(section.find('[data-part="edit-company-tags"]').exists()).toBe(false); // an AGENT reads them only
    wrapper.unmount();
  });

  it('offers Producto › SLA from «Políticas» only to the administrator of the product in use', async () => {
    route.query = { tab: 'policies' };
    const reader = mountPage();
    await flushPromises();
    expect(reader.find('[data-part="edit-sla"]').exists()).toBe(false);
    reader.unmount();
    agent.value = { platformAdmin: false, memberships: [{ productId: 'p', role: 'PRODUCT_ADMIN' }] };
    const admin = mountPage();
    await flushPromises();
    expect(admin.get('[data-part="edit-sla"]').attributes('href')).toBe('/product/sla');
    expect(admin.get('[data-part="edit-sla"]').text()).toBe(es.companies.slaPolicies.edit);
    admin.unmount();
  });

  it('shows an organization admin without a role in a product only «Configuración», and says why there are no tickets', async () => {
    agent.value = { platformAdmin: true, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    expect(tabNames(wrapper)).toEqual([es.companies.tabs.settings]);
    expect(wrapper.find('[data-part="no-membership"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="company-settings"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('gives the platform admin with a role every tab, «Configuración» last', async () => {
    agent.value = { platformAdmin: true, memberships: [{ productId: 'p', role: 'AGENT' }] };
    const wrapper = mountPage();
    await flushPromises();
    expect(tabNames(wrapper)).toEqual([es.companies.tabs.tickets, es.companies.tabs.contacts, es.companies.tabs.policies, es.companies.tabs.tags, es.companies.tabs.settings]);
    wrapper.unmount();
  });
});

const jane = { id: 'ct1', displayName: 'Jane Customer', email: 'jane@acme.test', companyId: COMPANY, companyName: 'Acme' };
const tomas = { id: 'ct2', displayName: 'Tomás Pérez', companyId: COMPANY, companyName: 'Acme' };

describe('the contacts of a company', () => {
  it('lists them only when «Contactos» opens, from the directory filtered by the company', async () => {
    contactsOutcome = [() => ({ items: [jane, tomas], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(contactCalls()).toEqual([]);
    await clickTab(wrapper, es.companies.tabs.contacts);
    expect(contactCalls()).toEqual([{ url: '/api/contacts', query: { limit: 30, companyId: COMPANY } }]);
    const panel = wrapper.get('[data-part="company-contacts"]');
    expect(panel.attributes('role')).toBe('tabpanel');
    expect(panel.get('table').attributes('aria-label')).toBe(es.companies.contacts.title);
    expect(panel.findAll('[data-part="name"]').map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Jane Customer', '/contacts/ct1'],
      ['Tomás Pérez', '/contacts/ct2'],
    ]);
    expect(panel.find('[data-part="company"]').exists()).toBe(false); // the page is the company
    wrapper.unmount();
  });

  // ADR-0057 §3: the e-mail only when the API gave it, and nothing where it would be otherwise.
  it('shows the e-mail of a contact only when the API gave it', async () => {
    contactsOutcome = [() => ({ items: [jane, tomas], nextCursor: null })];
    route.query = { tab: 'contacts' };
    const wrapper = mountPage();
    await flushPromises();
    const emails = wrapper.findAll('[data-part="company-contacts"] [data-part="email"]');
    expect(emails.map((email) => email.text())).toEqual(['jane@acme.test']);
    wrapper.unmount();
  });

  it('pages them like the list of contacts: load more asks with the cursor and adds the rows, and the end is said', async () => {
    contactsOutcome = [() => ({ items: [jane], nextCursor: 'c2' }), () => ({ items: [tomas], nextCursor: null })];
    route.query = { tab: 'contacts' };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).not.toContain('Tomás Pérez');
    await wrapper.findAll('button').find((b) => b.text() === es.contacts.loadMore)!.trigger('click');
    await flushPromises();
    expect(contactCalls()[1]?.query).toEqual({ limit: 30, companyId: COMPANY, cursor: 'c2' });
    expect(wrapper.text()).toContain('Tomás Pérez');
    expect(wrapper.text()).toContain(es.contacts.end);
    wrapper.unmount();
  });

  it('says in words that the company has no contact the viewer can see', async () => {
    route.query = { tab: 'contacts' };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.companies.contacts.empty.title);
    wrapper.unmount();
  });

  it('keeps the company on screen when its contacts cannot be read, says why, and asks again on retry', async () => {
    contactsOutcome = [() => Promise.reject(problem('API_UNREACHABLE', 502)), () => ({ items: [jane], nextCursor: null })];
    route.query = { tab: 'contacts' };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Acme');
    expect(wrapper.get('[data-part="company-contacts"]').text()).toContain(es.errors.API_UNREACHABLE);
    await wrapper.findAll('button').find((b) => b.text() === es.common.retry)!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Jane Customer');
    wrapper.unmount();
  });

  it('asks no contact for an organization admin without a role in a product', async () => {
    agent.value = { platformAdmin: true, memberships: [] };
    route.query = { tab: 'contacts' };
    const wrapper = mountPage();
    await flushPromises();
    expect(contactCalls()).toEqual([]);
    wrapper.unmount();
  });
});

describe('the settings of a company on its page', () => {
  it('are not there for who does not keep the registry, not even by the address', async () => {
    route.query = { tab: 'settings' };
    const wrapper = mountPage();
    await flushPromises();
    expect(tabNames(wrapper)).not.toContain(es.companies.tabs.settings);
    expect(wrapper.find('[data-part="company-settings"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="rename"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('let the platform admin rename the company and edit its domains, and read the company and the directory again after a change', async () => {
    agent.value = { platformAdmin: true, memberships: [{ productId: 'p', role: 'AGENT' }] };
    route.query = { tab: 'settings' };
    const wrapper = mountPage();
    await flushPromises();
    const panel = wrapper.get('[data-part="company-settings"]');
    expect(panel.attributes('role')).toBe('tabpanel');
    expect(panel.findAll('[data-part="domain"]').map((chip) => chip.text())).toEqual(['acme.test', 'acme.example']);
    await panel.get('[data-part="rename"]').trigger('click');
    const dialog = wrapper.findAll('dialog').find((d) => d.text().includes(es.config.companies.renameTitle.replace('{company}', 'Acme')))!;
    companyOutcome = [() => ({ ...acme, name: 'Acme SA' })];
    await dialog.get('input').setValue('Acme SA');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submitted).toEqual([{ kind: 'company.rename', companyId: COMPANY, name: 'Acme SA' }]);
    expect(refreshDirectory).toHaveBeenCalled();
    expect(wrapper.get('h1').text()).toBe('Acme SA');
    wrapper.unmount();
  });
});
