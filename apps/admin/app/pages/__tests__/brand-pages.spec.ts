// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { resolveWidgetAppearance } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Component } from 'vue';
import { ref } from 'vue';
import { i18n } from '../../test-support/setup';
import OrganizationBrandPage from '../platform/brand.vue';
import ProductBrandPage from '../product/brand.vue';

/** The «Marca» pages outside Nuxt (ADR-0163 §4): each reads and saves its own route; the panel they share has its own tests. */
const t = (key: string): string => i18n.global.t(key);
const { colors, radius, logo } = resolveWidgetAppearance({ product: { radius: 4 }, organization: {} });
const VIEW = { options: { radius: 4 }, organization: {}, resolved: { colors, radius, logo }, contrastWarnings: [], productContrastWarnings: [] };

function stub(platformAdmin = true): ReturnType<typeof vi.fn> {
  const api = vi.fn(() => Promise.resolve(VIEW));
  const answered = { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) };
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({ me: answered, products: answered, agent: ref({ platformAdmin, memberships: [] }), organizationPending: ref(false) }),
    useConfigScreen: () => ({ productId: ref('p1'), productName: ref('Billing'), state: ref('ready'), code: ref(undefined), retry: vi.fn() }),
    useAsyncData: (_: unknown, handler: () => Promise<unknown>) => {
      const data = ref<unknown>(null);
      void handler().then((value) => (data.value = value));
      return { data, error: ref(undefined), refresh: vi.fn() };
    },
  });
  return api;
}
const mountPage = async (page: Component): Promise<VueWrapper> => {
  const wrapper = mount(page, { attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } });
  await flushPromises();
  return wrapper;
};
afterEach(() => {
  document.body.innerHTML = '';
});

describe.each([
  ['a product', ProductBrandPage, '/api/products/p1/brand', 'config.brand'],
  ['the organization', OrganizationBrandPage, '/api/installation/brand', 'config.orgBrand'],
])('the «Marca» page of %s', (_, page, route, copy) => {
  it('reads the brand, and saves only what a brand has', async () => {
    const api = stub();
    const wrapper = await mountPage(page);
    expect(wrapper.get('h1').text()).toBe(t(`${copy}.title`));
    expect(wrapper.text()).toContain(t(`${copy}.description`));
    expect(api).toHaveBeenCalledWith(route);
    await wrapper.get('[data-option="radius"] input').setValue('8');
    const save = [...document.querySelectorAll('button')].find((button) => button.textContent?.includes(t('config.widget.save')));
    save?.click();
    await flushPromises();
    expect(api).toHaveBeenCalledWith(route, { method: 'PUT', body: { radius: 8 } });
    wrapper.unmount();
  });
});

it('asks nothing of the API for somebody who does not administer the organization', async () => {
  const api = stub(false);
  const wrapper = await mountPage(OrganizationBrandPage);
  expect(api).not.toHaveBeenCalled();
  expect(wrapper.find('[data-card="colors"]').exists()).toBe(false);
  wrapper.unmount();
});
