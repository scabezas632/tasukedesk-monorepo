// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, reactive, ref, watch } from 'vue';
import type { PropType, Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import ContactPage from '../contacts/[contactId].vue';

/**
 * The page of one contact (ADR-0057): who they are, their company, the e-mail only when the API gave it, and the history of the tickets the agent may read, in every product they work in.
 * Mounted outside Nuxt, so the auto-imported composables are globals the test arranges and what the page asks of the BFF can be read.
 */
const CONTACT = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a10';
const OTHER = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a11';
const COMPANY = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const problem = (code: string, statusCode = 404) => Object.assign(new Error(code), { statusCode, data: { data: { code } } });
const jane = { id: CONTACT, displayName: 'Jane Customer', email: 'jane@acme.test', companyId: COMPANY, companyName: 'Acme' };
const hidden = { id: CONTACT, displayName: 'Jane Customer', companyId: COMPANY, companyName: 'Acme' };
const item = (id: string, number: string) => ({
  id,
  number,
  productId: 'p1',
  ownerTeamId: 'team1',
  priority: 'NORMAL',
  statusId: 's-new',
  statusCategory: 'NEW',
  topicId: null,
  assigneeId: null,
  subject: `Asunto ${number}`,
  excerpt: '',
  contact: { contactId: CONTACT, displayName: 'Jane Customer', companyId: COMPANY },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T08:00:00.000Z',
  messageCount: 1,
  discard: null,
  source: 'API',
});

const DIRECTORY = { defaultNewStatusId: 's-new', statuses: [{ id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [], companies: [] };

type Agent = { platformAdmin: boolean; memberships: unknown[] } | undefined;
let route: { params: Record<string, string>; path: string; query: Record<string, string> };
let agent: Ref<Agent>;
let calls: Array<{ url: string; query?: Record<string, unknown> }>;
let contactOutcome: Array<() => unknown>;
let listOutcome: Array<() => unknown>;
let followed: boolean;

beforeEach(() => {
  route = reactive({ params: { contactId: CONTACT }, path: `/contacts/${CONTACT}`, query: {} });
  agent = ref<Agent>({ platformAdmin: false, memberships: [{ productId: 'p1', role: 'AGENT' }] });
  calls = [];
  contactOutcome = [];
  listOutcome = [];
  followed = false;
  const api = vi.fn((url: string, options?: { query?: Record<string, unknown>; method?: string }) => {
    calls.push({ url, ...(options?.query === undefined ? {} : { query: options.query }) });
    if (url.endsWith('/directory')) return Promise.resolve(DIRECTORY);
    if (url === '/api/me/subscriptions') return Promise.resolve({ items: followed ? [{ target: 'CONTACT', targetId: CONTACT, name: 'Jane Customer', companyName: 'Acme', createdAt: '2026-12-03T10:00:00.000Z' }] : [] });
    if (url === `/api/me/subscriptions/contacts/${CONTACT}`) {
      followed = options?.method === 'PUT';
      return Promise.resolve(undefined);
    }
    if (url === '/api/me/slack-direct-messages') return Promise.resolve({ status: 'ORGANIZATION_OFF' });
    if (url === `/api/knowledge/readers/${CONTACT}/readings`) return Promise.resolve({ items: [{ productId: 'p1', articleId: 'a1', title: 'Cambiar la clave', place: 'ACADEMY', readAt: '2026-12-24T12:00:00.000Z', resolved: true, published: true, completed: false }] });
    if (url === `/api/knowledge/readers/${CONTACT}`) return Promise.resolve({ items: [{ productId: 'p1', readings: 2, completed: 0, passed: 0, attempts: 0, certificates: 0 }] });
    if (url.startsWith('/api/knowledge/readers/')) return Promise.resolve({ items: [] });
    const queue = url === '/api/tickets' ? listOutcome : contactOutcome;
    const next = queue.shift();
    return Promise.resolve().then(() => (next === undefined ? (url === '/api/tickets' ? { items: [], nextCursor: null } : jane) : next()));
  });
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useHead: () => undefined,
    useRoute: () => route,
    useApi: () => api,
    useNow: () => ref(Date.parse('2026-10-08T12:00:00.000Z')),
    useWorkspace: () => ({
      me: { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) },
      agent,
      productList: ref([{ id: 'p1', name: 'Producto Uno', prefix: 'UNO', active: true }]),
    }),
    useAsyncData: (_key: unknown, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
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
const QueryLink = defineComponent({
  props: { to: { type: [String, Object] as PropType<string | { path: string; query?: Record<string, string> }>, required: true } },
  setup: (props, { slots }) => () => h('a', { href: typeof props.to === 'string' ? props.to : `${props.to.path}${props.to.query === undefined ? '' : `?${new URLSearchParams(props.to.query).toString()}`}` }, slots.default?.()),
});
const mountPage = (options: { withQuery?: boolean } = {}) => mount(ContactPage, { attachTo: document.body, global: { stubs: { NuxtLink: options.withQuery === true ? QueryLink : NuxtLink } } });
const listCalls = () => calls.filter((call) => call.url === '/api/tickets');

describe('the page of a contact', () => {
  it('shows the name, the e-mail the API gave and the company, linked to its page', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(calls[0]).toEqual({ url: `/api/contacts/${CONTACT}` });
    expect(wrapper.get('h1').text()).toBe('Jane Customer');
    const details = wrapper.get('[data-part="details"]');
    expect(details.attributes('aria-label')).toBe(es.contacts.detail.label);
    expect(details.get('[data-part="email"]').text()).toBe('jane@acme.test');
    expect(details.text()).toContain(es.contacts.detail.email);
    const company = details.get('[data-part="company"]');
    expect(company.text()).toBe('Acme');
    expect(company.attributes('href')).toBe(`/companies/${COMPANY}`);
    wrapper.unmount();
  });

  // ADR-0191 §5: nobody is told of their tickets any more, so nobody follows them.
  it('says that their data are frozen, shows nothing of them and offers to follow nobody', async () => {
    const frozenAt = '2026-10-07T15:00:00.000Z';
    contactOutcome = [() => ({ id: CONTACT, displayName: 'Frozen data', companyId: null, companyName: null, frozenAt, contentWithheld: true })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Datos congelados');
    expect(wrapper.get('[data-part="frozen"]').text()).toContain('7 oct 2026');
    expect(wrapper.find('[data-part="details"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="follow"]').exists()).toBe(false);
    expect(calls.some(({ url }) => url.startsWith('/api/knowledge/readers/'))).toBe(false);
    wrapper.unmount();
    contactOutcome = [() => ({ ...jane, frozenAt })];
    const read = mountPage();
    await flushPromises();
    expect([read.get('h1').text(), read.find('[data-part="follow"]').exists()]).toEqual(['Jane Customer', false]);
    expect(read.get('[data-part="frozen"]').text()).toContain('responsable de privacidad');
    read.unmount();
  });

  // ADR-0057 §3: for who may not see it the e-mail is not in the answer, and the page has no place for it: no label, no dash, nothing that says there is one.
  it('has no e-mail anywhere, not even its label, when the API left it out', async () => {
    contactOutcome = [() => hidden];
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="email"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain(es.contacts.detail.email);
    expect(wrapper.html()).not.toMatch(/@/);
    wrapper.unmount();
  });

  it('tells what the contact read in the academy to any role in Desk, and what is kept only to who administers the product (ADR-0170 §10)', async () => {
    const asked = (path: string) => calls.filter((call) => call.url === `/api/knowledge/readers/${CONTACT}${path}`);
    const member = mountPage();
    await flushPromises();
    expect([asked('/readings').length, asked('').length]).toEqual([1, 0]);
    expect(member.get('[data-part="contact-academy"]').text()).toContain('Cambiar la clave');
    expect(member.find('[data-part="academy-erase"]').exists()).toBe(false);
    member.unmount();
    calls = [];
    agent.value = { platformAdmin: false, memberships: [{ productId: 'p1', role: 'PRODUCT_ADMIN' }] };
    const wrapper = mountPage();
    await flushPromises();
    expect([asked('/readings').length, asked('').length]).toEqual([1, 1]);
    expect(wrapper.get('[data-part="contact-academy"]').text()).toContain('Producto Uno');
    expect(wrapper.find('[data-part="academy-erase"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says in words that the contact has no company', async () => {
    contactOutcome = [() => ({ ...jane, companyId: null, companyName: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="details"]').get('[data-part="no-company"]').text()).toBe(es.contacts.noCompany);
    wrapper.unmount();
  });

  it('lists the history in every product the agent works in: the ticket list filtered by the contact, newest first', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1'), item('tk2', 'UNO-2')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(listCalls()[0]?.query).toEqual({ contactId: CONTACT, sort: 'newest', limit: 30 });
    expect(wrapper.text()).toContain('Asunto UNO-1');
    expect(wrapper.text()).toContain('Producto Uno');
    expect(wrapper.findAll('a[href="/inbox/tk2"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('pages the history: load more asks with the cursor and adds the rows, and the end is said', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: 'c2' }), () => ({ items: [item('tk2', 'UNO-2')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === es.inbox.loadMore)!.trigger('click');
    await flushPromises();
    expect(listCalls()[1]?.query).toEqual({ contactId: CONTACT, sort: 'newest', limit: 30, cursor: 'c2' });
    expect(wrapper.text()).toContain('Asunto UNO-1');
    expect(wrapper.text()).toContain('Asunto UNO-2');
    expect(wrapper.text()).toContain(es.inbox.end);
    wrapper.unmount();
  });

  it('says in words that there is no ticket the agent can see', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.contacts.history.empty.title);
    wrapper.unmount();
  });

  it('offers the way back to the directory', async () => {
    const wrapper = mountPage();
    await flushPromises();
    const back = wrapper.get('[data-part="back"]');
    expect(back.attributes('href')).toBe('/contacts');
    expect(back.text()).toBe(es.contacts.back);
    wrapper.unmount();
  });

  it('says the contact could not be found, and asks for no history', async () => {
    contactOutcome = [() => Promise.reject(problem('CONTACT_NOT_FOUND'))];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.errors.CONTACT_NOT_FOUND);
    expect(listCalls()).toEqual([]);
    wrapper.unmount();
  });

  it('keeps the contact on screen when the history cannot be read, says why, and asks again on retry', async () => {
    listOutcome = [() => Promise.reject(problem('RATE_LIMITED', 429)), () => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Jane Customer');
    expect(wrapper.text()).toContain(es.errors.RATE_LIMITED);
    await wrapper.findAll('button').find((b) => b.text() === es.common.retry)!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Asunto UNO-1');
    wrapper.unmount();
  });

  // The page is reused from one contact to the next: nothing of the first may stay on screen under the second's address.
  it('shows nothing of the previous contact while the next one loads', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    let release: (value: unknown) => void = () => undefined;
    contactOutcome = [() => new Promise((resolve) => (release = resolve))];
    route.params.contactId = OTHER;
    await flushPromises();
    expect(wrapper.text()).not.toContain('Jane Customer');
    expect(wrapper.text()).not.toContain('Asunto UNO-1');
    release({ id: OTHER, displayName: 'Ana Otra', companyId: null, companyName: null });
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Ana Otra');
    expect(listCalls().at(-1)?.query).toMatchObject({ contactId: OTHER });
    wrapper.unmount();
  });

  it('asks nothing for an agent with no role in any product, and says the screen needs one', async () => {
    agent.value = { platformAdmin: true, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    expect(calls).toEqual([]);
    expect(wrapper.text()).toContain(es.config.forbiddenMember.title);
    wrapper.unmount();
  });

  it('shows the tickets in the table of the inbox, without the client (the page is about them), each with its product', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    const table = wrapper.get('.inbox table');
    expect(table.attributes('aria-label')).toBe(es.contacts.history.title);
    expect(table.find('[data-part="contact"]').exists()).toBe(false);
    expect(table.findAll('thead th').map((th) => th.text())).not.toContain(es.inbox.table.client);
    expect(table.get('[data-part="product"]').text()).toBe('Producto Uno');
    expect(table.get('.row__seal [data-part="status"]').text()).toBe('Nuevo');
    expect(wrapper.find('[role="tablist"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens a ticket in the inbox with the other tickets of the contact beside it', async () => {
    listOutcome = [() => ({ items: [item('tk1', 'UNO-1')], nextCursor: null })];
    const wrapper = mountPage({ withQuery: true });
    await flushPromises();
    expect(wrapper.get('tbody a').attributes('href')).toBe(`/inbox/tk1?customer=${CONTACT}`);
    wrapper.unmount();
  });
});

// ADR-0140 §1, S8: «Seguir» in the header of the page, for an agent with a role in a product.
describe('the follow button of the page of a contact', () => {
  it('offers «Seguir» in the header of the page, as its action', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="follow-button"]').text()).toBe('Seguir');
    expect(wrapper.get('[data-part="follow-button"]').classes()).toContain('btn--action');
    wrapper.unmount();
  });

  it('follows the contact and says it in the words of a person, with no Slack box when the organization has no direct messages', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-part="follow-button"]').trigger('click');
    await flushPromises();
    expect(calls.map((call) => call.url)).toContain(`/api/me/subscriptions/contacts/${CONTACT}`);
    expect(wrapper.get('[data-part="follow-button"]').text()).toBe('Dejar de seguir');
    expect(document.body.textContent).toContain('Ahora sigues a Jane Customer');
    expect(document.body.textContent).toContain('Te avisaremos en la campana cuando esta persona abra un ticket.');
    expect(document.body.querySelector('[data-part="follow-slack"]')).toBeNull();
    wrapper.unmount();
  });

  it('shows «Dejar de seguir» and unfollows when the contact is already followed', async () => {
    followed = true;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="follow-button"]').text()).toBe('Dejar de seguir');
    await wrapper.get('[data-part="follow-button"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="follow-button"]').text()).toBe('Seguir');
    wrapper.unmount();
  });

  it('shows no button, and reads no subscription, to an agent with no role in any product', async () => {
    agent.value = { platformAdmin: false, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="follow-button"]').exists()).toBe(false);
    expect(calls.map((call) => call.url)).not.toContain('/api/me/subscriptions');
    wrapper.unmount();
  });
});
