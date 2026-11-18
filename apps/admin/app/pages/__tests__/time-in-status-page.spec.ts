// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import TimeInStatusPage from '../product/time-in-status.vue';

/**
 * «Producto › Tiempo en estado» outside Nuxt (ADR-0114): a member of the product picks a period of days (the last 30 by default), the page asks the BFF for the time the tickets spent in each
 * status, as instants with an exclusive end, and shows it by category with the statuses named from the catalog. The API decides who reaches the product's minimum role; only the PRODUCT_ADMIN
 * sees, and reads, the setting that chooses it.
 */
const PRODUCT = 'p1';
const ANALYSIS = '00000000-0000-7000-8000-0000000000a1';
const FIGURES = { ticketCount: 2, totalSeconds: 7200, averageSeconds: 3600, totalBusinessSeconds: 3600, averageBusinessSeconds: 1800 };
const METRICS = { from: '', to: '', categories: [{ category: 'OPEN', ...FIGURES, statuses: [{ statusId: ANALYSIS, ...FIGURES }] }] };
const SETTINGS = { minimumRole: 'SUPERVISOR' };
const SETTINGS_URL = `/api/products/${PRODUCT}/time-in-status-report`;
const METRICS_PATH = `/api/products/${PRODUCT}/time-in-status-metrics`;
const DIRECTORY = { defaultNewStatusId: '', statuses: [{ id: ANALYSIS, name: 'En análisis', category: 'OPEN', archived: false }], topics: [], teams: [], agents: [], companies: [] };
const ALIASES_URL = `/api/products/${PRODUCT}/aliases`;
const ALIASES = { items: [{ id: '00000000-0000-7000-8000-0000000000f1', label: 'Algo no funciona', groupId: '00000000-0000-7000-8000-0000000000e1', groupName: 'Portal', available: true }] };
const answer = (url: string): unknown => (url === ALIASES_URL ? ALIASES : url === SETTINGS_URL ? SETTINGS : METRICS);
const problem = (data: unknown) => Object.assign(new Error('refused'), { data: { data } });
let api: Mock<(url: string) => Promise<unknown>>;
let role: 'PRODUCT_ADMIN' | 'SUPERVISOR' | 'AGENT' | 'NONE';
let screenOptions: unknown;
let submit: Mock<(action: unknown) => Promise<unknown>>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 28, 15, 30));
  role = 'PRODUCT_ADMIN';
  submit = vi.fn(() => Promise.resolve({ ok: true }));
  api = vi.fn((url: string) => Promise.resolve<unknown>(answer(url)));
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useConfigScreen: (options: unknown) => {
      screenOptions = options;
      return {
        productId: ref(PRODUCT),
        productName: ref('Product A'),
        administers: ref(role === 'PRODUCT_ADMIN'),
        directory: ref(DIRECTORY),
        state: ref(role === 'NONE' ? 'forbidden' : 'ready'),
        code: ref(undefined),
        retry: vi.fn(() => Promise.resolve()),
        submit,
      };
    },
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

const page = () => mount(TimeInStatusPage, { attachTo: document.body });
const metricsUrls = (): string[] => api.mock.calls.map(([url]) => url).filter((url) => url.startsWith(METRICS_PATH));
const query = (from: Date, to: Date) => `?${new URLSearchParams({ from: from.toISOString(), to: to.toISOString() }).toString()}`;
const reject = (error: Error) => api.mockImplementation((url: string) => (url === SETTINGS_URL ? Promise.resolve(SETTINGS) : Promise.reject(error)));

