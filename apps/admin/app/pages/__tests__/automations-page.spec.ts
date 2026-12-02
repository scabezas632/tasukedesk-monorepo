// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import { EMPTY_DIRECTORY } from '../../utils/directory';
import AutomationsPanel from '../../components/config/AutomationsPanel.vue';
import AutomationsPage from '../product/automations.vue';

const PRODUCT = 'p1';
const RULE = {
  id: 'r1',
  productId: PRODUCT,
  name: 'Urgentes',
  enabled: true,
  position: 0,
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }],
  stopProcessing: false,
  version: 1,
  createdAt: '2026-10-24T12:00:00.000Z',
  updatedAt: '2026-10-24T12:00:00.000Z',
};

let api: ReturnType<typeof vi.fn>;
/** Replaces the answer to the list read when set (a read held open by the test). */
let listAnswer: (() => Promise<unknown>) | undefined;
const screenState = ref<'ready' | 'forbidden' | 'loading'>('ready');
const screenProduct = ref<string | undefined>(PRODUCT);

beforeEach(() => {
  screenState.value = 'ready';
  screenProduct.value = PRODUCT;
  listAnswer = undefined;
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (options?.method === 'POST' && url === `/api/products/${PRODUCT}/automation-rules/r1/disable`) return Promise.resolve(undefined);
    if (url === `/api/products/${PRODUCT}/automation-rules`) return listAnswer?.() ?? Promise.resolve({ items: [RULE], version: 1 });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  vi.stubGlobal('useApi', () => api);
  Object.assign(globalThis, {
    useHead: () => undefined,
    useConfigScreen: () => ({
      productId: screenProduct,
      productName: ref('Product A'),
      meId: ref('a1'),
      directory: ref(EMPTY_DIRECTORY),
      state: screenState,
      code: ref(undefined),
      retry: vi.fn(() => Promise.resolve()),
    }),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('the automations of a product (ADR-0085 §10)', () => {
  it('lists the rules and turns one off', async () => {
    const wrapper = mount(AutomationsPage, { attachTo: document.body });
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/automation-rules`);
    expect(wrapper.get('h1').text()).toBe(es.config.automations.title);
    expect(wrapper.findAll('[data-part="automation-rule"]')).toHaveLength(1);
    await wrapper.get('[data-part="automation-disable"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/automation-rules/r1/disable`, { method: 'POST' });
    expect(api.mock.calls.filter(([url]) => (url as string).endsWith('/automation-rules')).length).toBeGreaterThanOrEqual(2);
  });

  it('hands the logged-in agent to the rules, who goes first in their agent choices (ADR-0134 §3)', async () => {
    const wrapper = mount(AutomationsPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.findComponent(AutomationsPanel).props('meId')).toBe('a1');
  });

  it('says the screen belongs to the Tickets section of the rail', async () => {
    const wrapper = mount(AutomationsPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.get('[data-part="context"]').text()).toContain(es.shell.product.sections.tickets);
    expect(wrapper.get('[data-part="context"]').text()).not.toContain(es.shell.product.sections.channels);
  });

  it('reads the rules once the workspace finishes loading after a hard load', async () => {
    screenState.value = 'loading';
    screenProduct.value = undefined;
    const wrapper = mount(AutomationsPage, { attachTo: document.body });
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    screenProduct.value = PRODUCT;
    await flushPromises();
    screenState.value = 'ready';
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/automation-rules`);
    expect(wrapper.findAll('[data-part="automation-rule"]')).toHaveLength(1);
  });

  it('reads nothing for an agent who does not administer the product', async () => {
    screenState.value = 'forbidden';
    const wrapper = mount(AutomationsPage, { attachTo: document.body });
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="automation-rule-list"]').exists()).toBe(false);
  });

  it('keeps the list on screen while it reads it again after a change', async () => {
    const wrapper = mount(AutomationsPage, { attachTo: document.body });
    await flushPromises();
    let release: (value: unknown) => void = () => undefined;
    listAnswer = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    await wrapper.get('[data-part="automation-disable"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="automation-rule-list"]').exists()).toBe(true);
    release({ items: [{ ...RULE, enabled: false }], version: 1 });
    await flushPromises();
    expect(wrapper.findAll('[data-part="automation-rule"]')).toHaveLength(1);
  });
});

