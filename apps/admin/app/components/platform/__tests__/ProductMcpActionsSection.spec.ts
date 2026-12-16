// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import ProductMcpActionsSection from '../ProductMcpActionsSection.vue';
import { toasts } from '../../../utils/toasts';

let api: ReturnType<typeof vi.fn>;
let state: { reply: boolean; mayConfigure: boolean };
let readFails: boolean;
let saveFails: boolean;
let refreshFails: boolean;
let puted: boolean;

beforeEach(() => {
  toasts.value = [];
  state = { reply: false, mayConfigure: true };
  readFails = false;
  saveFails = false;
  refreshFails = false;
  puted = false;
  api = vi.fn((url: string, options?: { method?: string; body?: { reply: boolean } }) => {
    if (url !== '/api/products/p1/mcp-actions') return Promise.reject(new Error(`unexpected ${url}`));
    if (options?.method === 'PUT') {
      if (saveFails) return Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'FORBIDDEN' } } }));
      state = { ...state, reply: options.body?.reply === true };
      puted = true;
      return Promise.resolve(undefined);
    }
    if (refreshFails && puted) return Promise.reject(new Error('503'));
    return readFails ? Promise.reject(new Error('403')) : Promise.resolve(state);
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useAsyncData: (_key: unknown, handler: () => Promise<unknown>) => {
      const data = ref<unknown>(null);
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
        } catch {
          data.value = null;
        }
      };
      void refresh();
      return { data, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const make = () => mount(ProductMcpActionsSection, { props: { productId: 'p1', productName: 'iBuilder' }, attachTo: document.body });
const toggle = (wrapper: ReturnType<typeof make>) => wrapper.get('[data-part="product-mcp-reply"] button[role="switch"]');
const puts = () => api.mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'PUT');

/** ADR-0153 §5 on the pages that host the switches of a product: «Responder desde asistentes de IA», editable only when the API says the caller may. */
describe('the product switch «Responder desde asistentes de IA»', () => {
  it('is editable when the API says the caller may configure it, and saves the whole setting', async () => {
    const wrapper = make();
    await flushPromises();

    expect(wrapper.text()).toContain('Responder desde asistentes de IA');
    expect(wrapper.text()).toContain('Los agentes de este producto pueden responder a los clientes desde los asistentes de IA que tengan permiso.');
    expect(toggle(wrapper).attributes('aria-checked')).toBe('false');
    await toggle(wrapper).trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/products/p1/mcp-actions', { method: 'PUT', body: { reply: true } }]]);
    expect(toggle(wrapper).attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });

  it('shows the saved value, and the success toast, when the change is saved but reading it again fails', async () => {
    refreshFails = true;
    const wrapper = make();
    await flushPromises();
    await toggle(wrapper).trigger('click');
    await flushPromises();

    expect(toggle(wrapper).attributes('aria-checked')).toBe('true');
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['success']);
    expect(wrapper.find('[data-part="product-mcp-actions-error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is shown read-only, and never saves, when the API says the caller may not configure it', async () => {
    state = { reply: true, mayConfigure: false };
    const wrapper = make();
    await flushPromises();

    expect(wrapper.find('[data-part="product-mcp-actions-read-only"]').exists()).toBe(true);
    expect(toggle(wrapper).attributes('aria-checked')).toBe('true');
    await toggle(wrapper).trigger('click');
    expect(puts()).toHaveLength(0);
    wrapper.unmount();
  });

  it('says a refused change under the switch and keeps it as the API has it', async () => {
    saveFails = true;
    const wrapper = make();
    await flushPromises();
    await toggle(wrapper).trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-part="product-mcp-actions-error"]').exists()).toBe(true);
    expect(toggle(wrapper).attributes('aria-checked')).toBe('false');
    wrapper.unmount();
  });

  it('is not shown to who may not read it (the API refuses lower roles)', async () => {
    readFails = true;
    const wrapper = make();
    await flushPromises();
    expect(wrapper.find('[data-part="product-mcp-actions"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
