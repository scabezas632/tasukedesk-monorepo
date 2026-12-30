// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, watch } from 'vue';
import { useProductGroup } from '../../components/platform/product-group-context';
import type { Component, Ref } from 'vue';
import { resolveWidgetAppearance } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import GroupPage from '../platform/product-groups/[groupId].vue';
import AliasesTab from '../platform/product-groups/[groupId]/index.vue';
import IdentityTab from '../platform/product-groups/[groupId]/identity.vue';
import AppearanceTab from '../platform/product-groups/[groupId]/appearance.vue';
import PortalTab from '../platform/product-groups/[groupId]/portal.vue';

/**
 * One product group's page outside Nuxt (ADR-0116): the auto-imported composables are globals the test arranges, so what the page asks of the BFF can be answered. The page is a
 * frame (header and tabs) around its child route, which `NuxtPage` stands for here: the test renders the tab it names inside the frame.
 */
const GROUP = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
const BASE = `/platform/product-groups/${GROUP}`;
const problem = (status: number, code: string): Error => Object.assign(new Error('refused'), { statusCode: status, data: { code } });
const identity = { issuer: 'https://suite.example.com', keySource: 'JWKS' as const, jwksHost: 'suite.example.com', publicKeyIds: [], algorithms: ['RS256'], allowedOrigins: ['https://suite.example.com'] };
const group = {
  id: GROUP,
  name: 'Suite',
  memberIds: ['p1'],
  aliases: [{ id: 'a1', productId: 'p1', topicId: 't1', label: 'Anomalía en el sistema', available: true }],
  customerIdentity: null as typeof identity | null,
  createdAt: '2026-11-17T10:00:00Z',
  updatedAt: '2026-11-17T10:00:00Z',
};
const appearance = { options: {}, organization: {}, resolved: resolveWidgetAppearance({ product: {}, organization: {} }), contrastWarnings: [] };

const PORTAL = `/api/knowledge/product-groups/${GROUP}/portal`;
const text = { es: '', en: '' };
const portal = {
  on: false, name: null, title: 'Suite', domain: null, url: null, accountName: null, signInUrl: null, language: 'es', welcome: { title: text, text }, links: [], headerColor: null, inheritedHeaderColor: '#2494ff', identified: false,
  domains: [{ name: 'academia.example.com', url: 'https://academia.example.com', returnUrl: 'https://academia.example.com/sign-in/return', taken: false }],
};

let leaving: ((to: { path: string }) => unknown) | undefined;
vi.mock('vue-router', () => ({ onBeforeRouteLeave: (guard: typeof leaving) => void (leaving = guard), onBeforeRouteUpdate: () => undefined }));

let answers: Record<string, (options?: { method?: string }) => Promise<unknown>>;
let api: ReturnType<typeof vi.fn>;
let navigateTo: ReturnType<typeof vi.fn>;
let path: string;
beforeEach(() => {
  path = BASE;
  answers = {
    [`/api/product-groups/${GROUP}`]: () => Promise.resolve(group),
    '/api/platform/products': () => Promise.resolve({ items: [{ id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true }] }),
    [`/api/product-groups/${GROUP}/topics`]: () => Promise.resolve({ items: [{ productId: 'p1', topics: [{ id: 't1', name: 'Anomalías', archived: false }] }] }),
    [`/api/product-groups/${GROUP}/widget-appearance`]: () => Promise.resolve(appearance),
    [PORTAL]: () => Promise.resolve(portal),
    [`${PORTAL}/preview`]: () => Promise.resolve('<h1>Suite</h1>'),
  };
  api = vi.fn((url: string, options?: { method?: string }) => answers[url]?.(options) ?? Promise.reject(new Error(`unexpected ${url}`)));
  navigateTo = vi.fn(() => Promise.resolve());
  const agent = ref({ platformAdmin: true, memberships: [] });
  const me = { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) };
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    navigateTo,
    useRoute: () => ({ params: { groupId: GROUP }, path }),
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({ me, agent, selfHosted: ref(true) }),
    useAsyncData: (_key: unknown, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>();
      const error = ref<unknown>();
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          // As Nuxt does: a failed read leaves no data behind.
          data.value = undefined;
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
  group.customerIdentity = null;
});

const NuxtLink = defineComponent({ props: { to: { type: String, required: true } }, setup: (props, { slots }) => () => h('a', { href: props.to }, slots.default?.()) });
const mountPage = (tab?: Component) =>
  mount(GroupPage, { attachTo: document.body, global: { stubs: { NuxtLink, NuxtPage: tab === undefined ? true : defineComponent({ render: () => h(tab) }) } } });
type W = ReturnType<typeof mountPage>;
const tabs = (wrapper: W) => wrapper.findAll('[data-part="group-tabs"] a');
const dialogTitled = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;

