// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { catalog } from '../../../components/shirase/__tests__/bulletin-fixtures';
import { connection, service, signal, summary } from '../../../components/shirase/__tests__/monitoring-fixtures';
import ConnectionPage from '../monitoring/[id].vue';
import ListPage from '../monitoring/index.vue';
import ConnectPage from '../monitoring/new.vue';
import { toasts } from '../../../utils/toasts';

/** The pages outside Nuxt: what they ask of the BFF and what each one shows to whom. */
const copy = es.shirase.monitoring;
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
let api: ReturnType<typeof vi.fn<(url: string, options?: { method: string }) => Promise<unknown>>>;
let platformAdmin: boolean;
let query: Record<string, string>;
/** Who is asking could not be read. */
let nobody: boolean;
const askWho = vi.fn();
const replace = vi.fn();

beforeEach(() => {
  platformAdmin = true;
  query = {};
  nobody = false;
  toasts.value = [];
  askWho.mockReset();
  replace.mockReset();
  api = vi.fn((url: string) => {
    if (url.includes('/signals')) return Promise.resolve({ items: [], nextCursor: null });
    if (url.includes('/connections/')) return Promise.resolve(connection());
    if (url === '/api/monitoring/services') return Promise.resolve({ items: [service(), service({ id: 's2', name: 'legacy-sync', components: [] })] });
    if (url === '/api/service-components') return Promise.resolve(catalog);
    return Promise.resolve({ items: [summary()] });
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useRoute: () => ({ params: { id: 'c1' }, query }),
    useRouter: () => ({ replace }),
    useWorkspace: () => ({ me: { error: ref(nobody ? new Error('offline') : undefined), refresh: askWho }, agent: ref(nobody ? undefined : { platformAdmin }) }),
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
  it('lists the connections, counting the ignored signals from the start of today', async () => {
    const wrapper = await show(ListPage);
    expect(wrapper.get('h1').text()).toBe(copy.title);
    expect(wrapper.text()).toContain('New Relic producción');
    expect(wrapper.text()).toContain('Tu herramienta avisa, Tasuke prepara el borrador y una persona lo publica.');
    expect(api.mock.calls[0]![0]).toMatch(/^\/api\/monitoring\/connections\?ignoredSince=\d{4}-\d{2}-\d{2}T\d{2}%3A00%3A00\.000Z$/);
  });

  it('says why the list could not be read', async () => {
    api.mockRejectedValueOnce({ data: { data: { code: 'MONITORING_NOT_ALLOWED' } } });
    expect((await show(ListPage)).text()).toContain(es.errors.MONITORING_NOT_ALLOWED);
  });

  const tabs = (wrapper: Awaited<ReturnType<typeof show>>) => wrapper.findAll('[role="tab"]').map((tab) => [tab.text(), tab.attributes('aria-selected')]);

  it('keeps the tab in the address, says how many each one holds, and gives each its own action', async () => {
    const connections = await show(ListPage);
    expect(tabs(connections)).toEqual([['Conexiones 1', 'true'], ['Servicios 2', 'false']]);
    expect([connections.find('[data-part="connect"]').exists(), connections.find('[data-part="add-services"]').exists()]).toEqual([true, false]);
    await connections.findAll('[role="tab"]')[1]!.trigger('click');
    expect(replace.mock.calls).toEqual([[{ path: '/shirase/monitoring', query: { tab: 'services' } }]]);
    connections.unmount();

    query = { tab: 'services' };
    const services = await show(ListPage);
    expect(tabs(services).map(([, selected]) => selected)).toEqual(['false', 'true']);
    expect([services.find('[data-part="connect"]').exists(), services.find('[data-part="add-services"]').exists()]).toEqual([false, true]);
    expect(services.get('[role="tabpanel"]').attributes('aria-label')).toBe('Servicios');
    expect(services.get('[data-part="waiting-service"]').text()).toContain('legacy-sync');
    await services.findAll('[role="tab"]')[0]!.trigger('click');
    expect(replace).toHaveBeenLastCalledWith({ path: '/shirase/monitoring', query: {} });
  });

  it('leaves each tab with its own state: one that cannot be read does not take the other with it', async () => {
    const working = api.getMockImplementation()!;
    api.mockImplementation((url) => (url === '/api/monitoring/services' ? Promise.reject(new Error('offline')) : working(url)));
    const connections = await show(ListPage);
    expect([connections.text().includes('New Relic producción'), tabs(connections)]).toEqual([true, [['Conexiones 1', 'true'], ['Servicios', 'false']]]);
    query = { tab: 'services' };
    const services = await show(ListPage);
    expect(services.get('[role="alert"]').text()).toContain(es.errors.UNKNOWN);
    api.mockImplementation(working);
    await services.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(services.text()).toContain('legacy-sync');
  });

  it('assigns a service, reads the list again and says it was saved', async () => {
    query = { tab: 'services' };
    const wrapper = await show(ListPage);
    const working = api.getMockImplementation()!;
    api.mockImplementation((url, options) => {
      if (options?.method === 'PUT') return Promise.resolve(undefined);
      return url === '/api/monitoring/services' ? Promise.resolve({ items: [service(), service({ id: 's2', name: 'legacy-sync' })] }) : working(url);
    });
    await wrapper.get('[data-part="multi-select-trigger"]').trigger('click');
    await wrapper.get('input[value="c1"]').setValue(true);
    await wrapper.get('[data-part="save-components"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/monitoring/services/s2/components', { method: 'PUT', body: { componentIds: ['c1'] } });
    expect(wrapper.find('[data-part="waiting-service"]').exists()).toBe(false);
    expect(toasts.value.map(({ message }) => message)).toEqual([copy.toast.serviceSaved]);
  });

  it('says that who is asking could not be read, instead of loading for ever, and asks it again', async () => {
    nobody = true;
    for (const page of [ListPage, ConnectionPage, ConnectPage]) await (await show(page)).get('[role="alert"] button').trigger('click');
    expect(askWho).toHaveBeenCalledTimes(3);
  });

  it('opens the guided page with the tool of the address, for the administrator only', async () => {
    query = { tool: 'GRAFANA' };
    const wrapper = await show(ConnectPage);
    expect((wrapper.get('input[type="radio"]:checked').element as HTMLInputElement).value).toBe('GRAFANA');
    platformAdmin = false;
    const refused = await show(ConnectPage);
    expect(refused.text()).toContain(es.config.forbiddenPlatform.text);
    expect(refused.find('form').exists()).toBe(false);
  });

  it('shows a connection under its name, with when its last signal came', async () => {
    const wrapper = await show(ConnectionPage);
    expect(api).toHaveBeenCalledWith('/api/monitoring/connections/c1');
    expect(wrapper.get('h1').text()).toBe('New Relic producción');
    expect(wrapper.text()).toContain('Última señal');
    expect(wrapper.find('[data-part="revoke"]').exists()).toBe(true);
  });

  it('leads back to the connections from the page of one and from the guided page', async () => {
    for (const page of [ConnectionPage, ConnectPage]) {
      const wrapper = await show(page);
      expect(wrapper.get('[data-part="back"]').attributes()).toMatchObject({ href: '/shirase/monitoring', 'aria-label': copy.page.back });
      expect(wrapper.findAll('h1')).toHaveLength(1);
    }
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

  it('reads the connections again every 30 seconds, and keeps them when a reading fails', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = await show(ListPage);
      api.mockResolvedValueOnce({ items: [summary({ name: 'Grafana de pruebas' })] });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(wrapper.text()).toContain('Grafana de pruebas');
      api.mockRejectedValueOnce(new Error('offline'));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(wrapper.text()).toContain('Grafana de pruebas');
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  // A page that is old without saying it looks like a tool that stopped sending.
  it.each([['the connections', ListPage, {}], ['the services', ListPage, { tab: 'services' }], ['a connection', ConnectionPage, {}]])('says that %s are not up to date when they cannot be read again, until they can', async (_, page, address) => {
    query = address;
    vi.useFakeTimers();
    try {
      const wrapper = await show(page);
      const working = api.getMockImplementation()!;
      const stale = () => wrapper.findAll('[data-part="stale"]').map((notice) => notice.text());
      expect(stale()).toEqual([]);
      api.mockRejectedValue(new Error('offline'));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(stale()).toEqual([es.inbox.stale]);
      expect(wrapper.text()).toContain('tab' in address ? 'legacy-sync' : 'New Relic producción');
      api.mockImplementation(working);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(stale()).toEqual([]);
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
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
