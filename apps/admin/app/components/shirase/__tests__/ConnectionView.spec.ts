// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { setDisplayTimeZone } from '../../../utils/format';
import ConnectionView from '../monitoring/ConnectionView.vue';
import { connection, NOW, outcome, signal } from './monitoring-fixtures';

const copy = es.shirase.monitoring;
let api: ReturnType<typeof vi.fn>;
const actions = { change: vi.fn(), rotate: vi.fn(), endPrevious: vi.fn(), revoke: vi.fn() };
let items: ReturnType<typeof signal>[];
const NEW_KEY = 'tsm_00c4f1b29e7a5d38_a-Secret_with_its_own';
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };

beforeAll(() => setDisplayTimeZone('UTC'));
beforeEach(() => {
  items = [signal()];
  api = vi.fn(() => Promise.resolve({ items, nextCursor: null }));
  Object.assign(globalThis, { useApi: () => api });
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue(undefined);
  actions.rotate.mockResolvedValue({ key: NEW_KEY, previousKeyValidUntil: '2026-12-27T10:42:00.000Z' });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const CHANGED = 'La clave ya cambió. Revisa cuál tiene ahora la conexión.';
const make = async (props: Record<string, unknown> = {}) => {
  const wrapper = mount(ConnectionView, { props: { connection: connection({ ignored: 2 }), administers: true, now: NOW, actions, ...props } as never, attachTo: document.body, global: { stubs: { NuxtLink } } });
  await flushPromises();
  return wrapper;
};
type W = Awaited<ReturnType<typeof make>>;
const rows = (wrapper: W) => wrapper.findAll('[data-part="signal"]');
const open = (wrapper: W) => wrapper.findAll('dialog').find((found) => (found.element as HTMLDialogElement).open)!;
const press = async (wrapper: W, part: string) => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('the page of a connection', () => {
  it('lists its signals with what each one did, all as plain text', async () => {
    items = [
      signal({ id: 'a', kind: 'RECOVERED', word: 'closed', outcome: outcome({ did: 'RECOVERED', left: 1 }) }),
      signal({ id: 'b', kind: null, word: '<b>CREATED</b>', ignored: 'UNKNOWN_WORD', services: ['invoices-api'] }),
      signal({ id: 'c', ignored: 'NO_SERVICE', services: [] }),
      signal({ id: 'd', kind: null, word: null, ignored: 'UNREADABLE', services: [] }),
    ];
    const wrapper = await make();
    expect(api).toHaveBeenCalledWith('/api/monitoring/connections/c1/signals?limit=30');
    expect(rows(wrapper)[0]!.text()).toContain('Se recuperó');
    expect(rows(wrapper)[0]!.text()).toContain('Queda 1 alerta activa en Problemas en Ingreso');
    expect(rows(wrapper)[0]!.text()).toContain('11:05');
    expect(rows(wrapper)[1]!.text()).toContain('<b>CREATED</b>');
    expect(wrapper.find('[data-part="signals"] b').exists()).toBe(false);
    expect(rows(wrapper)[1]!.text()).toContain('Ignorada. No conocemos la palabra «<b>CREATED</b>».');
    expect(rows(wrapper)[2]!.text()).toContain('Ninguno');
    expect(rows(wrapper)[2]!.text()).toContain('No dice qué servicio falla.');
    expect(rows(wrapper)[3]!.text()).toContain(copy.signals.unreadable);
  });

  it('shows five services of a signal and the rest on request', async () => {
    items = [signal({ services: Array.from({ length: 8 }, (_, at) => `service-${at + 1}`) })];
    const wrapper = await make();
    const chips = () => wrapper.findAll('[data-part="service"]').map((chip) => chip.text());
    expect(chips()).toHaveLength(5);
    const more = wrapper.get('[data-part="more-services"]');
    expect([more.text(), more.attributes('aria-expanded')]).toEqual(['y 3 más', 'false']);
    await more.trigger('click');
    expect(chips()).toHaveLength(8);
  });

  it('reads only the ignored ones in their tab, a page at a time', async () => {
    const wrapper = await make();
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map((tab) => tab.text())).toEqual(['Todas', 'Ignoradas 2']);
    await tabs[1]!.trigger('click');
    await flushPromises();
    expect(api).toHaveBeenLastCalledWith('/api/monitoring/connections/c1/signals?limit=30&ignored=true');
  });

  it('reads again the tab that could not be read, and not the other one', async () => {
    const wrapper = await make();
    api.mockRejectedValueOnce(new Error('offline'));
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click');
    await flushPromises();
    await wrapper.get('[data-part="signals"] [role="alert"] button').trigger('click');
    await flushPromises();
    expect(api.mock.calls.slice(1)).toEqual(Array.from({ length: 2 }, () => ['/api/monitoring/connections/c1/signals?limit=30&ignored=true']));
    expect(rows(wrapper)).toHaveLength(1);
  });

  it('says that its signals are not up to date when the new ones could not be read, and reads them with the next reading of the connection', async () => {
    const wrapper = await make();
    const read = async (lastSignalAt: string) => {
      await wrapper.setProps({ connection: connection({ lastSignalAt }) });
      await flushPromises();
      return wrapper.findAll('[data-part="stale"]').map((notice) => notice.text());
    };
    api.mockRejectedValueOnce(new Error('offline'));
    expect(await read('2026-12-26T11:59:00.000Z')).toEqual([es.inbox.stale]);
    expect(rows(wrapper)).toHaveLength(1);
    items = [signal({ id: 'new', services: ['billing'] })];
    expect(await read('2026-12-26T11:59:00.000Z')).toEqual([]); // no other signal came
    expect(rows(wrapper)[0]!.text()).toContain('billing');
    await read('2026-12-26T11:59:00.000Z');
    expect(api).toHaveBeenCalledTimes(3);
  });

  it('reads its signals again with each reading of the connection until every one says what it did', async () => {
    items = [signal({ outcome: null }), signal({ id: 'other', ignored: 'NO_SERVICE' })];
    const wrapper = await make();
    const again = async () => {
      await wrapper.setProps({ connection: connection({ ignored: 2 }) });
      await flushPromises();
    };
    expect(rows(wrapper)[0]!.text()).toContain('Todavía no se procesó.');
    items = [signal(), signal({ id: 'other', ignored: 'NO_SERVICE' })];
    await again();
    expect(rows(wrapper)[0]!.text()).toContain('Creó el borrador Problemas en Ingreso');
    await again();
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('says its details, and pastes without the key', async () => {
    const wrapper = await make({ connection: connection({ tool: 'GRAFANA', serviceLabel: 'job' }) });
    expect(wrapper.get('[data-part="details"]').text()).toContain('Grace Hopper');
    expect(wrapper.get('[data-part="details"]').text()).toContain('job');
    expect(wrapper.text()).toContain('tsm_8f2a41c09be70d13…');
    await press(wrapper, 'paste');
    expect(open(wrapper).text()).toContain(copy.steps.kept);
  });

  it('changes the name and the label in a dialog', async () => {
    const wrapper = await make({ connection: connection({ tool: 'GRAFANA', serviceLabel: 'job' }) });
    await press(wrapper, 'change');
    const inputs = open(wrapper).findAll('input');
    expect(inputs.map((input) => (input.element as HTMLInputElement).value)).toEqual(['New Relic producción', 'job']);
    await inputs[0]!.setValue('Otro');
    await open(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(actions.change).toHaveBeenCalledWith({ name: 'Otro', serviceLabel: 'job' });
    expect(wrapper.findAll('dialog').some((found) => (found.element as HTMLDialogElement).open)).toBe(false);
  });

  // It said «Conexión guardada.» and kept the old one.
  it('goes back to the usual label when that field is left empty', async () => {
    const wrapper = await make({ connection: connection({ tool: 'GRAFANA', serviceLabel: 'job' }) });
    await press(wrapper, 'change');
    await open(wrapper).findAll('input')[1]!.setValue('');
    await open(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(actions.change).toHaveBeenCalledWith({ name: 'New Relic producción', serviceLabel: 'service' });
  });

  it('sends no label for a tool that says the service by itself', async () => {
    const wrapper = await make();
    await press(wrapper, 'change');
    await open(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(actions.change).toHaveBeenCalledWith({ name: 'New Relic producción' });
  });

  it('changes the key at once the first time, and offers to end the previous one without asking again', async () => {
    const wrapper = await make();
    await press(wrapper, 'rotate');
    expect(actions.rotate).toHaveBeenCalledExactlyOnceWith('8f2a41c09be70d13');
    expect((open(wrapper).get('input').element as HTMLInputElement).value).toBe(NEW_KEY);
    expect(open(wrapper).text()).toContain('La anterior sirve hasta mañana a las 10:42');
    await wrapper.setProps({ connection: connection({ keyPrefix: 'of-somebody-else' }) }); // changed again meanwhile: the cut is about the key in this dialog
    await press(wrapper, 'cut-new');
    expect(actions.endPrevious).toHaveBeenCalledExactlyOnceWith('00c4f1b29e7a5d38');
    expect(open(wrapper).text()).toContain(copy.key.cutDone);
    await press(wrapper, 'done');
    expect(wrapper.html()).not.toContain(NEW_KEY);
  });

  it('asks first when changing it would end a previous key that still works, and before cutting it from the card', async () => {
    const wrapper = await make({ connection: connection({ previousKeyValidUntil: '2026-12-27T10:42:00.000Z' }) });
    expect(wrapper.get('[data-part="previous"]').text()).toContain('La anterior sirve hasta mañana a las 10:42');
    await press(wrapper, 'rotate');
    expect(actions.rotate).not.toHaveBeenCalled();
    expect(open(wrapper).text()).toContain('La clave anterior, que puede ser la que tiene New Relic, deja de servir ahora.');
    await open(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(actions.rotate).toHaveBeenCalledOnce();
    await press(wrapper, 'done');
    await press(wrapper, 'cut');
    expect(actions.endPrevious).not.toHaveBeenCalled();
    await wrapper.setProps({ connection: connection({ keyPrefix: 'of-somebody-else', previousKeyValidUntil: '2026-12-27T10:42:00.000Z' }) });
    await open(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(actions.endPrevious).toHaveBeenCalledExactlyOnceWith('8f2a41c09be70d13'); // the one that was on screen when it was asked
  });

  it('says that the key had already changed, and asks before changing the one there is now', async () => {
    actions.rotate.mockRejectedValueOnce({ data: { data: { code: 'CONCURRENT_MODIFICATION' } } });
    const wrapper = await make();
    await press(wrapper, 'rotate');
    expect(wrapper.text()).toContain(CHANGED);
    await wrapper.setProps({ connection: connection({ keyPrefix: 'other', previousKeyValidUntil: '2026-12-27T10:42:00.000Z' }) });
    await press(wrapper, 'rotate');
    expect(actions.rotate).toHaveBeenCalledOnce();
    await open(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(actions.rotate).toHaveBeenLastCalledWith('other');
  });

  it.each([['rotate', actions.rotate], ['cut', actions.endPrevious]] as const)('closes the question and says the same when the key changed while it was asked (%s)', async (part, action) => {
    action.mockRejectedValueOnce({ data: { data: { code: 'CONCURRENT_MODIFICATION' } } });
    const wrapper = await make({ connection: connection({ previousKeyValidUntil: '2026-12-27T10:42:00.000Z' }) });
    await press(wrapper, part);
    await open(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.findAll('dialog').some((found) => (found.element as HTMLDialogElement).open)).toBe(false);
    expect(wrapper.get('[data-part="key"]').text()).toContain(CHANGED);
  });

  it('says in the dialog of the new key that it is not the current one any more, and keeps it on screen', async () => {
    actions.endPrevious.mockRejectedValueOnce({ data: { data: { code: 'CONCURRENT_MODIFICATION' } } });
    const wrapper = await make();
    await press(wrapper, 'rotate');
    await press(wrapper, 'cut-new');
    expect(open(wrapper).text()).toContain(CHANGED);
    expect(open(wrapper).text()).not.toContain(copy.key.cutDone);
    expect((open(wrapper).get('input').element as HTMLInputElement).value).toBe(NEW_KEY);
  });

  it.each([['done', undefined], ['refused', new Error('offline')]])('says nothing in the dialog of a newer key about the cut that was asked in the one before (%s)', async (_, failure) => {
    let answer!: () => void;
    actions.endPrevious.mockReturnValueOnce(new Promise<void>((resolve, reject) => (answer = () => (failure ? reject(failure) : resolve()))));
    const wrapper = await make();
    await press(wrapper, 'rotate');
    await press(wrapper, 'cut-new');
    await press(wrapper, 'done');
    actions.rotate.mockResolvedValueOnce({ key: 'tsm_7e1f0a9b3c5d2468_another', previousKeyValidUntil: '2026-12-27T10:42:00.000Z' });
    await press(wrapper, 'rotate');
    answer();
    await flushPromises();
    expect(open(wrapper).text()).not.toContain(copy.key.cutDone);
    expect(open(wrapper).find('[data-part="cut-new"]').exists()).toBe(true);
    expect(open(wrapper).findAll('[role="alert"]')).toEqual([]);
  });

  it('says of a signal over the limit that it is too large, not unreadable', async () => {
    items = [signal({ kind: null, word: null, ignored: 'TOO_LARGE', services: [] })];
    const wrapper = await make();
    expect(rows(wrapper)[0]!.text()).toContain('Demasiado grande');
    expect(rows(wrapper)[0]!.text()).toContain('El mensaje pasa de 256 KB. Limita cuántas alertas manda por mensaje.');
    expect(rows(wrapper)[0]!.text()).not.toContain(copy.signals.unreadable);
  });

  it('asks before revoking, and says why when it could not', async () => {
    actions.revoke.mockRejectedValueOnce({ data: { data: { code: 'MONITORING_NOT_ALLOWED' } } });
    const wrapper = await make();
    await press(wrapper, 'revoke');
    expect(open(wrapper).text()).toContain(copy.revoke.text);
    expect(actions.revoke).not.toHaveBeenCalled();
    await open(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(open(wrapper).text()).toContain(es.errors.MONITORING_NOT_ALLOWED);
    await open(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(actions.revoke).toHaveBeenCalledTimes(2);
  });

  it('offers no change to who only publishes, and none on a revoked one, which says since when', async () => {
    const parts = ['change', 'rotate', 'cut', 'revoke'];
    const reader = await make({ administers: false, connection: connection({ previousKeyValidUntil: '2026-12-27T10:42:00.000Z' }) });
    expect(parts.filter((part) => reader.find(`[data-part="${part}"]`).exists())).toEqual([]);
    const revoked = await make({ connection: connection({ revokedAt: '2026-12-20T10:00:00.000Z' }) });
    expect(parts.filter((part) => revoked.find(`[data-part="${part}"]`).exists())).toEqual([]);
    expect(revoked.text()).toContain('Revocada el 20 dic 2026 a las 10:00');
  });
});