describe('the «Tiempo en estado» page of a product', () => {
  // ADR-0116 §15: the report keeps only the tickets of a group or of an alias, chosen among the aliases that point at the product.
  it('filters the report by the group and the alias chosen', async () => {
    const wrapper = page();
    await flushPromises();
    const [alias] = ALIASES.items;
    await wrapper.get('#time-in-status-filter-group').setValue(alias?.groupId);
    await flushPromises();
    expect(metricsUrls().at(-1)).toBe(`${METRICS_PATH}${query(new Date(2026, 8, 29), new Date(2026, 9, 29))}&groupId=${alias?.groupId}`);
    await wrapper.get('#time-in-status-filter-alias').setValue(alias?.id);
    await flushPromises();
    expect(metricsUrls().at(-1)).toBe(`${METRICS_PATH}${query(new Date(2026, 8, 29), new Date(2026, 9, 29))}&groupId=${alias?.groupId}&aliasId=${alias?.id}`);
    wrapper.unmount();
  });

  it('reads the last 30 days by default, from local midnight to the midnight after today, and shows the time by category with the names of the catalog', async () => {
    const wrapper = page();
    await flushPromises();
    expect(metricsUrls()).toEqual([`${METRICS_PATH}${query(new Date(2026, 8, 29), new Date(2026, 9, 29))}`]);
    expect((wrapper.get('[data-part="time-in-status-start"] input').element as HTMLInputElement).value).toBe('2026-09-29');
    expect((wrapper.get('[data-part="time-in-status-end"] input').element as HTMLInputElement).value).toBe('2026-10-28');
    expect(wrapper.get('[data-part="time-in-status-category"]').text()).toContain('2h');
    await wrapper.get('[data-part="time-in-status-category-toggle"]').trigger('click');
    expect(wrapper.get('[data-part="time-in-status-status-name"]').text()).toBe('En análisis');
    wrapper.unmount();
  });

  it('is a screen for every member of the product: the API decides who reaches the minimum role', async () => {
    role = 'AGENT';
    const wrapper = page();
    await flushPromises();
    expect(screenOptions).toMatchObject({ entitled: 'member' });
    expect(wrapper.find('[data-part="time-in-status-category"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('reads the period again when a date changes', async () => {
    const wrapper = page();
    await flushPromises();
    await wrapper.get('[data-part="time-in-status-start"] input').setValue('2026-10-01');
    await wrapper.get('[data-part="time-in-status-end"] input').setValue('2026-10-01');
    await flushPromises();
    expect(metricsUrls().at(-1)).toBe(`${METRICS_PATH}${query(new Date(2026, 9, 1), new Date(2026, 9, 2))}`);
    wrapper.unmount();
  });

  it('says the period is wrong and asks nothing while the end is before the start', async () => {
    const wrapper = page();
    await flushPromises();
    api.mockClear();
    await wrapper.get('[data-part="time-in-status-end"] input').setValue('2026-09-01');
    await flushPromises();
    expect(wrapper.text()).toContain(es.analytics.timeInStatus.range.invalid);
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="time-in-status-category"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says on the end date that the period is longer than 366 days, instead of a generic error', async () => {
    reject(problem({ code: 'VALIDATION_FAILED', errors: [{ pointer: '#/to', detail: 'validation.period_too_long', code: 'custom' }] }));
    const wrapper = page();
    await flushPromises();
    expect(wrapper.get('[data-part="time-in-status-end"] [data-part="error"]').text()).toBe(es.analytics.timeInStatus.range.tooLong);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('tells the agent to choose a shorter period when the API says it holds too many tickets, on the start date and with no retry', async () => {
    reject(problem({ code: 'TIME_IN_STATUS_PERIOD_TOO_LARGE', errors: [{ pointer: '#/from' }] }));
    const wrapper = page();
    await flushPromises();
    expect(wrapper.get('[data-part="time-in-status-start"] [data-part="error"]').text()).toBe(es.analytics.timeInStatus.range.tooLarge);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="time-in-status-category"]').exists()).toBe(false);

    api.mockImplementation((url: string) => Promise.resolve(answer(url)));
    await wrapper.get('[data-part="time-in-status-start"] input').setValue('2026-10-20');
    await flushPromises();
    expect(wrapper.find('[data-part="time-in-status-start"] [data-part="error"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="time-in-status-category"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('shows the error of a failed read with a retry that reads the period again', async () => {
    reject(Object.assign(new Error('boom'), { data: { code: 'INTERNAL' } }));
    const wrapper = page();
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    api.mockImplementation((url: string) => Promise.resolve(answer(url)));
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="time-in-status-category"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('hides the figures of the previous period while the new one is read', async () => {
    const wrapper = page();
    await flushPromises();
    let resolve: (value: unknown) => void = () => undefined;
    api.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
    await wrapper.get('[data-part="time-in-status-start"] input').setValue('2026-10-01');
    await flushPromises();
    expect(wrapper.find('[data-part="time-in-status-category"]').exists()).toBe(false);
    expect(wrapper.find('[role="status"]').exists()).toBe(true);
    resolve(METRICS);
    await flushPromises();
    expect(wrapper.find('[data-part="time-in-status-category"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says the product keeps the report for other roles when the API refuses the agent, with no retry', async () => {
    role = 'AGENT';
    reject(problem({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' }));
    const wrapper = page();
    await flushPromises();
    expect(wrapper.text()).toContain(es.analytics.timeInStatus.forbidden.title);
    expect(wrapper.text()).not.toContain(es.analytics.timeInStatus.notMember.title);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="time-in-status-start"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('reads nothing for an agent without a role in the product, and says the report needs a role in it', async () => {
    role = 'NONE';
    const wrapper = page();
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain(es.analytics.timeInStatus.notMember.title);
    expect(wrapper.text()).not.toContain(es.analytics.timeInStatus.forbidden.title);
    wrapper.unmount();
  });

  it('shows the setting that chooses who reads the report to the PRODUCT_ADMIN only, and reads it only for them', async () => {
    const admin = page();
    await flushPromises();
    expect(api).toHaveBeenCalledWith(SETTINGS_URL);
    const select = admin.get('[data-part="time-in-status-minimum-role"] select');
    expect((select.element as HTMLSelectElement).value).toBe('SUPERVISOR');
    await select.setValue('AGENT');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'timeInStatusReport.configure', productId: PRODUCT, minimumRole: 'AGENT' });
    admin.unmount();

    api.mockClear();
    role = 'SUPERVISOR';
    const member = page();
    await flushPromises();
    expect(api).not.toHaveBeenCalledWith(SETTINGS_URL);
    expect(member.find('[data-part="time-in-status-minimum-role"]').exists()).toBe(false);
    expect(member.find('[data-part="time-in-status-category"]').exists()).toBe(true);
    member.unmount();
  });
});
