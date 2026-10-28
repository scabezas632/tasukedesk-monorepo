// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import SatisfactionReportPage from '../product/satisfaction-report.vue';

/**
 * «Producto › Informe de satisfacción» outside Nuxt (ADR-0086 §7): the product administrator picks a period of days (the last 30 by default), the page asks the BFF for the metrics of the
 * surveys sent in it, as instants with an exclusive end, and shows them; anyone else gets the refusal of the configuration screens and no read.
 */
const PRODUCT = 'p1';
const METRICS = {
  from: '',
  to: '',
  sentCount: 2,
  respondedCount: 1,
  responseRatePercent: 50,
  csatPercent: 100,
  positiveCount: 1,
  ratingDistribution: [{ scale: 'THUMBS', rating: 1, count: 1 }],
  lowRatingReasons: [],
};
let api: Mock<(url: string) => Promise<unknown>>;
let role: 'PRODUCT_ADMIN' | 'AGENT';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 28, 15, 30));
  role = 'PRODUCT_ADMIN';
  api = vi.fn((url: string) => {
    void url;
    return Promise.resolve<unknown>(METRICS);
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useConfigScreen: () => ({ productId: ref(PRODUCT), productName: ref('Product A'), state: ref(role === 'PRODUCT_ADMIN' ? 'ready' : 'forbidden'), code: ref(undefined), retry: vi.fn(() => Promise.resolve()) }),
    useAsyncData: (key: unknown, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      void key;
      const data = ref<unknown>(null);
      const error = ref<unknown>();
      const status = ref('pending');
      const refresh = async (): Promise<void> => {
        status.value = 'pending';
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
        }
        status.value = 'success';
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, status, refresh };
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const page = () => mount(SatisfactionReportPage, { attachTo: document.body, global: { stubs: { NuxtLink } } });
const urls = (): string[] => api.mock.calls.map(([url]) => url);
const query = (from: Date, to: Date) => `?${new URLSearchParams({ from: from.toISOString(), to: to.toISOString() }).toString()}`;

describe('the «Informe de satisfacción» page of a product', () => {
  it('reads the last 30 days by default, from local midnight to the midnight after today', async () => {
    const wrapper = page();
    await flushPromises();
    expect(urls()).toEqual([`/api/products/${PRODUCT}/satisfaction-survey/metrics${query(new Date(2026, 8, 29), new Date(2026, 9, 29))}`]);
    expect((wrapper.get('[data-part="csat-report-start"] input').element as HTMLInputElement).value).toBe('2026-09-29');
    expect((wrapper.get('[data-part="csat-report-end"] input').element as HTMLInputElement).value).toBe('2026-10-28');
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('reads the period again when a date changes', async () => {
    const wrapper = page();
    await flushPromises();
    await wrapper.get('[data-part="csat-report-start"] input').setValue('2026-10-01');
    await wrapper.get('[data-part="csat-report-end"] input').setValue('2026-10-01');
    await flushPromises();
    expect(urls().at(-1)).toBe(`/api/products/${PRODUCT}/satisfaction-survey/metrics${query(new Date(2026, 9, 1), new Date(2026, 9, 2))}`);
    wrapper.unmount();
  });

  it('says the period is wrong and asks nothing while the end is before the start', async () => {
    const wrapper = page();
    await flushPromises();
    api.mockClear();
    await wrapper.get('[data-part="csat-report-end"] input').setValue('2026-09-01');
    await flushPromises();
    expect(wrapper.text()).toContain(es.config.satisfactionReport.range.invalid);
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the error of a failed read with a retry that reads the period again', async () => {
    api.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('boom'), { data: { code: 'INTERNAL' } })));
    const wrapper = page();
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(false);
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('hides the figures of the previous period while the new one is read', async () => {
    const wrapper = page();
    await flushPromises();
    let resolve: (value: unknown) => void = () => undefined;
    api.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
    await wrapper.get('[data-part="csat-report-start"] input').setValue('2026-10-01');
    await flushPromises();
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(false);
    expect(wrapper.find('[role="status"]').exists()).toBe(true);
    resolve(METRICS);
    await flushPromises();
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('reads nothing for an agent who does not administer the product', async () => {
    role = 'AGENT';
    const wrapper = page();
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="csat-report-start"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
