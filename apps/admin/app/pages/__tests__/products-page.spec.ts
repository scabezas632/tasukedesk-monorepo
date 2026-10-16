// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import { toasts } from '../../utils/toasts';
import ProductsPage from '../platform/products.vue';

/** The products page outside Nuxt: the auto-imported composables are globals the test arranges, so what it asks of the BFF, and where it goes after a creation, can be seen. */
type Agent = { platformAdmin: boolean; memberships: unknown[] } | undefined;
let agent: Ref<Agent>;
let me: { status: Ref<string>; error: Ref<unknown>; refresh: ReturnType<typeof vi.fn> };
let products: { status: Ref<string>; error: Ref<unknown>; refresh: ReturnType<typeof vi.fn> };
let selectProduct: ReturnType<typeof vi.fn>;
let navigateTo: ReturnType<typeof vi.fn>;
let api: ReturnType<typeof vi.fn>;
let catalog: { id: string; name: string; prefix: string; active: boolean }[];

beforeEach(() => {
  agent = ref<Agent>({ platformAdmin: true, memberships: [] });
  me = { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) };
  products = { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) };
  selectProduct = vi.fn();
  navigateTo = vi.fn(() => Promise.resolve());
  catalog = [{ id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true }];
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string; body?: { name: string; prefix: string } }) => {
    if (url === '/api/platform/products') return Promise.resolve({ items: [...catalog] });
    if (url === '/api/products/p1/name' && options?.method === 'PUT') {
      catalog[0]!.name = options.body!.name;
      return Promise.resolve(undefined);
    }
    if (url === '/api/products' && options?.method === 'POST') {
      catalog.push({ id: 'p9', name: options.body!.name, prefix: options.body!.prefix, active: true });
      return Promise.resolve({ id: 'p9' });
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    navigateTo,
    useWorkspace: () => ({ me, agent, products, selectProduct }),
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

const mountPage = () => mount(ProductsPage, { attachTo: document.body, global: { stubs: { NuxtLink: { template: '<a><slot /></a>' } } } });
type W = ReturnType<typeof mountPage>;

async function createThroughTheForm(wrapper: W, options: { owner: boolean }): Promise<void> {
  await wrapper.get('[data-part="new-product"]').trigger('click');
  const dialog = wrapper.get('dialog');
  const inputs = dialog.findAll('input.field__control');
  await inputs[0]!.setValue('Facturación');
  await inputs[1]!.setValue('FAC');
  if (!options.owner) await dialog.get('input[type="checkbox"]').setValue(false);
  await dialog.get('form').trigger('submit');
  await flushPromises();
}

describe('the products page', () => {
  it('is only for the administrator of the organization: anyone else is told so and nothing is asked', async () => {
    agent.value = { platformAdmin: false, memberships: [{ productId: 'p1', role: 'PRODUCT_ADMIN' }] };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.config.forbiddenPlatform.title);
    expect(wrapper.find('[data-part="new-product"]').exists()).toBe(false);
    expect(api).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('lists the products of the organization to its administrator, with the way to create one', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['iBuilder']);
    expect(wrapper.get('[data-part="new-product"]').text()).toBe(es.platform.products.create);
    wrapper.unmount();
  });

  it('takes its new owner to the configuration of the new product, which is now the product in use', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await createThroughTheForm(wrapper, { owner: true });
    expect(api).toHaveBeenCalledWith('/api/products', { method: 'POST', body: { name: 'Facturación', prefix: 'FAC', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ownerMembership: true } });
    // Who the agent is (the new role) and the products they work in are read again before going, so the configuration screen knows the product and the role.
    expect(me.refresh).toHaveBeenCalled();
    expect(products.refresh).toHaveBeenCalled();
    expect(selectProduct).toHaveBeenCalledWith('p9');
    expect(navigateTo).toHaveBeenCalledWith('/product/teams');
    expect(me.refresh.mock.invocationCallOrder[0]!).toBeLessThan(navigateTo.mock.invocationCallOrder[0]!);
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.platform.toast.productCreated]);
    wrapper.unmount();
  });

  it('stays on the list when the creator is not its owner: they could not configure it', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await createThroughTheForm(wrapper, { owner: false });
    expect(api).toHaveBeenCalledWith('/api/products', { method: 'POST', body: { name: 'Facturación', prefix: 'FAC', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ownerMembership: false } });
    expect(navigateTo).not.toHaveBeenCalled();
    expect(selectProduct).not.toHaveBeenCalled();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Facturación', 'iBuilder']);
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.platform.toast.productCreated]);
    wrapper.unmount();
  });

  it('renames a product from the list: the list and the products of the workspace are read again, and a toast says so', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('tbody [data-part="rename"]').trigger('click');
    const dialog = wrapper.findAll('dialog').find((d) => d.text().includes('Renombrar iBuilder'))!;
    await dialog.get('input').setValue('iBuilder Cloud');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/products/p1/name', { method: 'PUT', body: { name: 'iBuilder Cloud' } });
    expect(products.refresh).toHaveBeenCalled();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['iBuilder Cloud']);
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.config.toast.productRenamed]);
    wrapper.unmount();
  });
});
