// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import { toasts } from '../../utils/toasts';
import SlaPage from '../product/sla.vue';

/**
 * «Producto › SLA» outside Nuxt (ADR-0058, ADR-0060): three tabs. «General» reads the product's SLA, saves it through the BFF, says it worked and reads it again; «Políticas» and
 * «Empresas» read and change the policies and the policy of each company.
 */
const PRODUCT = 'p1';
const level = (take: number, resolve: number) => ({ takeMinutes: take, resolveMinutes: resolve });
const day = [{ start: '09:00', end: '18:00' }];
const SLA = {
  enabled: true,
  pauseOnHold: false,
  measureFirstResponse: true,
  unmeasuredTakeTeamIds: [],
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
const POLICIES = {
  defaultPolicyId: 'pol-0',
  items: [
    { id: 'pol-0', name: 'Estándar', isDefault: true, customerTargets: SLA.customerTargets, defaultLevelTargets: SLA.defaultLevelTargets, levelTargets: [] },
    { id: 'pol-1', name: 'Premium', isDefault: false, customerTargets: SLA.customerTargets, defaultLevelTargets: SLA.defaultLevelTargets, levelTargets: [] },
  ],
};
const COMPANIES = { items: [{ id: 'c1', name: 'Acme', domains: [] }] };
const ASSIGNMENTS = { items: [{ companyId: 'c1', companyName: 'Acme', policyId: 'pol-1', policyName: 'Premium' }] };

beforeEach(() => {
  failRead = false;
  role = 'PRODUCT_ADMIN';
  refusePut = undefined;
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (options?.method !== undefined) {
      if (url === `/api/products/${PRODUCT}/sla`) return refusePut === undefined ? Promise.resolve(undefined) : Promise.reject(refusePut);
      return Promise.resolve(options.method === 'POST' ? { id: 'pol-9' } : undefined);
    }
    if (url === `/api/products/${PRODUCT}/sla`) return failRead ? Promise.reject(Object.assign(new Error('bad gateway'), { data: { code: 'API_UNREACHABLE' } })) : Promise.resolve(SLA);
    if (url === `/api/products/${PRODUCT}/sla/policies`) return Promise.resolve(POLICIES);
    if (url === '/api/companies') return Promise.resolve(COMPANIES);
    if (url === `/api/products/${PRODUCT}/sla/companies`) return Promise.resolve(ASSIGNMENTS);
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    // The configuration screens are the product administrator's: anyone else gets `forbidden` from the shared composable.
    useConfigScreen: () => ({ productId: ref(PRODUCT), productName: ref('Product A'), directory: ref({ teams: [{ id: 't-tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: [], productId: PRODUCT }] }), state: ref(role === 'PRODUCT_ADMIN' ? 'ready' : 'forbidden'), code: ref(undefined), retry: vi.fn(() => Promise.resolve()) }),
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

const tab = (wrapper: ReturnType<typeof mount>, name: string) => wrapper.findAll('[role="tab"]').find((element) => element.text() === name)!;
const reads = (url: string): number => api.mock.calls.filter(([called, options]) => called === url && (options as { method?: string } | undefined)?.method === undefined).length;

describe('the «SLA» page of a product', () => {
  it('has three tabs, «General» first and selected, each with its panel', async () => {
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.get('[role="tablist"]').attributes('aria-label')).toBe(es.config.sla.tabs.label);
    expect(wrapper.findAll('[role="tab"]').map((element) => element.text())).toEqual([es.config.sla.tabs.general, es.config.sla.tabs.policies, es.config.sla.tabs.companies]);
    expect(tab(wrapper, es.config.sla.tabs.general).attributes('aria-selected')).toBe('true');
    expect(wrapper.get('[role="tabpanel"]').attributes('aria-label')).toBe(es.config.sla.tabs.general);
    expect(wrapper.find('[data-part="sla-form"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('creates a policy from «Políticas», says it worked and reads the policies and the SLA again', async () => {
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    await tab(wrapper, es.config.sla.tabs.policies).trigger('click');
    expect(wrapper.findAll('[data-part="sla-policy"] h3').map((heading) => heading.text())).toEqual(['Estándar', 'Premium']);
    api.mockClear();
    await wrapper.get('[data-part="sla-policy-add"]').trigger('click');
    await wrapper.get('[data-part="sla-policy-name"] input').setValue('Crítica');
    await wrapper.get('[data-part="sla-policy-form"]').trigger('submit');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/sla/policies`, { method: 'POST', body: expect.objectContaining({ name: 'Crítica' }) });
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.config.toast.slaPolicyCreated]);
    expect(reads(`/api/products/${PRODUCT}/sla/policies`)).toBe(1);
    expect(reads(`/api/products/${PRODUCT}/sla`)).toBe(1);
    wrapper.unmount();
  });

  it('reads the registry and the assignments only when «Empresas» opens, and assigns a policy through the BFF', async () => {
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    expect(reads('/api/companies')).toBe(0);
    await tab(wrapper, es.config.sla.tabs.companies).trigger('click');
    await flushPromises();
    expect(reads('/api/companies')).toBe(1);
    expect(reads(`/api/products/${PRODUCT}/sla/companies`)).toBe(1);
    const select = wrapper.get('[data-part="sla-company"] select');
    expect((select.element as HTMLSelectElement).value).toBe('pol-1');
    await select.setValue('');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/sla/companies/c1`, { method: 'PUT', body: { policyId: null } });
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.config.toast.slaPolicyAssigned]);
    expect(reads(`/api/products/${PRODUCT}/sla/companies`)).toBe(2);
    wrapper.unmount();
  });

  it('reads the assignments again after a policy is deleted, since its companies get the default one', async () => {
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    await tab(wrapper, es.config.sla.tabs.companies).trigger('click');
    await flushPromises();
    await tab(wrapper, es.config.sla.tabs.policies).trigger('click');
    await wrapper.get(`[aria-label="${es.config.sla.policies.removeOf.replace('{name}', 'Premium')}"]`).trigger('click');
    wrapper.get('[data-part="sla-policy-delete-dialog"]').element.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/sla/policies/pol-1`, { method: 'DELETE' });
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.config.toast.slaPolicyDeleted]);
    expect(reads(`/api/products/${PRODUCT}/sla/companies`)).toBe(2);
    wrapper.unmount();
  });

  it('shows a member who does not administer the product every tab to read, with nothing to change', async () => {
    role = 'AGENT';
    const wrapper = mount(SlaPage, { attachTo: document.body });
    await flushPromises();
    await tab(wrapper, es.config.sla.tabs.policies).trigger('click');
    expect(wrapper.findAll('[data-part="sla-policy"]')).toHaveLength(2);
    expect(wrapper.find('[role="tabpanel"] button').exists()).toBe(false);
    await tab(wrapper, es.config.sla.tabs.companies).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="sla-company-policy"]').text()).toBe('Premium');
    expect(wrapper.find('[role="tabpanel"] select').exists()).toBe(false);
    wrapper.unmount();
  });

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
