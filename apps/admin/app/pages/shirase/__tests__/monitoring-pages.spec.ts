// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { connection, signal } from '../../../components/shirase/__tests__/monitoring-fixtures';
import ConnectionPage from '../monitoring/[id].vue';

/** The page outside Nuxt: what it asks of the BFF and what it shows. */
const copy = es.shirase.monitoring;
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
let api: ReturnType<typeof vi.fn<(url: string, options?: { method: string }) => Promise<unknown>>>;

beforeEach(() => {
  api = vi.fn((url: string) => {
    if (url.includes('/signals')) return Promise.resolve({ items: [], nextCursor: null });
    return Promise.resolve(connection());
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useRoute: () => ({ params: { id: 'c1' } }),
    useWorkspace: () => ({ me: { error: ref(undefined), refresh: vi.fn() }, agent: ref({ platformAdmin: true }) }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const show = async (page: object) => {
  const wrapper = mount(page as never, { attachTo: document.body, global: { stubs: { NuxtLink } } });
  await flushPromises();
  return wrapper;
};

describe('the pages of monitoring', () => {
  it('shows a connection under its name, with when its last signal came', async () => {
    const wrapper = await show(ConnectionPage);
    expect(api).toHaveBeenCalledWith('/api/monitoring/connections/c1');
    expect(wrapper.get('h1').text()).toBe('New Relic producción');
    expect(wrapper.text()).toContain('Última señal');
    expect(wrapper.find('[data-part="revoke"]').exists()).toBe(true);
  });

  it('leads back to the connections', async () => {
    const wrapper = await show(ConnectionPage);
    expect(wrapper.get('[data-part="back"]').attributes()).toMatchObject({ href: '/shirase/monitoring', 'aria-label': copy.page.back });
    expect(wrapper.findAll('h1')).toHaveLength(1);
  });

  it('keeps the new key on screen when the connection cannot be read again, because it is shown only once', async () => {
    const wrapper = await show(ConnectionPage);
    api.mockImplementation((_url, options) =>
      options?.method === 'POST' ? Promise.resolve({ key: 'tsm_new_secret', previousKeyValidUntil: '2026-12-28T10:42:00.000Z' }) : Promise.reject(new Error('offline')),
    );
    await wrapper.get('[data-part="rotate"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('input').map((input) => (input.element as HTMLInputElement).value)).toContain('tsm_new_secret');
  });

  it('shows the new key at once, without waiting for the connection to be read again', async () => {
    const wrapper = await show(ConnectionPage);
    api.mockImplementation((_url, options) =>
      options?.method === 'POST' ? Promise.resolve({ key: 'tsm_new_secret', previousKeyValidUntil: '2026-12-28T10:42:00.000Z' }) : new Promise(() => undefined),
    );
    await wrapper.get('[data-part="rotate"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('input').map((input) => (input.element as HTMLInputElement).value)).toContain('tsm_new_secret');
  });

  it('reads the connection again every 30 seconds, and its signals only when a new one came', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = await show(ConnectionPage);
      const signals = () => api.mock.calls.filter(([url]) => url.includes('/signals')).length;
      expect(signals()).toBe(1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect([api.mock.calls.filter(([url]) => url === '/api/monitoring/connections/c1').length, signals()]).toEqual([2, 1]);
      api.mockImplementation((url) => Promise.resolve(url.includes('/signals') ? { items: [signal({ id: 'new', services: ['billing'] })], nextCursor: null } : connection({ lastSignalAt: '2026-12-26T11:59:00.000Z' })));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(signals()).toBe(2);
      expect(wrapper.text()).toContain('billing');
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says that a connection no longer exists', async () => {
    api.mockRejectedValue({ data: { data: { code: 'MONITORING_CONNECTION_NOT_FOUND' } } });
    expect((await show(ConnectionPage)).text()).toContain(es.errors.MONITORING_CONNECTION_NOT_FOUND);
  });
});
