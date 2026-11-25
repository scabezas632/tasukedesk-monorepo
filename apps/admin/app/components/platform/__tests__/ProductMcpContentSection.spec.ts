// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import ProductMcpContentSection from '../ProductMcpContentSection.vue';

const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false };
let answer: () => Promise<unknown>;

beforeEach(() => {
  Object.assign(globalThis, {
    useApi: () => vi.fn(() => answer()),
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

const make = () => mount(ProductMcpContentSection, { props: { productId: 'p1', productName: 'iBuilder', clients: null }, attachTo: document.body });

/** ADR-0104 §7, docs/18 note 8: the product's administrator always sees the switches, read-only while the organization does not delegate them. */
describe('the MCP content switches of a product on its configuration', () => {
  it('are shown read-only to a PRODUCT_ADMIN the organization does not delegate them to', async () => {
    answer = () => Promise.resolve({ ...OFF, internalNotes: true, mayConfigure: false });
    const wrapper = make();
    await flushPromises();

    expect(wrapper.find('[data-part="product-mcp-content-read-only"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('are not shown to who may not read them (the API refuses lower roles)', async () => {
    answer = () => Promise.reject(new Error('403'));
    const wrapper = make();
    await flushPromises();

    expect(wrapper.find('[data-part="product-mcp-content"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
