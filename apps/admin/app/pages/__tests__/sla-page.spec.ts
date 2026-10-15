// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import { toasts } from '../../utils/toasts';
import SlaPage from '../product/sla.vue';

/** «Producto › SLA» outside Nuxt (ADR-0058): it reads the product's SLA, saves it through the BFF, says it worked and reads it again. */
const PRODUCT = 'p1';
const level = (take: number, resolve: number) => ({ takeMinutes: take, resolveMinutes: resolve });
const day = [{ start: '09:00', end: '18:00' }];
const SLA = {
  enabled: true,
  pauseOnHold: false,
  calendar: { timeZone: 'UTC', weeklySchedule: { MONDAY: day, TUESDAY: day, WEDNESDAY: day, THURSDAY: day, FRIDAY: day, SATURDAY: [], SUNDAY: [] }, holidays: [] },
  customerTargets: {
    URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
    HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 },
    NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 },
    LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
  },
  defaultLevelTargets: { URGENT: level(30, 240), HIGH: level(120, 540), NORMAL: level(240, 1080), LOW: level(540, 2160) },
  levelTargets: [],
};
let api: ReturnType<typeof vi.fn>;
let failRead: boolean;
let role: 'PRODUCT_ADMIN' | 'AGENT' | 'NONE';
let refusePut: Error | undefined;

beforeEach(() => {
  failRead = false;
  role = 'PRODUCT_ADMIN';
  refusePut = undefined;
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (url !== `/api/products/${PRODUCT}/sla`) return Promise.reject(new Error(`unexpected ${url}`));
    if (options?.method === 'PUT') return refusePut === undefined ? Promise.resolve(undefined) : Promise.reject(refusePut);
    return failRead ? Promise.reject(Object.assign(new Error('bad gateway'), { data: { code: 'API_UNREACHABLE' } })) : Promise.resolve(SLA);
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    // The configuration screens are the product administrator's: anyone else gets `forbidden` from the shared composable.
    useConfigScreen: () => ({ productId: ref(PRODUCT), productName: ref('Product A'), state: ref(role === 'PRODUCT_ADMIN' ? 'ready' : 'forbidden'), code: ref(undefined), retry: vi.fn(() => Promise.resolve()) }),
    useWorkspace: () => ({ agent: ref({ kind: 'AGENT', id: 'a', memberships: role === 'NONE' ? [] : [{ productId: PRODUCT, role }] }), productId: ref(PRODUCT) }),
    useAsyncData: (key: unknown, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      void key;
      const data = ref<unknown>(null);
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

describe('the «SLA» page of a product', () => {
  it('reads the SLA of the product and shows it in the form', async () => {
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/sla`);
    expect((wrapper.get('[data-part="sla-enabled"] input').element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });

  it('saves through the BFF, says it worked and reads the SLA again', async () => {
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    api.mockClear();
    await wrapper.get('[data-part="sla-form"]').trigger('submit');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/sla`, { method: 'PUT', body: SLA });
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/sla`);
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.config.toast.slaConfigured]);
    wrapper.unmount();
  });

  it('keeps the form and says why when the API refuses, with no toast', async () => {
    refusePut = Object.assign(new Error('refused'), { data: { data: { code: 'INVALID_SLA_SETTINGS', detail: 'Invalid SLA settings: calendar (NO_OPENING_HOURS)' } } });
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    await wrapper.get('[data-part="sla-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-part="sla-error"]').text()).toBe(es.errors.INVALID_SLA_SETTINGS);
    expect(wrapper.get('[data-part="sla-schedule"]').text()).toContain(es.config.sla.problem.NO_OPENING_HOURS);
    expect(toasts.value).toEqual([]);
    wrapper.unmount();
  });

  it('shows a member who does not administer the product the SLA to read, with no form', async () => {
    role = 'AGENT';
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('[data-part="sla-summary"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="sla-form"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain(es.config.forbidden.title);
    wrapper.unmount();
  });

  it('tells an agent with no role in the product that the screen is for administrators', async () => {
    role = 'NONE';
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('[data-part="sla-summary"]').exists()).toBe(false);
    expect(wrapper.text()).toContain(es.config.forbidden.title);
    wrapper.unmount();
  });

  it('shows the error of the page, with its code, when the SLA cannot be read', async () => {
    failRead = true;
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('[data-part="sla-form"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('No se pudo contactar');
    wrapper.unmount();
  });
});
