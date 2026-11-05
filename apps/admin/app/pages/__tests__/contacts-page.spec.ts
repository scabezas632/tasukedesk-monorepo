// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import ContactsPage from '../contacts/index.vue';

/**
 * The contacts directory (ADR-0057) outside Nuxt: the auto-imported composables are globals the test arranges, so what the page asks of the BFF, how and when, can be read. The text of a
 * search is personal data: it may only travel in the body of a POST, never in an address or a query.
 */
const P1 = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const P2 = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a02';
const P3 = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const C1 = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const SEARCH = 'jane@acme.test';
const problem = (code: string, statusCode = 500) => Object.assign(new Error(code), { statusCode, data: { data: { code } } });
const jane = { id: 'ct1', displayName: 'Jane Customer', email: 'jane@acme.test', companyId: C1, companyName: 'Acme' };
const tomas = { id: 'ct2', displayName: 'Tomás Pérez', companyId: null, companyName: null };

type Agent = { platformAdmin: boolean; memberships: Array<{ productId: string; role: string }> } | undefined;
type Call = { url: string; options?: { method?: string; query?: Record<string, unknown>; body?: Record<string, unknown> } };
let agent: Ref<Agent>;
let me: { status: Ref<string>; error: Ref<unknown>; refresh: ReturnType<typeof vi.fn> };
let calls: Call[];
let pages: Array<() => unknown>;
let registryOutcome: Array<() => unknown>;

