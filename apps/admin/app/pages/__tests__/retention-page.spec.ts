// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import { toasts } from '../../utils/toasts';
import RetentionPage from '../platform/retention.vue';

/** The «Retención de datos» page outside Nuxt (ADR-0191 §6, ADR-0072 §5, §10): who sees it, what it asks of the BFF and what it says. */
const PERIODS = { ticketMonths: 24, auditMonths: 24, products: [], version: 0, configuredAt: null as string | null, fixed: { discardedTicketDays: 90, contactMonths: 24, deliveredEventDays: 90 } };
const PRODUCTS = [{ id: 'p1', name: 'Nómina' }];
/** Every one of the organization, which its administrator may have no role in. */
const CATALOG = [...PRODUCTS, { id: 'p2', name: 'Finanzas' }];
const DEFAULTS = { days: 90, startsFrom: 'TICKET_RESOLVED', configured: false, configuredAt: null };
const SAVED = { days: 30, startsFrom: 'UPLOADED', configured: true, configuredAt: '2026-10-21T10:00:00.000Z' };
let api: ReturnType<typeof vi.fn>;
let retention: typeof DEFAULTS | typeof SAVED;
let periods: typeof PERIODS;
let saveFails: boolean;
let catalogFails: boolean;
let agent: { platformAdmin: boolean; privacyOfficer?: boolean; memberships: { productId: string; role: string }[] };
let selfHosted: boolean;

const workspace = () => ({
  me: { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) },
  agent: ref(agent),
  selfHosted: ref(selfHosted),
  organizationPending: ref(false),
  productList: ref(PRODUCTS),
});

beforeEach(() => {
  retention = DEFAULTS;
  periods = PERIODS;
  saveFails = false;
  catalogFails = false;
  agent = { platformAdmin: true, memberships: [] };
  selfHosted = true;
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string; query?: Record<string, unknown>; body?: unknown }) => {
    if (url === '/api/privacy/retention' && options?.method === 'PUT') {
      if (saveFails) return Promise.reject(Object.assign(new Error('conflict'), { data: { data: { code: 'DATA_RETENTION_REACH_GREW' } } }));
      periods = { ...PERIODS, ticketMonths: 12, version: 1, configuredAt: '2027-01-02T10:00:00.000Z' };
      return Promise.resolve(periods);
    }
    if (url === '/api/privacy/retention') return Promise.resolve(periods);
    if (url === '/api/platform/products') return catalogFails ? Promise.reject(new Error('down')) : Promise.resolve({ items: CATALOG });
    if (url === '/api/privacy/retention/preview') return Promise.resolve({ tickets: 5, discarded: 1 });
    if (url === '/api/installation/attachment-retention' && options?.method === 'PUT') {
      if (saveFails) return Promise.reject(Object.assign(new Error('forbidden'), { data: { data: { code: 'INSUFFICIENT_ROLE' } } }));
      retention = SAVED;
      return Promise.resolve(SAVED);
    }
    if (url === '/api/installation/attachment-retention') return Promise.resolve(retention);
    if (url === '/api/installation/attachment-retention/preview') return Promise.resolve({ count: 7, bytes: 1024 * 1024 });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: workspace,
    useAsyncData: (_key: string, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>(null);
      const error = ref<unknown>();
      const status = ref('pending');
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
          data.value = null;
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
  document.body.innerHTML = '';
});

const mountPage = () => mount(RetentionPage, { attachTo: document.body, global: { stubs: { NuxtLink: { template: '<a><slot /></a>' } } } });
interface PanelVm {
  readonly $props: { readonly editable: boolean; readonly previewOf: (terms: { days: number; startsFrom: string }) => Promise<unknown> };
  readonly $emit: (event: string, value: unknown) => void;
}
const panel = (wrapper: VueWrapper) => wrapper.findComponent({ name: 'AttachmentRetentionPanel' }).vm as unknown as PanelVm;
const dataPanel = (wrapper: VueWrapper) => wrapper.findComponent({ name: 'DataRetentionPanel' }).vm as unknown as PanelVm & { readonly $props: { readonly files: boolean } };