describe('the page of a product group', () => {
  it('says the group is not there, instead of a failure to retry, when the API does not find it', async () => {
    answers[`/api/product-groups/${GROUP}`] = () => Promise.reject(problem(404, 'PRODUCT_GROUP_NOT_FOUND'));
    const wrapper = mountPage(AliasesTab);
    await flushPromises();
    expect(wrapper.get('[data-part="group-not-found"]').text()).toContain(es.platform.productGroups.notFound.title);
    expect(wrapper.text()).toContain(es.platform.productGroups.notFound.text);
    expect(wrapper.find('[data-part="group-tabs"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="group-aliases"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('never gives its tab an empty group: not while the group loads, nor after a read of it fails', async () => {
    const seen: unknown[] = [];
    const Probe = defineComponent({
      setup() {
        const { group: current } = useProductGroup();
        watch(current, (value) => void seen.push(value), { flush: 'sync', immediate: true });
        return () => h('p', { 'data-part': 'probe' }, current.value.name);
      },
    });
    answers[`/api/product-groups/${GROUP}/name`] = () => Promise.resolve(undefined);
    const wrapper = mountPage(Probe);
    expect(wrapper.find('[data-part="probe"]').exists()).toBe(false);
    await flushPromises();
    expect(wrapper.get('[data-part="probe"]').text()).toBe('Suite');
    answers[`/api/product-groups/${GROUP}`] = () => Promise.reject(problem(500, 'UNKNOWN'));
    await wrapper.get('[data-part="actions"] [data-part="group-rename"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.renameSubmit);
    await dialog.get('input').setValue('Suite 2');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('[data-part="probe"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="group-tabs"]').exists()).toBe(false);
    expect(wrapper.text()).toContain(es.errors.UNKNOWN);
    expect(seen.every((value) => value !== undefined && value !== null)).toBe(true);
    wrapper.unmount();
  });

  it('links its four tabs, one address each, and marks the one of the address as the current page', async () => {
    path = `${BASE}/identity`;
    const wrapper = mountPage();
    await flushPromises();
    const links = tabs(wrapper);
    expect(links.map((link) => link.attributes('href'))).toEqual([BASE, `${BASE}/identity`, `${BASE}/appearance`, `${BASE}/portal`]);
    expect(links.map((link) => link.text())).toEqual([
      es.platform.productGroups.tabs.aliases,
      expect.stringContaining(es.platform.productGroups.tabs.identity),
      es.platform.productGroups.tabs.appearance,
      es.platform.productGroups.tabs.portal,
    ]);
    expect(links.map((link) => link.attributes('aria-current'))).toEqual([undefined, 'page', undefined, undefined]);
    wrapper.unmount();
  });

  it('marks the identity tab «Sin configurar» while the group does not verify customers, and not once it does', async () => {
    const unconfigured = mountPage();
    await flushPromises();
    expect(tabs(unconfigured)[1]?.get('[data-part="tab-badge"]').text()).toBe(es.platform.productGroups.identityMissing);
    unconfigured.unmount();
    group.customerIdentity = identity;
    const configured = mountPage();
    await flushPromises();
    expect(tabs(configured)[1]?.find('[data-part="tab-badge"]').exists()).toBe(false);
    configured.unmount();
  });

  it('renames the group from its header', async () => {
    answers[`/api/product-groups/${GROUP}/name`] = () => Promise.resolve(undefined);
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-part="actions"] [data-part="group-rename"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.renameSubmit);
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('Suite');
    await dialog.get('input').setValue('Suite 2');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/product-groups/${GROUP}/name`, { method: 'PUT', body: { name: 'Suite 2' } });
    wrapper.unmount();
  });

  it('deletes the group from its header and goes back to the list of groups', async () => {
    answers[`/api/product-groups/${GROUP}`] = (options) => (options?.method === 'DELETE' ? Promise.resolve(undefined) : Promise.resolve(group));
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-part="actions"] [data-part="group-delete"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.deleteSubmit);
    expect(dialog.get('[data-part="delete-aliases"]').text()).toBe('Se borra su alias.');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/product-groups/${GROUP}`, { method: 'DELETE' });
    expect(navigateTo).toHaveBeenCalledWith('/platform/product-groups');
    wrapper.unmount();
  });
});

