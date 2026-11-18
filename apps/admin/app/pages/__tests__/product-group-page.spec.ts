// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import { resolveWidgetAppearance } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import GroupPage from '../platform/product-groups/[groupId].vue';

/** One product group's page outside Nuxt (ADR-0116): the auto-imported composables are globals the test arranges, so what the page asks of the BFF can be answered. */
const GROUP = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
const problem = (status: number, code: string): Error => Object.assign(new Error('refused'), { statusCode: status, data: { code } });
const group = {
  id: GROUP,
  name: 'Suite',
  memberIds: ['p1'],
  aliases: [{ id: 'a1', productId: 'p1', topicId: 't1', label: 'Anomalía en el sistema', available: true }],
  customerIdentity: null,
  createdAt: '2026-11-17T10:00:00Z',
  updatedAt: '2026-11-17T10:00:00Z',
};
const appearance = { options: {}, organization: {}, resolved: resolveWidgetAppearance({ product: {}, organization: {} }) };

let answers: Record<string, () => Promise<unknown>>;
let api: ReturnType<typeof vi.fn>;
beforeEach(() => {
  answers = {
    [`/api/product-groups/${GROUP}`]: () => Promise.resolve(group),
    '/api/platform/products': () => Promise.resolve({ items: [{ id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true }] }),
    [`/api/product-groups/${GROUP}/topics`]: () => Promise.resolve({ items: [{ productId: 'p1', topics: [{ id: 't1', name: 'Anomalías', archived: false }] }] }),
    [`/api/product-groups/${GROUP}/widget-appearance`]: () => Promise.resolve(appearance),
  };
  api = vi.fn((url: string) => answers[url]?.() ?? Promise.reject(new Error(`unexpected ${url}`)));
  const agent = ref({ platformAdmin: true, memberships: [] });
  const me = { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) };
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useRoute: () => ({ params: { groupId: GROUP } }),
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({ me, agent }),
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

const mountPage = () => mount(GroupPage, { attachTo: document.body, global: { stubs: { NuxtLink: { template: '<a><slot /></a>' } } } });

describe('the page of a product group', () => {
  it('says the group is not there, instead of a failure to retry, when the API does not find it', async () => {
    answers[`/api/product-groups/${GROUP}`] = () => Promise.reject(problem(404, 'PRODUCT_GROUP_NOT_FOUND'));
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="group-not-found"]').text()).toContain(es.platform.productGroups.notFound.title);
    expect(wrapper.text()).toContain(es.platform.productGroups.notFound.text);
    expect(wrapper.find('[data-part="group-aliases"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the identity, the products and the aliases usable when the appearance cannot be read, saying the failure in its section only', async () => {
    answers[`/api/product-groups/${GROUP}/widget-appearance`] = () => Promise.reject(problem(500, 'UNKNOWN'));
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="group-not-found"]').exists()).toBe(false);
    expect(wrapper.get(`[aria-label="${es.platform.productGroups.identity.title}"]`).text()).toContain(es.platform.productGroups.identity.description);
    expect(wrapper.find('[data-part="add-member"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('iBuilder');
    expect(wrapper.get('[data-part="group-aliases"]').text()).toContain('Anomalía en el sistema');
    const section = wrapper.get('[data-part="group-appearance"]');
    expect(section.get('[role="alert"]').text()).toContain(es.errors.UNKNOWN);
    expect(section.find('[data-part="widget-save"]').exists()).toBe(false);
    expect(wrapper.findAll('[role="alert"]')).toHaveLength(1); // the page itself is not in error
    wrapper.unmount();
  });

  it('removes the group\'s own logo through the DELETE of its BFF route', async () => {
    const own = { options: { logo: { light: 'own' } }, organization: {}, resolved: resolveWidgetAppearance({ product: { logo: { light: 'own' } }, organization: {} }) };
    answers[`/api/product-groups/${GROUP}/widget-appearance`] = () => Promise.resolve(own);
    const wrapper = mountPage();
    await flushPromises();
    answers[`/api/product-groups/${GROUP}/widget-appearance/logos/light`] = () => Promise.resolve(appearance);
    await wrapper.get('[data-logo="light"] [data-part="logo-remove"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/product-groups/${GROUP}/widget-appearance/logos/light`, { method: 'DELETE' });
    expect(wrapper.find('[data-logo="light"] [data-part="logo-remove"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the aliases of the group and its widget appearance, with the save of the appearance inside its own section', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="group-aliases"]').text()).toContain('Anomalía en el sistema');
    const section = wrapper.get('[data-part="group-appearance"]');
    expect(section.find('[data-part="widget-save"]').exists()).toBe(true);
    expect(api).toHaveBeenCalledWith(`/api/product-groups/${GROUP}/widget-appearance`);
    wrapper.unmount();
  });
});