describe('the «Retención de datos» page', () => {
  it('shows the organization administrator the defaults and what they would expire, editable', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('h1').text()).toBe('Retención de datos');
    expect(api).toHaveBeenCalledWith('/api/installation/attachment-retention/preview', { query: { days: 90, startsFrom: 'TICKET_RESOLVED' } });
    expect(wrapper.text()).toContain('Con los valores por defecto expirarían 7 adjuntos (1 MB).');
    expect(panel(wrapper).$props.editable).toBe(true);
    wrapper.unmount();
  });

  it('does not count the defaults again once the policy is saved', async () => {
    retention = SAVED;
    const wrapper = mountPage();
    await flushPromises();

    expect(api).not.toHaveBeenCalledWith('/api/installation/attachment-retention/preview', expect.anything());
    expect(wrapper.text()).toContain('Conservar los adjuntos 30 días desde la subida del adjunto');
    wrapper.unmount();
  });

  it('shows a product administrator the policy read-only', async () => {
    agent = { platformAdmin: false, memberships: [{ productId: 'p1', role: 'PRODUCT_ADMIN' }] };
    const wrapper = mountPage();
    await flushPromises();

    expect(panel(wrapper).$props.editable).toBe(false);
    expect(wrapper.find('[data-part="retention-read-only"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('asks nothing of the API for an agent who administers nothing', async () => {
    agent = { platformAdmin: false, memberships: [{ productId: 'p1', role: 'SUPERVISOR' }] };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="data-retention"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="attachment-retention"]').exists()).toBe(false);
    expect(api).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('shows the periods of the data on a hosted panel too, and never the one of the files there', async () => {
    selfHosted = false;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="data-retention"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="attachment-retention"]').exists()).toBe(false);
    expect(dataPanel(wrapper).$props).toMatchObject({ files: false, editable: true });
    expect(api.mock.calls.map(([url]) => url as string).sort()).toEqual(['/api/platform/products', '/api/privacy/retention', '/api/privacy/retention/preview']);
    wrapper.unmount();
  });

  it('lets who attends the requests read how long the data is kept, and nothing of the files', async () => {
    agent = { platformAdmin: false, privacyOfficer: true, memberships: [] };
    const wrapper = mountPage();
    await flushPromises();
    expect(dataPanel(wrapper).$props.editable).toBe(false);
    expect(wrapper.find('[data-part="attachment-retention"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers no form while the products could not be read: saving would take away the period of each one', async () => {
    catalogFails = true;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="data-retention"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('counts what the proposed periods reach, saves the confirmed number and shows what is in force', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('se borrarían hoy los datos personales de 5 tickets');

    const value = { ticketMonths: 12, auditMonths: 24, products: [], expectedVersion: 0, confirmedTickets: 5 };
    dataPanel(wrapper).$emit('save', value);
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/privacy/retention', { method: 'PUT', body: value });
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: 'Plazos guardados.' });
    expect(wrapper.get('[data-part="data-period"]').text()).toContain('12 meses');
    wrapper.unmount();
  });

  it('keeps the period of a product that the administrator has no role in, and lets them give one to it', async () => {
    periods = { ...PERIODS, auditMonths: 120, products: [{ productId: 'p2', ticketMonths: 120 }] as never, version: 1, configuredAt: '2027-01-02T10:00:00.000Z' };
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('Finanzas');
    await wrapper.get('[data-part="data-retention-change"]').trigger('click');
    await wrapper.get('[data-part="data-retention-form"]').trigger('submit');
    await flushPromises();
    document.querySelector<HTMLButtonElement>('[data-part="data-retention-confirm-save"]')?.click();
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/privacy/retention', { method: 'PUT', body: { ticketMonths: 24, auditMonths: 120, products: [{ productId: 'p2', ticketMonths: 120 }], expectedVersion: 1, confirmedTickets: 5 } });
    wrapper.unmount();
  });

  it('says that more tickets reached their period meanwhile', async () => {
    saveFails = true;
    const wrapper = mountPage();
    await flushPromises();
    dataPanel(wrapper).$emit('save', {});
    await flushPromises();
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error', message: 'Mientras confirmabas, más tickets cumplieron su plazo. Guarda de nuevo para ver cuántos son.' });
    wrapper.unmount();
  });

  it('counts new values through the BFF, saves the confirmed count and says so', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(await panel(wrapper).$props.previewOf({ days: 30, startsFrom: 'UPLOADED' })).toEqual({ count: 7, bytes: 1024 * 1024 });
    expect(api).toHaveBeenCalledWith('/api/installation/attachment-retention/preview', { query: { days: 30, startsFrom: 'UPLOADED' } });

    panel(wrapper).$emit('save', { days: 30, startsFrom: 'UPLOADED', confirmedCount: 7 });
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/installation/attachment-retention', { method: 'PUT', body: { days: 30, startsFrom: 'UPLOADED', confirmedCount: 7 } });
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: 'Retención de adjuntos guardada.' });
    expect(wrapper.text()).toContain('Conservar los adjuntos 30 días desde la subida del adjunto');
    wrapper.unmount();
  });

  it('says why a save was refused, by the code of the problem', async () => {
    saveFails = true;
    const wrapper = mountPage();
    await flushPromises();

    panel(wrapper).$emit('save', { days: 30, startsFrom: 'UPLOADED', confirmedCount: 7 });
    await flushPromises();

    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error', message: 'No tienes el rol necesario para hacer esto.' });
    wrapper.unmount();
  });
});
