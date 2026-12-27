// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { setDisplayTimeZone } from '../../../utils/format';
import ConnectTool from '../monitoring/ConnectTool.vue';
import { NOW, service, signal, URL_SIGNALS } from './monitoring-fixtures';

const copy = es.shirase.monitoring;
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
let api: ReturnType<typeof vi.fn<(url: string, options?: { method?: string }) => Promise<unknown>>>;
let signals: ReturnType<typeof signal>[];
/** What the services answer when a signal was taken; without it, they cannot be read. */
let services: ReturnType<typeof service>[] | undefined;

beforeAll(() => setDisplayTimeZone('UTC'));
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  signals = [];
  services = [service()];
  api = vi.fn((url, options) => {
    if (options?.method === 'POST') return Promise.resolve({ id: 'c9', key: 'tsm_secret', signalsUrl: URL_SIGNALS });
    if (url.includes('/signals')) return Promise.resolve({ items: signals, nextCursor: null });
    if (url === '/api/monitoring/services') return services === undefined ? Promise.reject(new Error('offline')) : Promise.resolve({ items: services });
    return Promise.reject(new Error(`nothing else is asked: ${url}`));
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const make = (initial: string = 'NEW_RELIC') => mount(ConnectTool, { props: { tool: initial } as never, attachTo: document.body, global: { stubs: { NuxtLink } } });
type W = ReturnType<typeof make>;
const nameField = (wrapper: W) => wrapper.get('[data-part="name"] input');
const radio = (wrapper: W, value: string) => wrapper.get(`input[type="radio"][value="${value}"]`);
const create = async (wrapper: W) => {
  await wrapper.get('form').trigger('submit');
  await flushPromises();
};
const later = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flushPromises();
};
const state = (wrapper: W) => wrapper.get('[data-part="first-signal"]').attributes('data-state');
const signalCalls = () => api.mock.calls.filter(([url]) => String(url).includes('/signals')).length;

describe('connecting a tool', () => {
  it('fills the name with the tool chosen, and asks for the label only of Grafana and Alertmanager', async () => {
    const wrapper = make();
    expect((nameField(wrapper).element as HTMLInputElement).value).toBe('New Relic');
    expect(wrapper.find('[data-part="label"]').exists()).toBe(false);
    await radio(wrapper, 'GRAFANA').setValue();
    expect((nameField(wrapper).element as HTMLInputElement).value).toBe('Grafana');
    expect((wrapper.get('[data-part="label"] input').element as HTMLInputElement).value).toBe('service');
    await radio(wrapper, 'OTHER').setValue();
    expect((nameField(wrapper).element as HTMLInputElement).value).toBe('');
    await nameField(wrapper).setValue('Mía');
    await radio(wrapper, 'DATADOG').setValue();
    expect((nameField(wrapper).element as HTMLInputElement).value).toBe('Mía');
    expect(wrapper.text()).not.toContain(copy.connectPage.check);
  });

  it('asks for a name before creating anything', async () => {
    const wrapper = make('OTHER');
    await create(wrapper);
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain(es.config.name.empty);
  });

  it('creates the connection, shows its key once and leaves the first block read only', async () => {
    const wrapper = make('ALERTMANAGER');
    await wrapper.get('[data-part="label"] input').setValue('job');
    await create(wrapper);
    expect(api).toHaveBeenCalledWith('/api/monitoring/connections', { method: 'POST', body: { tool: 'ALERTMANAGER', name: 'Alertmanager', serviceLabel: 'job' } });
    expect(wrapper.text()).toContain(copy.connectPage.copyNow);
    expect(wrapper.text()).toContain('tsm_secret');
    expect(wrapper.text()).toContain(URL_SIGNALS);
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-part="create"]').exists()).toBe(false);
    expect(state(wrapper)).toBe('waiting');
    expect(wrapper.get('[data-part="later"]').attributes('href')).toBe('/shirase/monitoring/c9');
  });

  it('creates it with the usual label when that field is left empty', async () => {
    const wrapper = make('GRAFANA');
    await wrapper.get('[data-part="label"] input').setValue(' ');
    await create(wrapper);
    expect(api).toHaveBeenCalledWith('/api/monitoring/connections', { method: 'POST', body: { tool: 'GRAFANA', name: 'Grafana', serviceLabel: 'service' } });
  });

  it('takes no other tool while the connection is being created: its steps are those of the one that was sent', async () => {
    let answer!: (created: object) => void;
    api.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const wrapper = make('GRAFANA');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined();
    answer({ id: 'c9', key: 'tsm_secret', signalsUrl: URL_SIGNALS });
    await flushPromises();
    expect(wrapper.text()).toContain('Pega estos datos en Grafana');
  });

  it('says why it could not be created and keeps what was typed', async () => {
    api.mockRejectedValueOnce({ data: { data: { code: 'MONITORING_CONNECTION_LIMIT_REACHED' } } });
    const wrapper = make();
    await create(wrapper);
    expect(wrapper.text()).toContain(es.errors.MONITORING_CONNECTION_LIMIT_REACHED);
    expect(wrapper.find('[data-part="create"]').exists()).toBe(true);
    expect(wrapper.get('fieldset').attributes('disabled')).toBeUndefined();
  });

  // The answer was lost, not the connection: a second try would leave two, one with a key nobody saw.
  it.each([['no answer', new Error('offline')], ['a failure of the API', { data: { data: { code: 'INTERNAL_ERROR' } } }]])('says that it may have been created when it got %s', async (_, failure) => {
    api.mockRejectedValueOnce(failure);
    const wrapper = make();
    await create(wrapper);
    expect(wrapper.get('form [role="alert"]').text()).toBe('No sabemos si la conexión se creó. Revisa la lista de Monitoreo antes de intentarlo de nuevo.');
    expect(wrapper.find('[data-part="create"]').exists()).toBe(true);
  });

  it('asks for the signals every 5 s, keeps listening after an ignored one and ends with a taken one', async () => {
    const wrapper = make();
    await create(wrapper);
    await later(5000);
    expect(signalCalls()).toBe(1);
    expect(api).toHaveBeenLastCalledWith('/api/monitoring/connections/c9/signals?limit=100', { timeout: 10_000 }); // the next one waits for it, so it may not wait for ever
    signals = [signal({ id: 'i', services: [], ignored: 'NO_SERVICE' })];
    await later(5000);
    expect(state(wrapper)).toBe('ignored');
    expect(wrapper.text()).toContain(copy.first.ignoredNoService);
    signals = [signal({ receivedAt: '2026-12-26T10:42:00.000Z' }), ...signals];
    await later(5000);
    expect(state(wrapper)).toBe('taken');
    expect(wrapper.text()).toContain('Llegó la primera señal, a las 10:42');
    expect(wrapper.text()).toContain('La conexión funciona. Por ahora sus señales se guardan y se muestran: todavía no preparan borradores.');
    expect(wrapper.get('[data-part="later"]').text()).toBe(copy.first.open);
    await later(20000);
    expect(signalCalls()).toBe(3);
  });

  const waits = service({ components: [] });
  it.each([
    ['one', ['ibuilder-auth'], [waits, service({ id: 's2', name: 'other', components: [] })], 'La conexión funciona. Falta decir de qué componente es ibuilder-auth.', 'Elegir su componente'],
    ['one that is not in the table yet', ['ibuilder-auth'], [], 'La conexión funciona. Falta decir de qué componente es ibuilder-auth.', 'Elegir su componente'],
    ['several', ['Ibuilder-AUTH', 'billing', 'BILLING', 'known'], [waits, service({ id: 's3', name: 'known' })], 'La conexión funciona. Falta decir de qué componentes son 2 servicios.', 'Elegir sus componentes'],
  ])('leads to choose the components when %s of the services of the first signal has none', async (_, names, listed, words, action) => {
    services = listed;
    const wrapper = make();
    await create(wrapper);
    signals = [signal({ services: names })];
    await later(5000);
    expect(wrapper.get('[data-part="first-signal"]').text()).toContain(words);
    const link = wrapper.get('[data-part="choose-components"]');
    expect([link.text(), link.attributes('href')]).toEqual([action, '/shirase/monitoring?tab=services']);
    expect(wrapper.find('[data-part="later"]').exists()).toBe(true);
  });

  it.each([['every service has its components', [service()]], ['the services cannot be read', undefined]])('says only that the connection works when %s', async (_, listed) => {
    services = listed;
    const wrapper = make();
    await create(wrapper);
    signals = [signal()];
    await later(5000);
    expect([state(wrapper), wrapper.get('[data-part="first-signal"]').text()]).toEqual(['taken', expect.stringContaining(copy.first.works)]);
    expect(wrapper.find('[data-part="choose-components"], [data-part="unread"]').exists()).toBe(false);
  });

  it.each([
    ['UNKNOWN_WORD', 'NEW_RELIC', 'No conocemos la palabra «CREATED».'],
    ['UNREADABLE', 'NEW_RELIC', es.shirase.monitoring.first.ignoredUnreadable],
    ['UNREADABLE', 'GRAFANA', es.shirase.monitoring.first.ignoredUnreadableOwn],
    ['TOO_LARGE', 'ALERTMANAGER', 'El mensaje pasa de 256 KB. Limita cuántas alertas manda por mensaje.'],
  ])('says why a %s signal of %s was ignored', async (ignored, chosen, words) => {
    const wrapper = make(chosen);
    await create(wrapper);
    signals = [signal({ ignored: ignored as never, word: 'CREATED', services: [] })];
    await later(5000);
    expect(wrapper.get('[data-part="first-signal"]').text()).toContain(words);
  });

  it('says after 5 minutes that nothing arrives, offers the terminal command and goes on listening', async () => {
    const wrapper = make();
    await create(wrapper);
    await later(5 * 60_000);
    expect(state(wrapper)).toBe('timeout');
    await wrapper.get('[data-part="terminal"]').trigger('click');
    expect(wrapper.get('[data-part="command"]').text()).toContain(`-d '{"externalId":"test","signal":"fired"}'`);
    expect(wrapper.get('[data-part="command"]').text()).toContain('X-Monitoring-Key: tsm_secret');
    signals = [signal()];
    await later(5000);
    expect(state(wrapper)).toBe('taken');
  });

  it('says when it could not ask whether a signal came, and never that nothing arrives, until it can', async () => {
    const wrapper = make();
    await create(wrapper);
    const working = api.getMockImplementation()!;
    const unread = () => wrapper.findAll('[data-part="unread"]').map((notice) => notice.text());
    expect(unread()).toEqual([]);
    api.mockRejectedValue(new Error('offline'));
    await later(5 * 60_000);
    expect([unread(), state(wrapper)]).toEqual([['No pudimos comprobar si llegó una señal. Lo intentamos de nuevo en unos segundos.'], 'waiting']);
    api.mockImplementation(working);
    await later(5000);
    expect([unread(), state(wrapper)]).toEqual([[], 'timeout']);
  });

  it('stops listening when the page is left', async () => {
    const wrapper = make();
    await create(wrapper);
    wrapper.unmount();
    await later(20000);
    expect(signalCalls()).toBe(0);
  });
});
