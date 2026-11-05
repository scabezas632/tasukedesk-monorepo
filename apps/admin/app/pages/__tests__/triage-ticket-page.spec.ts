// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import TriageTicketPage from '../triage/[id].vue';

/** A ticket of the triage queue outside Nuxt: the auto-imported composables are globals the test arranges, so a refusal of the BFF can be arranged too. */
const refusal = Object.assign(new Error('TICKET_NOT_IN_TRIAGE'), { statusCode: 409, data: { data: { code: 'TICKET_NOT_IN_TRIAGE' } } });
const view = { id: 'tk1', number: 'TRI-1', version: 3 };

beforeEach(() => {
  const api = vi.fn((url: string, options?: { method?: string }) => {
    if (options?.method === 'POST') return Promise.reject(refusal);
    return Promise.resolve(url.endsWith('/products') ? { items: [] } : view);
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useRoute: () => ({ params: { id: 'tk1' } }),
    useTriageSummary: () => ({ refresh: vi.fn(() => Promise.resolve()) }),
    navigateTo: vi.fn(),
    useAsyncData: (_key: string, handler: () => Promise<unknown>) => {
      const data = ref<unknown>();
      const error = ref<unknown>();
      const refresh = async (): Promise<void> => {
        data.value = await handler();
      };
      void refresh();
      return { data, error, refresh };
    },
  });
});

const Panel = { name: 'TriageTicketPanel', emits: ['classify', 'discard'], template: '<div data-part="panel" />' };

describe('a refused action on a ticket of the triage queue', () => {
  it('says why in an error notice that interrupts, and stays on screen', async () => {
    const wrapper = mount(TriageTicketPage, { global: { stubs: { NuxtLink: { template: '<a><slot /></a>' }, TriageTicketPanel: Panel } } });
    await flushPromises();
    expect(wrapper.find('[data-part="failure"]').exists()).toBe(false);

    (wrapper.getComponent(Panel).vm as unknown as { $emit: (event: 'classify', productId: string) => void }).$emit('classify', 'p1');
    await flushPromises();

    const failure = wrapper.get('[data-part="failure"]');
    expect(failure.classes()).toContain('notice--error');
    expect(failure.attributes('role')).toBe('alert');
    expect(failure.text()).toBe(es.errors.TICKET_NOT_IN_TRIAGE);
    wrapper.unmount();
  });
});