describe('the «Alias y productos» tab', () => {
  it('shows the products of the group first and then its aliases', async () => {
    const wrapper = mountPage(AliasesTab);
    await flushPromises();
    const members = wrapper.get(`[aria-label="${es.platform.productGroups.members.title}"]`);
    const aliases = wrapper.get('[data-part="group-aliases"]');
    expect(members.text()).toContain('iBuilder');
    expect(aliases.text()).toContain('Anomalía en el sistema');
    expect(members.element.compareDocumentPosition(aliases.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(wrapper.find('[data-part="group-appearance"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="group-key"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the «Identidad de clientes» tab', () => {
  it('shows the customer identity of the group and its group key, with a button that copies it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const wrapper = mountPage(IdentityTab);
    await flushPromises();
    expect(wrapper.text()).toContain(es.platform.productGroups.identity.empty.title);
    const key = wrapper.get('[data-part="group-key"]');
    expect(key.get('input').element.value).toBe(GROUP);
    await key.get('[data-part="copy"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(GROUP);
    expect(wrapper.find('[data-part="group-aliases"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the «Apariencia del widget» tab', () => {
  it('says a failed read of the appearance in its tab only, with the frame of the page still usable', async () => {
    answers[`/api/product-groups/${GROUP}/widget-appearance`] = () => Promise.reject(problem(500, 'UNKNOWN'));
    const wrapper = mountPage(AppearanceTab);
    await flushPromises();
    expect(wrapper.find('[data-part="group-not-found"]').exists()).toBe(false);
    expect(tabs(wrapper)).toHaveLength(4);
    const section = wrapper.get('[data-part="group-appearance"]');
    expect(section.get('[role="alert"]').text()).toContain(es.errors.UNKNOWN);
    expect(section.find('[data-part="widget-save"]').exists()).toBe(false);
    expect(wrapper.findAll('[role="alert"]')).toHaveLength(1); // the page itself is not in error
    wrapper.unmount();
  });

  it('removes the group\'s own logo through the DELETE of its BFF route', async () => {
    const own = { options: { logo: { light: 'own' } }, organization: {}, resolved: resolveWidgetAppearance({ product: { logo: { light: 'own' } }, organization: {} }), contrastWarnings: [] };
    answers[`/api/product-groups/${GROUP}/widget-appearance`] = () => Promise.resolve(own);
    const wrapper = mountPage(AppearanceTab);
    await flushPromises();
    answers[`/api/product-groups/${GROUP}/widget-appearance/logos/light`] = () => Promise.resolve(appearance);
    await wrapper.get('[data-logo="light"] [data-part="logo-remove"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/product-groups/${GROUP}/widget-appearance/logos/light`, { method: 'DELETE' });
    expect(wrapper.find('[data-logo="light"] [data-part="logo-remove"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the widget appearance with its save inside its own section, and reads it only on its tab', async () => {
    const wrapper = mountPage(AppearanceTab);
    await flushPromises();
    const section = wrapper.get('[data-part="group-appearance"]');
    expect(section.find('[data-part="widget-save"]').exists()).toBe(true);
    expect(api).toHaveBeenCalledWith(`/api/product-groups/${GROUP}/widget-appearance`);
    expect(api).not.toHaveBeenCalledWith(`/api/product-groups/${GROUP}/topics`);
    wrapper.unmount();
  });

  // ADR-0176 §1: the portal of the academy of a group, for the administrator of the organization.
  it('sets up the portal of its academy, named here and with the look and the identity of the group', async () => {
    path = `${BASE}/portal`;
    const wrapper = mountPage(PortalTab);
    await flushPromises();
    expect(wrapper.get('[data-part="portal-identity"]').attributes('href')).toBe(`${BASE}/identity`);
    expect(wrapper.get('[data-part="portal-look"]').attributes('href')).toBe(`${BASE}/appearance`);
    expect(wrapper.get('iframe').attributes('srcdoc')).toBe('<h1>Suite</h1>');
    await wrapper.get('[data-part="portal-name"] input').setValue('Academia');
    const asked = leaving?.({ path: BASE }) as Promise<boolean>;
    await flushPromises();
    await wrapper.get('[data-part="keep-editing"]').trigger('click');
    expect(await asked).toBe(false);
    await wrapper.get('[data-part="group-portal"] [data-part="portal-save"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(PORTAL, expect.objectContaining({ method: 'PATCH', body: { name: 'Academia' } }));
    expect(api.mock.calls.filter(([url, options]) => url === PORTAL && options === undefined)).toHaveLength(2);
    wrapper.unmount();
  });

  it('holds nobody for what was saved, when the portal could not be read again after it', async () => {
    const wrapper = mountPage(PortalTab);
    await flushPromises();
    await wrapper.get('[data-part="portal-name"] input').setValue('Academia');
    answers[PORTAL] = (options) => (options?.method === 'PATCH' ? Promise.resolve() : Promise.reject(problem(500, 'UNKNOWN')));
    await wrapper.get('[data-part="group-portal"] [data-part="portal-save"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="portal-retry"]').exists()).toBe(true);
    expect(leaving?.({ path: BASE })).toBe(true);
    wrapper.unmount();
  });

  it('says in its section that the portal could not be read, and reads it again', async () => {
    answers[PORTAL] = () => Promise.reject(problem(500, 'UNKNOWN'));
    const wrapper = mountPage(PortalTab);
    await flushPromises();
    expect(tabs(wrapper)).toHaveLength(4);
    answers[PORTAL] = () => Promise.resolve(portal);
    await wrapper.get('[data-part="portal-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="portal-domain"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
