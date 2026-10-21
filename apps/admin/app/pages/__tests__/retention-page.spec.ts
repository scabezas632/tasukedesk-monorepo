// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import { toasts } from '../../utils/toasts';
import RetentionPage from '../platform/retention.vue';

/** The «Retención de datos» page outside Nuxt (ADR-0072 §5, §10): who sees it, what it asks of the BFF and what it says. */
const DEFAULTS = { days: 90, startsFrom: 'TICKET_RESOLVED', configured: false, configuredAt: null };
const SAVED = { days: 30, startsFrom: 'UPLOADED', configured: true, configuredAt: '2026-10-21T10:00:00.000Z' };
let api: ReturnType<typeof vi.fn>;
let retention: typeof DEFAULTS | typeof SAVED;
let saveFails: boolean;
let agent: { platformAdmin: boolean; memberships: { productId: string; role: string }[] };
let selfHosted: boolean;

beforeEach(() => {
  retention = DEFAULTS;
  saveFails = false;
  agent = { platformAdmin: true, memberships: [] };
  selfHosted = true;
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string; query?: Record<string, unknown> }) => {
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
    useWorkspace: () => ({
      me: { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) },
      agent: ref(agent),
      selfHosted: ref(selfHosted),
      organizationPending: ref(false),
    }),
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

  it('asks nothing of the API for an agent who administers nothing, or on a hosted panel', async () => {
    agent = { platformAdmin: false, memberships: [{ productId: 'p1', role: 'SUPERVISOR' }] };
    const member = mountPage();
    await flushPromises();
    expect(member.find('[data-part="attachment-retention"]').exists()).toBe(false);
    member.unmount();

    agent = { platformAdmin: true, memberships: [] };
    selfHosted = false;
    const hosted = mountPage();
    await flushPromises();
    expect(hosted.find('[data-part="attachment-retention"]').exists()).toBe(false);
    hosted.unmount();
    expect(api).not.toHaveBeenCalled();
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
