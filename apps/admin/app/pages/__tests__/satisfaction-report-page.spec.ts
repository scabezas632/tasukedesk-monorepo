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
const REASON = '00000000-0000-7000-8000-0000000000d1';
const SETTINGS = { reportMinimumRole: 'AGENT', lowRatingReasons: [{ id: REASON, text: 'Lento', archived: true }] };
const SETTINGS_URL = `/api/products/${PRODUCT}/satisfaction-survey`;
const BREAKDOWN_PATH = `/api/products/${PRODUCT}/satisfaction-survey/metrics/breakdown`;
const INTERNAL_PATH = `/api/products/${PRODUCT}/internal-request-metrics`;
const INTERNAL = { from: '', to: '', ticketCount: 1, waitingSeconds: 3600, byProduct: [{ productId: '00000000-0000-7000-8000-0000000000b9', name: 'TI', ticketCount: 1, waitingSeconds: 3600 }] };
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-00000000ad02';
const DIRECTORY = { defaultNewStatusId: '', statuses: [], topics: [], teams: [{ id: TEAM, name: 'Mesa de ayuda' }], agents: [{ id: ADA, displayName: 'Ada', active: true }], companies: [] };
const breakdownOf = (url: string) => {
  const dimension = new URL(url, 'http://panel').searchParams.get('dimension');
  const key = dimension === 'assignee' ? ADA : TEAM;
  const group = { sentCount: 1, respondedCount: 1, positiveCount: 1, csatPercent: 100, responseRatePercent: 100 };
  return { from: '', to: '', dimension, groups: [{ key, ...group }, { key: null, ...group, respondedCount: 0, positiveCount: 0, csatPercent: null, responseRatePercent: 0 }] };
};
const ALIASES_URL = `/api/products/${PRODUCT}/aliases`;
const ALIASES = { items: [{ id: '00000000-0000-7000-8000-0000000000f1', label: 'Algo no funciona', groupId: '00000000-0000-7000-8000-0000000000e1', groupName: 'Portal', available: true }] };
const answer = (url: string): unknown => (url === ALIASES_URL ? ALIASES : url === SETTINGS_URL ? SETTINGS : url.startsWith(BREAKDOWN_PATH) ? breakdownOf(url) : url.startsWith(INTERNAL_PATH) ? INTERNAL : METRICS);
let api: Mock<(url: string) => Promise<unknown>>;
let role: 'PRODUCT_ADMIN' | 'SUPERVISOR' | 'AGENT' | 'NONE';
let screenOptions: unknown;
const workspaceAgent = ref<unknown>();
const signedInAs = (current: typeof role) => ({ kind: 'AGENT', memberships: current === 'NONE' ? [] : [{ productId: PRODUCT, role: current }] });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 28, 15, 30));
  role = 'PRODUCT_ADMIN';
  workspaceAgent.value = undefined;
  api = vi.fn((url: string) => Promise.resolve<unknown>(answer(url)));
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({ agent: workspaceAgent }),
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

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const page = () => {
  workspaceAgent.value = signedInAs(role);
  return mount(SatisfactionReportPage, { attachTo: document.body, global: { stubs: { NuxtLink } } });
};
const urls = (): string[] => api.mock.calls.map(([url]) => url).filter((url) => url !== SETTINGS_URL && url !== ALIASES_URL && !url.startsWith(BREAKDOWN_PATH) && !url.startsWith(INTERNAL_PATH));
const internalUrls = (): string[] => api.mock.calls.map(([url]) => url).filter((url) => url.startsWith(INTERNAL_PATH));
const breakdownUrls = (): string[] => api.mock.calls.map(([url]) => url).filter((url) => url.startsWith(BREAKDOWN_PATH));
/** The next read of the report (only it: not the settings, nor the aliases of the filters) answers `first`. */
const metricsOnce = (first: () => Promise<unknown>) => {
  const fallback = api.getMockImplementation();
  let used = false;
  api.mockImplementation((url: string) => {
    if (used || url === SETTINGS_URL || url === ALIASES_URL || url.startsWith(BREAKDOWN_PATH) || url.startsWith(INTERNAL_PATH)) return fallback === undefined ? Promise.resolve(answer(url)) : fallback(url);
    used = true;
    return first();
  });
};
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

  it('says on the end date that the period is too long when the API refuses more than 366 days, instead of a generic error', async () => {
    const tooLong = { code: 'VALIDATION_FAILED', errors: [{ pointer: '#/to', detail: 'validation.period_too_long', code: 'custom' }] };
    api.mockImplementation((url: string) => (url === SETTINGS_URL ? Promise.resolve(SETTINGS) : Promise.reject(Object.assign(new Error('422'), { data: { data: tooLong } }))));
    const wrapper = page();
    await flushPromises();
    await wrapper.get('[data-part="csat-report-start"] input').setValue('2025-01-01');
    await flushPromises();
    expect(wrapper.get('[data-part="csat-report-end"] [data-part="error"]').text()).toBe(es.config.satisfactionReport.range.tooLong);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain(es.errors.VALIDATION_FAILED);
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(false);
    expect(breakdownUrls()).toEqual([]);

    api.mockImplementation((url: string) => Promise.resolve(answer(url)));
    await wrapper.get('[data-part="csat-report-start"] input').setValue('2026-10-01');
    await flushPromises();
    expect(wrapper.find('[data-part="csat-report-end"] [data-part="error"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('keeps the generic error for another refusal of the period', async () => {
    const malformed = { code: 'VALIDATION_FAILED', errors: [{ pointer: '#/to', detail: 'Invalid ISO datetime', code: 'invalid_format' }] };
    api.mockImplementation((url: string) => (url === SETTINGS_URL ? Promise.resolve(SETTINGS) : Promise.reject(Object.assign(new Error('422'), { data: { data: malformed } }))));
    const wrapper = page();
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="csat-report-end"] [data-part="error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the error of a failed read with a retry that reads the period again', async () => {
    api.mockImplementation((url: string) => (url === SETTINGS_URL ? Promise.resolve(SETTINGS) : Promise.reject(Object.assign(new Error('boom'), { data: { code: 'INTERNAL' } }))));
    const wrapper = page();
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(false);
    api.mockImplementation((url: string) => Promise.resolve(answer(url)));
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(urls()).toHaveLength(2);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('hides the figures of the previous period while the new one is read', async () => {
    const wrapper = page();
    await flushPromises();
    let resolve: (value: unknown) => void = () => undefined;
    metricsOnce(() => new Promise((done) => (resolve = done)));
    await wrapper.get('[data-part="csat-report-start"] input').setValue('2026-10-01');
    await flushPromises();
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(false);
    expect(wrapper.find('[role="status"]').exists()).toBe(true);
    resolve(METRICS);
    await flushPromises();
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('is a screen for every member of the product: the API decides who reaches the minimum role (ADR-0089 §3)', async () => {
    role = 'AGENT';
    const wrapper = page();
    await flushPromises();
    expect(screenOptions).toEqual({ entitled: 'member' });
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says the product keeps the report for other roles when the API refuses the agent, with no retry', async () => {
    role = 'AGENT';
    api.mockImplementation((url: string) =>
      url === SETTINGS_URL ? Promise.resolve(SETTINGS) : Promise.reject(Object.assign(new Error('forbidden'), { data: { data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } } })),
    );
    const wrapper = page();
    await flushPromises();
    expect(wrapper.text()).toContain(es.config.satisfactionReport.forbidden.title);
    expect(wrapper.text()).not.toContain(es.config.satisfactionReport.notMember.title);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="csat-report-start"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('links an empty report to the survey settings for the administrator only', async () => {
    api.mockImplementation((url: string) =>
      Promise.resolve(url === SETTINGS_URL ? SETTINGS : { ...METRICS, sentCount: 0, respondedCount: 0, responseRatePercent: null, csatPercent: null, positiveCount: 0, ratingDistribution: [] }),
    );
    const admin = page();
    await flushPromises();
    expect(admin.find('[data-part="csat-report-settings"]').exists()).toBe(true);
    admin.unmount();
    role = 'AGENT';
    const member = page();
    await flushPromises();
    expect(member.find('[data-part="csat-report-empty"]').exists()).toBe(true);
    expect(member.find('[data-part="csat-report-settings"]').exists()).toBe(false);
    member.unmount();
  });

  it('reads nothing for an agent without a role in the product, and says the report needs a role in it, not a higher one', async () => {
    role = 'NONE';
    const wrapper = page();
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="csat-report-start"]').exists()).toBe(false);
    expect(wrapper.text()).toContain(es.config.satisfactionReport.notMember.title);
    expect(wrapper.text()).not.toContain(es.config.satisfactionReport.forbidden.title);
    wrapper.unmount();
  });

  it('names the reasons of the report from the current survey settings, marking the archived ones (ADR-0089 §2)', async () => {
    api.mockImplementation((url: string) => Promise.resolve(url === SETTINGS_URL ? SETTINGS : { ...METRICS, lowRatingReasons: [{ reasonId: REASON, count: 1 }] }));
    const wrapper = page();
    await flushPromises();
    expect(api).toHaveBeenCalledWith(SETTINGS_URL);
    expect(wrapper.get('[data-part="csat-report-reason-name"]').text()).toContain('Lento');
    expect(wrapper.get('[data-part="csat-report-reason-name"]').text()).toContain(es.config.satisfactionReport.reasons.archived);
    wrapper.unmount();
  });

  // ADR-0116 §15: the report and its breakdown keep only the tickets of a group or of an alias; the internal requests stay as they are.
  it('filters the report and its breakdown by the group and the alias chosen, and not the internal requests', async () => {
    const wrapper = page();
    await flushPromises();
    const [alias] = ALIASES.items;
    await wrapper.get('#csat-report-filter-group').setValue(alias?.groupId);
    await flushPromises();
    await wrapper.get('#csat-report-filter-alias').setValue(alias?.id);
    await flushPromises();
    const base = query(new Date(2026, 8, 29), new Date(2026, 9, 29));
    expect(urls().at(-1)).toBe(`/api/products/${PRODUCT}/satisfaction-survey/metrics${base}&groupId=${alias?.groupId}&aliasId=${alias?.id}`);
    expect(breakdownUrls().at(-1)).toBe(`${BREAKDOWN_PATH}${base}&dimension=ownerTeam&groupId=${alias?.groupId}&aliasId=${alias?.id}`);
    expect(internalUrls().every((url) => !url.includes('groupId') && !url.includes('aliasId'))).toBe(true);
    wrapper.unmount();
  });

  it('breaks the report down by team by default, under the report, naming each group from the directory', async () => {
    const wrapper = page();
    await flushPromises();
    expect(breakdownUrls()).toEqual([`${BREAKDOWN_PATH}${query(new Date(2026, 8, 29), new Date(2026, 9, 29))}&dimension=ownerTeam`]);
    expect(wrapper.findAll('[data-part="csat-report-breakdown-name"]').map((cell) => cell.text())).toEqual(['Mesa de ayuda', es.config.satisfactionReport.breakdown.absent.ownerTeam]);
    expect(wrapper.findAll('[data-part="csat-report-breakdown-row"]')[1]?.text()).toContain(es.config.satisfactionReport.noData);
    wrapper.unmount();
  });

  it('offers the breakdown by agent to a supervisor and reads it when chosen, with the unassigned surveys on their own', async () => {
    role = 'SUPERVISOR';
    const wrapper = page();
    await flushPromises();
    const select = wrapper.get('[data-part="csat-report-breakdown-dimension"] select');
    expect(select.findAll('option').map((option) => option.attributes('value'))).toEqual(['ownerTeam', 'assignee', 'topic', 'channel']);
    await select.setValue('assignee');
    await flushPromises();
    expect(breakdownUrls().at(-1)).toContain('dimension=assignee');
    expect(wrapper.findAll('[data-part="csat-report-breakdown-name"]').map((cell) => cell.text())).toEqual(['Ada', es.config.satisfactionReport.breakdown.absent.assignee]);
    wrapper.unmount();
  });

  it('shows the team again in the selector when a supervisor who chose the agents loses the role', async () => {
    role = 'SUPERVISOR';
    const wrapper = page();
    await flushPromises();
    await wrapper.get('[data-part="csat-report-breakdown-dimension"] select').setValue('assignee');
    await flushPromises();
    workspaceAgent.value = signedInAs('AGENT');
    await flushPromises();
    const select = wrapper.get('[data-part="csat-report-breakdown-dimension"] select');
    expect((select.element as HTMLSelectElement).value).toBe('ownerTeam');
    expect(breakdownUrls().at(-1)).toContain('dimension=ownerTeam');
    wrapper.unmount();
  });

  it('never offers the breakdown by agent to an agent, even when the report is open to agents', async () => {
    role = 'AGENT';
    const wrapper = page();
    await flushPromises();
    const options = wrapper.get('[data-part="csat-report-breakdown-dimension"] select').findAll('option').map((option) => option.attributes('value'));
    expect(options).toEqual(['ownerTeam', 'topic', 'channel']);
    expect(breakdownUrls().every((url) => !url.includes('dimension=assignee'))).toBe(true);
    wrapper.unmount();
  });

  it('shows no breakdown for a period where nothing was sent', async () => {
    api.mockImplementation((url: string) =>
      Promise.resolve(url === SETTINGS_URL ? SETTINGS : url.startsWith(BREAKDOWN_PATH) ? breakdownOf(url) : { ...METRICS, sentCount: 0, respondedCount: 0, responseRatePercent: null, csatPercent: null, positiveCount: 0, ratingDistribution: [] }),
    );
    const wrapper = page();
    await flushPromises();
    expect(wrapper.find('[data-part="csat-report-breakdown"]').exists()).toBe(false);
    expect(breakdownUrls()).toEqual([]);
    wrapper.unmount();
  });

  it('reads no breakdown while the report failed, and reads it once a retry shows the report', async () => {
    api.mockImplementation((url: string) => (url === SETTINGS_URL ? Promise.resolve(SETTINGS) : Promise.reject(Object.assign(new Error('boom'), { data: { code: 'INTERNAL' } }))));
    const wrapper = page();
    await flushPromises();
    expect(breakdownUrls()).toEqual([]);
    api.mockImplementation((url: string) => Promise.resolve(answer(url)));
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(breakdownUrls()).toHaveLength(1);
    expect(wrapper.findAll('[data-part="csat-report-breakdown-row"]')).toHaveLength(2);
    wrapper.unmount();
  });

  it('shows the error of a failed read of the breakdown inside it, with a retry, and keeps the report', async () => {
    api.mockImplementation((url: string) => (url.startsWith(BREAKDOWN_PATH) ? Promise.reject(Object.assign(new Error('boom'), { data: { code: 'INTERNAL' } })) : Promise.resolve(answer(url))));
    const wrapper = page();
    await flushPromises();
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="csat-report-breakdown"] [role="alert"]').exists()).toBe(true);
    api.mockImplementation((url: string) => Promise.resolve(answer(url)));
    await wrapper.get('[data-part="csat-report-breakdown"] [role="alert"] button').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-part="csat-report-breakdown-row"]')).toHaveLength(2);
    wrapper.unmount();
  });

  it('shows the error of a failed read of the reasons, with a retry that reads them again', async () => {
    api.mockImplementation((url: string) => (url === SETTINGS_URL ? Promise.reject(Object.assign(new Error('boom'), { data: { code: 'INTERNAL' } })) : Promise.resolve(METRICS)));
    const wrapper = page();
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(false);
    api.mockImplementation((url: string) => Promise.resolve(answer(url)));
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="csat-report-csat"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('shows, under the report, the tickets that waited on other products in the same period (ADR-0110 §6)', async () => {
    const wrapper = page();
    await flushPromises();
    const [metricsUrl] = urls();
    expect(internalUrls()).toEqual([`${INTERNAL_PATH}${metricsUrl?.slice(metricsUrl.indexOf('?'))}`]);
    expect(wrapper.get('[data-part="internal-request-metrics"]').text()).toContain(es.config.internalRequestMetrics.title);
    expect(wrapper.get('[data-part="internal-request-metrics-row"]').text()).toContain('TI');
  });

  it('reads no internal request metrics while the report is refused, and shows their failure with a retry', async () => {
    metricsOnce(() => Promise.reject(Object.assign(new Error('refused'), { data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } })));
    page();
    await flushPromises();
    expect(internalUrls()).toEqual([]);

    api.mockImplementation((url: string) => (url.startsWith(INTERNAL_PATH) ? Promise.reject(new Error('down')) : Promise.resolve(answer(url))));
    const failing = page();
    await flushPromises();
    expect(failing.find('[data-part="internal-request-metrics-error"]').exists()).toBe(true);
    api.mockImplementation((url: string) => Promise.resolve(answer(url)));
    await failing.get('[data-part="internal-request-metrics-error"] button').trigger('click');
    await flushPromises();
    expect(failing.find('[data-part="internal-request-metrics"]').exists()).toBe(true);
  });
});