beforeEach(() => {
  agent = ref<Agent>({ platformAdmin: false, memberships: [{ productId: P1, role: 'AGENT' }, { productId: P3, role: 'SUPERVISOR' }] });
  me = { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) };
  calls = [];
  pages = [];
  registryOutcome = [];
  const api = vi.fn((url: string, options?: Call['options']) => {
    calls.push({ url, ...(options === undefined ? {} : { options }) });
    if (url === '/api/companies') {
      const next = registryOutcome.shift();
      return Promise.resolve().then(() => (next === undefined ? { items: [{ id: C1, name: 'Acme', domains: [] }] } : next()));
    }
    const next = pages.shift();
    return Promise.resolve().then(() => (next === undefined ? { items: [jane, tomas], nextCursor: null } : next()));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({
      me,
      agent,
      productList: ref([
        { id: P1, name: 'Producto Uno', prefix: 'UNO', active: true },
        { id: P2, name: 'Producto Dos', prefix: 'DOS', active: true },
        { id: P3, name: 'Producto Tres', prefix: 'TRE', active: true },
      ]),
    }),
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
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const mountPage = () => mount(ContactsPage, { attachTo: document.body, global: { stubs: { NuxtLink } } });
const contactCalls = () => calls.filter((call) => call.url.startsWith('/api/contacts'));
const field = (wrapper: ReturnType<typeof mountPage>, label: string) => wrapper.findAll('label').find((l) => l.text() === label)!;
const control = (wrapper: ReturnType<typeof mountPage>, label: string) => wrapper.get(`#${field(wrapper, label).attributes('for')!}`);

describe('the contacts directory', () => {
  it('lists the first page of contacts with a plain read: only the page size in the query', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(contactCalls()).toEqual([{ url: '/api/contacts', options: { query: { limit: 30 } } }]);
    expect(wrapper.text()).toContain('Jane Customer');
    expect(wrapper.text()).toContain('Tomás Pérez');
    expect(wrapper.get('h1').text()).toBe(es.contacts.title);
    wrapper.unmount();
  });

  // ADR-0057, docs/04: the text of a search goes in the body of a POST; no address, query string or route of the panel ever carries it.
  it('searches once the agent stops typing, sending the text only in the body of a POST', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const wrapper = mountPage();
    await flushPromises();
    const search = control(wrapper, es.contacts.search);
    await search.setValue('jane');
    await search.setValue(SEARCH);
    await flushPromises();
    expect(contactCalls()).toHaveLength(1); // still waiting for the agent to stop typing
    pages = [() => ({ items: [jane], nextCursor: null })];
    vi.advanceTimersByTime(300);
    await flushPromises();
    expect(contactCalls()).toHaveLength(2);
    expect(contactCalls()[1]).toEqual({ url: '/api/contacts/search', options: { method: 'POST', body: { q: SEARCH, limit: 30 } } });
    expect(calls.every((call) => !call.url.includes('jane') && !JSON.stringify(call.options?.query ?? {}).includes('jane'))).toBe(true);
    expect(wrapper.text()).not.toContain('Tomás Pérez');
    wrapper.unmount();
  });

  it('goes back to the plain list when the text is cleared, and does not search again for spaces around the same text', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const wrapper = mountPage();
    await flushPromises();
    const search = control(wrapper, es.contacts.search);
    await search.setValue('jane');
    vi.advanceTimersByTime(300);
    await flushPromises();
    await search.setValue(' jane ');
    vi.advanceTimersByTime(300);
    await flushPromises();
    expect(contactCalls()).toHaveLength(2);
    await search.setValue('');
    vi.advanceTimersByTime(300);
    await flushPromises();
    expect(contactCalls()[2]).toEqual({ url: '/api/contacts', options: { query: { limit: 30 } } });
    wrapper.unmount();
  });

  it('offers the products the agent has a role in and the companies of the registry, and reads again with the one chosen', async () => {
    const wrapper = mountPage();
    await flushPromises();
    const product = control(wrapper, es.contacts.filters.product);
    expect(product.findAll('option').map((o) => o.text())).toEqual([es.contacts.filters.allProducts, 'Producto Uno', 'Producto Tres']);
    await product.setValue(P3);
    await flushPromises();
    expect(contactCalls().at(-1)).toEqual({ url: '/api/contacts', options: { query: { limit: 30, productId: P3 } } });
    const company = control(wrapper, es.contacts.filters.company);
    expect(company.findAll('option').map((o) => o.text())).toEqual([es.contacts.filters.allCompanies, 'Acme']);
    await company.setValue(C1);
    await flushPromises();
    expect(contactCalls().at(-1)).toEqual({ url: '/api/contacts', options: { query: { limit: 30, productId: P3, companyId: C1 } } });
    wrapper.unmount();
  });

  it('pages with the cursor: in the query of a plain read, in the body of a search, and says when there are no more', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    pages = [() => ({ items: [jane], nextCursor: 'c2' }), () => ({ items: [tomas], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === es.contacts.loadMore)!.trigger('click');
    await flushPromises();
    expect(contactCalls()[1]).toEqual({ url: '/api/contacts', options: { query: { limit: 30, cursor: 'c2' } } });
    expect(wrapper.text()).toContain('Tomás Pérez');
    expect(wrapper.text()).toContain(es.contacts.end);

    pages = [() => ({ items: [jane], nextCursor: 'c9' }), () => ({ items: [], nextCursor: null })];
    await control(wrapper, es.contacts.search).setValue('jane');
    vi.advanceTimersByTime(300);
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === es.contacts.loadMore)!.trigger('click');
    await flushPromises();
    expect(contactCalls()[3]).toEqual({ url: '/api/contacts/search', options: { method: 'POST', body: { q: 'jane', limit: 30, cursor: 'c9' } } });
    wrapper.unmount();
  });

  it('says there are no contacts yet when nothing narrows the list, and that none matches when something does', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    pages = [() => ({ items: [], nextCursor: null }), () => ({ items: [], nextCursor: null })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.contacts.empty.title);
    await control(wrapper, es.contacts.search).setValue('zzz');
    vi.advanceTimersByTime(300);
    await flushPromises();
    expect(wrapper.text()).toContain(es.contacts.noMatch.title);
    expect(wrapper.text()).not.toContain(es.contacts.empty.title);
    wrapper.unmount();
  });

  it('says why the list could not be read, keeps the search box, and reads again on retry', async () => {
    pages = [() => Promise.reject(problem('RATE_LIMITED', 429))];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.errors.RATE_LIMITED);
    expect(field(wrapper, es.contacts.search)).toBeDefined();
    await wrapper.findAll('button').find((b) => b.text() === es.common.retry)!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Jane Customer');
    wrapper.unmount();
  });

  // ADR-0057 §2: the platform mark alone shows no contact; the screen says a role in a product is what is needed, and asks nothing.
  it('asks nothing of an agent with no role in any product, the platform admin included, and says the screen needs one', async () => {
    agent.value = { platformAdmin: true, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    expect(calls).toEqual([]);
    expect(wrapper.text()).toContain(es.config.forbiddenMember.title);
    wrapper.unmount();
  });

  it('reads the list once the agent turns out to have a role', async () => {
    agent.value = undefined;
    me.status.value = 'pending';
    const wrapper = mountPage();
    await flushPromises();
    expect(contactCalls()).toEqual([]);
    agent.value = { platformAdmin: false, memberships: [{ productId: P1, role: 'AGENT' }] };
    me.status.value = 'success';
    await flushPromises();
    expect(contactCalls()).toHaveLength(1);
    expect(wrapper.text()).toContain('Jane Customer');
    wrapper.unmount();
  });

  // R3: a registry that could not be read is not an empty one: the company filter says so and offers to read it again, and the list of contacts stays usable.
  it('says the companies could not be read, apart from an empty registry, and reads them again on retry', async () => {
    registryOutcome = [() => Promise.reject(problem('API_UNREACHABLE'))];
    const wrapper = mountPage();
    await flushPromises();
    const failure = wrapper.get('[data-part="companies-failed"]');
    expect(failure.attributes('role')).toBe('alert');
    expect(failure.classes()).toContain('notice--warning');
    expect(failure.get('.notice__actions button').text()).toBe(es.common.retry);
    expect(failure.text()).toContain(es.contacts.filters.companiesFailed);
    expect(wrapper.text()).toContain('Jane Customer');
    await failure.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="companies-failed"]').exists()).toBe(false);
    expect(control(wrapper, es.contacts.filters.company).findAll('option').map((o) => o.text())).toEqual([es.contacts.filters.allCompanies, 'Acme']);
    wrapper.unmount();
  });

  it('says nothing more when the registry is read and has no company', async () => {
    registryOutcome = [() => ({ items: [] })];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="companies-failed"]').exists()).toBe(false);
    expect(control(wrapper, es.contacts.filters.company).findAll('option').map((o) => o.text())).toEqual([es.contacts.filters.allCompanies]);
    wrapper.unmount();
  });
});
