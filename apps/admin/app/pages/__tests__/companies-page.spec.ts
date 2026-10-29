// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import CompaniesPage from '../companies/index.vue';

/** The companies page outside Nuxt: the auto-imported composables are globals the test arranges, so what it asks of the API, and when, can be counted. */
const problem = (code: string) => Object.assign(new Error(code), { statusCode: 500, data: { data: { code } } });
const registry = { items: [{ id: 'c1', name: 'Acme', domains: ['acme.test'] }], nextCursor: null };

type Agent = { platformAdmin: boolean; memberships: unknown[] } | undefined;
let agent: Ref<Agent>;
let me: { status: Ref<string>; error: Ref<unknown>; refresh: ReturnType<typeof vi.fn> };
let productsError: Ref<unknown>;
let registryCalls: number;
let registryOutcome: Array<() => unknown>;
let suggestionCalls: string[];
let writes: Array<[string, string]>;
const suggestions = { items: [{ domain: 'initech.cl', contactCount: 3, dismissed: false }], nextCursor: null };

beforeEach(() => {
  agent = ref<Agent>({ platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }] });
  me = { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) };
  productsError = ref(undefined);
  registryCalls = 0;
  registryOutcome = [];
  suggestionCalls = [];
  writes = [];
  const api = vi.fn((url: string, options?: { method: string }) => {
    if (options !== undefined) {
      writes.push([options.method, url]);
      if (url === '/api/companies') return Promise.resolve({ id: 'c9' });
      return Promise.reject(Object.assign(new Error('taken'), { statusCode: 409, data: { data: { code: 'COMPANY_DOMAIN_TAKEN' } } }));
    }
    if (url.startsWith('/api/company-suggestions')) {
      suggestionCalls.push(url);
      return Promise.resolve(suggestions);
    }
    registryCalls += 1;
    const next = registryOutcome.shift();
    return Promise.resolve().then(() => (next === undefined ? registry : next()));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({ me, agent, products: { error: productsError, status: ref('success'), refresh: vi.fn() } }),
    useDirectory: () => ({ refresh: vi.fn(() => Promise.resolve()) }),
    useConfigSubmit: () => vi.fn(),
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

const mountPage = () => mount(CompaniesPage, { attachTo: document.body });

describe('the companies page', () => {
  it('lists the registry for an agent with a role', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('Acme');
    wrapper.unmount();
  });

  // F81: the screen does not need the list of products, so a failed read of it must not be an error here that no retry can clear.
  it('does not depend on the products of the workspace: a failed read of them does not take the screen down', async () => {
    productsError.value = problem('API_UNREACHABLE');
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('Acme');
    expect(wrapper.text()).not.toContain(es.errors.API_UNREACHABLE);
    wrapper.unmount();
  });

  it('says why the registry could not be read, and reads it again on retry', async () => {
    registryOutcome = [() => Promise.reject(problem('API_UNREACHABLE'))];
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.errors.API_UNREACHABLE);
    expect(wrapper.text()).not.toContain('Acme');
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(me.refresh).toHaveBeenCalledOnce();
    expect(registryCalls).toBe(2);
    expect(wrapper.text()).toContain('Acme');
    wrapper.unmount();
  });

  // F82: the registry is not asked of the API for who may not read it, and the words say who may.
  it('asks nothing of the API for an agent with no role anywhere, and says a role in a product is what is needed', async () => {
    agent.value = { platformAdmin: false, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    expect(registryCalls).toBe(0);
    expect(wrapper.text()).toContain(es.config.forbiddenMember.title);
    expect(wrapper.text()).not.toContain(es.config.forbiddenPlatform.title);
    wrapper.unmount();
  });

  it('takes the registry away when the agent stops being entitled (the role was revoked and the identity is read again)', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('Acme');
    agent.value = { platformAdmin: false, memberships: [] };
    await flushPromises();
    expect(wrapper.text()).not.toContain('Acme');
    expect(wrapper.text()).toContain(es.config.forbiddenMember.title);
    wrapper.unmount();
  });

  it('reads the registry once the agent turns out to be entitled', async () => {
    agent.value = undefined;
    me.status.value = 'pending';
    const wrapper = mountPage();
    await flushPromises();
    expect(registryCalls).toBe(0);
    agent.value = { platformAdmin: true, memberships: [] };
    me.status.value = 'success';
    await flushPromises();
    expect(registryCalls).toBe(1);
    expect(wrapper.text()).toContain('Acme');
    wrapper.unmount();
  });

  // ADR-0092 §3: only the administrator of the organization, who keeps the registry, sees the suggestions; a PRODUCT_ADMIN reads the registry and does not.
  it('shows the suggestions of companies to the administrator of the organization', async () => {
    agent.value = { platformAdmin: true, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    expect(suggestionCalls).toEqual(['/api/company-suggestions?limit=50']);
    expect(wrapper.get('[data-part="company-suggestions"]').text()).toContain('3 contactos de initech.cl sin empresa');
    wrapper.unmount();
  });

  it.each([
    ['an administrator of a product', { platformAdmin: false, memberships: [{ productId: 'p', role: 'PRODUCT_ADMIN' }] }],
    ['an agent of a product', { platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }] }],
  ])('neither shows nor asks for the suggestions for %s', async (_, who) => {
    agent.value = who;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('Acme');
    expect(wrapper.find('[data-part="company-suggestions"]').exists()).toBe(false);
    expect(suggestionCalls).toEqual([]);
    wrapper.unmount();
  });

  it('reads the dismissed suggestions apart when asked', async () => {
    agent.value = { platformAdmin: true, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-part="company-suggestions"]').findAll('[role="tab"]')[1]!.trigger('click');
    await flushPromises();
    expect(suggestionCalls).toEqual(['/api/company-suggestions?limit=50', '/api/company-suggestions?limit=50&includeDismissed=true']);
    wrapper.unmount();
  });

  // R3-partial-create-*: the company is created and its domain refused; the registry shows it at once, and closing the dialog does not lose it.
  it('shows a company created from a suggestion whose domain was refused, and opening the suggestion again only adds the domain to it', async () => {
    agent.value = { platformAdmin: true, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    const panel = () => wrapper.get('[data-part="company-suggestions"]');
    const dialog = () => panel().findAll('dialog').find((d) => d.text().includes(es.config.companies.createTitle))!;
    await panel().get('[data-part="create-from-suggestion"]').trigger('click');
    await dialog().get('form').trigger('submit');
    await flushPromises();
    expect(writes).toEqual([['POST', '/api/companies'], ['POST', '/api/companies/c9/domains']]);
    expect(registryCalls).toBe(2);
    await dialog().get('[data-part="cancel"]').trigger('click');
    await panel().get('[data-part="create-from-suggestion"]').trigger('click');
    expect(dialog().get('[data-part="suggested-name"] input').attributes('disabled')).toBeDefined();
    await dialog().get('form').trigger('submit');
    await flushPromises();
    expect(writes.slice(2)).toEqual([['POST', '/api/companies/c9/domains']]);
    wrapper.unmount();
  });
});
