// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { setDisplayTimeZone } from '../../../utils/format';
import { toasts } from '../../../utils/toasts';
import MonitoredServices from '../monitoring/MonitoredServices.vue';
import { catalog } from './bulletin-fixtures';
import { NOW, service } from './monitoring-fixtures';

const copy = es.shirase.monitoring.services;
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const actions = { add: vi.fn(), assign: vi.fn(), remove: vi.fn() };
const legacy = service({ id: 's2', name: 'legacy-sync', components: [], lastAlertAt: '2026-12-26T10:05:00.000Z' });
const onsite = service({ id: 's3', name: 'onsite-gateway', components: [{ id: 'c2', name: 'App Onsite', groupName: 'iBuilder' }, { id: 'c3', name: 'Documentos', groupName: 'Agilice' }], lastAlertAt: null, lastAlertBy: null });

beforeAll(() => setDisplayTimeZone('UTC'));
beforeEach(() => {
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue(undefined);
  toasts.value = [];
});
afterEach(() => {
  document.body.innerHTML = '';
});

const make = (props: Record<string, unknown> = {}) =>
  mount(MonitoredServices, { props: { services: [service(), legacy, onsite], catalog, now: NOW, actions, ...props } as never, attachTo: document.body, global: { stubs: { NuxtLink } } });
type W = ReturnType<typeof make>;
const waiting = (wrapper: W) => wrapper.findAll('[data-part="waiting-service"]');
const rows = (wrapper: W) => wrapper.findAll('[data-part="assigned-service"]');
const click = async (wrapper: W, part: string) => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};
/** Opens the list of components of the first service that waits, and checks these ones. */
const choose = async (wrapper: W, ...ids: string[]) => {
  await click(wrapper, 'multi-select-trigger');
  for (const id of ids) await wrapper.get(`[data-part="waiting-service"] input[value="${id}"]`).setValue(true);
};
const submit = async (wrapper: W) => {
  await wrapper.get('dialog[open] form').trigger('submit');
  await flushPromises();
};
const dialogText = (wrapper: W) => wrapper.get('dialog[open]').text();

describe('the services of the monitoring', () => {
  it('puts first the ones without a component, and says of the others what they affect and when an alert last named them', () => {
    const wrapper = make();
    expect(wrapper.findAll('section h2').map((title) => title.text())).toEqual([copy.waiting, copy.assigned]);
    expect(waiting(wrapper).map((row) => [row.get('[data-part="service"]').text(), row.get('[data-part="last-alert"]').text()])).toEqual([['legacy-sync', 'Alerta de New Relic, hoy a las 10:05']]);
    expect(rows(wrapper).map((row) => [row.get('[data-part="service"]').text(), row.findAll('[data-part="component"]').map((chip) => chip.text()), row.get('[data-part="last-alert"]').text()])).toEqual([
      ['ibuilder-auth', ['iBuilder · Ingreso'], 'Hoy, 09:12'],
      ['onsite-gateway', ['iBuilder · App Onsite', 'Agilice · Documentos'], 'Nunca'],
    ]);
  });

  it.each([
    ['a tool of your own by the name of its connection', { lastAlertBy: { id: 'c5', name: 'Mi script', tool: 'OTHER' } }, 'Alerta de Mi script, hoy a las 10:05'],
    ['only the moment when its connection is no longer listed', { lastAlertBy: null }, 'Última alerta, hoy a las 10:05'],
    ['that no alert named it', { lastAlertBy: null, lastAlertAt: null }, copy.noAlert],
  ])('says %s', (_, over, words) => {
    expect(waiting(make({ services: [service({ ...legacy, ...over } as never)] }))[0]!.get('[data-part="last-alert"]').text()).toBe(words);
  });

  it('says the day of an alert that is not of today', () => {
    expect(rows(make({ services: [service({ lastAlertAt: '2026-12-19T18:40:00.000Z' })] }))[0]!.get('[data-part="last-alert"]').text()).toBe('19 dic 2026');
  });

  it('assigns the components chosen in the row, once it is asked to save them', async () => {
    const wrapper = make();
    expect(wrapper.find('[data-part="save-components"]').exists()).toBe(false);
    await choose(wrapper, 'c3', 'c1');
    expect(actions.assign).not.toHaveBeenCalled();
    await click(wrapper, 'save-components');
    expect(actions.assign.mock.calls).toEqual([['s2', ['c1', 'c3']]]);
  });

  it('keeps what was chosen when the API refuses it, says why, and leaves out a component that is gone', async () => {
    actions.assign.mockRejectedValueOnce({ data: { data: { code: 'INVALID_MONITORED_SERVICE_DATA' } } });
    const wrapper = make();
    await choose(wrapper, 'c1', 'c3');
    await click(wrapper, 'save-components');
    expect(waiting(wrapper)[0]!.get('[role="alert"]').text()).toBe(es.errors.INVALID_MONITORED_SERVICE_DATA);
    await wrapper.setProps({ catalog: { ...catalog, groups: [catalog.groups[0]!] } });
    await click(wrapper, 'save-components');
    expect(actions.assign.mock.lastCall).toEqual(['s2', ['c1']]);
  });

  it('gives the focus to the next one that waits when the first leaves, and to the title when none is left', async () => {
    const wrapper = make({ services: [legacy, service({ ...legacy, id: 's4', name: 'pdf-worker' })] });
    for (const left of [[service({ ...legacy, id: 's4', name: 'pdf-worker' })], []]) {
      actions.assign.mockImplementationOnce(() => wrapper.setProps({ services: [...left, service()] }));
      await choose(wrapper, 'c1');
      await click(wrapper, 'save-components');
      expect(document.activeElement).toBe(left.length > 0 ? wrapper.get('[data-part="waiting-service"] [data-part="multi-select-trigger"]').element : wrapper.get('h2').element);
    }
  });

  it('says that a service somebody else removed is gone, since its row left with it', async () => {
    const wrapper = make();
    actions.assign.mockImplementationOnce(async () => {
      await wrapper.setProps({ services: [service()] });
      throw Object.assign(new Error('gone'), { data: { data: { code: 'MONITORED_SERVICE_NOT_FOUND' } } });
    });
    await choose(wrapper, 'c1');
    await click(wrapper, 'save-components');
    expect(toasts.value.map(({ kind, message }) => [kind, message])).toEqual([['error', es.errors.MONITORED_SERVICE_NOT_FOUND]]);
    expect(document.activeElement).toBe(wrapper.get('section h2').element);
  });

  it.each([['ONSITE', ['onsite-gateway']], ['agilice', ['onsite-gateway']], ['auth', ['ibuilder-auth']], ['ingrèso', ['ibuilder-auth']], ['nada', []]])('finds %s among the assigned ones, by service or by component', async (query, names) => {
    const wrapper = make();
    await wrapper.get('input[type="search"]').setValue(query);
    expect(rows(wrapper).map((row) => row.get('[data-part="service"]').text())).toEqual(names);
    expect(wrapper.text().includes(copy.noMatch)).toBe(names.length === 0);
    expect(waiting(wrapper)).toHaveLength(1);
  });

  it('adds several at once with the same components, each once', async () => {
    const wrapper = make();
    await click(wrapper, 'add-services');
    expect(wrapper.get('dialog[open] [data-part="submit"]').text()).toBe('Agregar servicios');
    await submit(wrapper);
    expect(dialogText(wrapper)).toContain(copy.dialog.noName);
    expect(dialogText(wrapper)).toContain(copy.dialog.noComponent);
    await wrapper.get('dialog[open] textarea').setValue(' reports-api \n\nreports-worker\nReports-API\n');
    expect(wrapper.get('dialog[open] [data-part="submit"]').text()).toBe('Agregar 2 servicios');
    for (const name of ['iBuilder · Ingreso', 'Agilice · Documentos']) {
      await click(wrapper, 'add-component');
      await wrapper.findAll('[data-part="component-choice"]').find((choice) => choice.text() === name)!.trigger('click');
      await flushPromises();
    }
    await wrapper.get('dialog[open] [data-part="component-remove"]').trigger('click');
    await submit(wrapper);
    expect(actions.add.mock.calls).toEqual([[['reports-api', 'reports-worker'], ['c3']]]);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
  });

  it.each([[Array.from({ length: 101 }, (_, at) => `s-${at}`).join('\n'), copy.dialog.tooMany], ['x'.repeat(201), copy.dialog.tooLong]])('says what the names pass of before asking the API', async (typed, words) => {
    const wrapper = make();
    await click(wrapper, 'add-services');
    await wrapper.get('dialog[open] textarea').setValue(typed);
    await submit(wrapper);
    expect(dialogText(wrapper)).toContain(words);
    expect(actions.add).not.toHaveBeenCalled();
  });

  it('keeps the dialog and what was typed when the API refuses it', async () => {
    actions.assign.mockRejectedValueOnce({ data: { data: { code: 'CONCURRENT_MODIFICATION' } } });
    const wrapper = make();
    await click(wrapper, 'change-service');
    await submit(wrapper);
    expect(dialogText(wrapper)).toContain(es.errors.CONCURRENT_MODIFICATION);
  });

  it('changes the components of one, down to none, which sends it back to the ones that wait', async () => {
    const wrapper = make();
    await click(wrapper, 'change-service');
    expect(wrapper.get('dialog[open] [data-part="service"]').text()).toBe('ibuilder-auth');
    expect(wrapper.findAll('dialog[open] [data-part="chosen-component"]').map((chip) => chip.text())).toEqual(['iBuilder · Ingreso']);
    expect(dialogText(wrapper)).not.toContain(copy.dialog.noneLeft);
    await wrapper.get('dialog[open] [data-part="component-remove"]').trigger('click');
    expect(dialogText(wrapper)).toContain(copy.dialog.noneLeft);
    await submit(wrapper);
    expect(actions.assign.mock.calls).toEqual([['s1', []]]);
  });

  it('gives the focus to the one that takes its place when a dialog takes one out of its list', async () => {
    const wrapper = make({ services: [service(), onsite] });
    actions.assign.mockImplementationOnce(() => wrapper.setProps({ services: [service({ components: [] }), onsite] }));
    await click(wrapper, 'change-service');
    await wrapper.get('dialog[open] [data-part="component-remove"]').trigger('click');
    await submit(wrapper);
    expect(document.activeElement).toBe(rows(wrapper)[0]!.get('button').element);
    actions.remove.mockImplementationOnce(() => wrapper.setProps({ services: [onsite] }));
    await click(wrapper, 'remove-waiting');
    await submit(wrapper);
    expect(document.activeElement).toBe(wrapper.get('section h2').element);
  });

  it('does not close the dialog of another service when an answer comes late', async () => {
    let answer = (): void => undefined;
    for (const [name, part] of [['assign', 'change-service'], ['remove', 'remove-waiting']] as const) {
      const wrapper = make();
      actions[name].mockImplementationOnce(() => new Promise<void>((resolve) => (answer = resolve)));
      await click(wrapper, part);
      await submit(wrapper);
      await wrapper.get('dialog[open] [data-part="cancel"]').trigger('click');
      await click(wrapper, 'add-services');
      await wrapper.get('dialog[open] textarea').setValue('reports-api');
      answer();
      await flushPromises();
      expect((wrapper.get('dialog[open] textarea').element as HTMLTextAreaElement).value).toBe('reports-api');
      wrapper.unmount();
    }
  });

  it.each([['one that waits', 'remove-waiting', 's2', 'legacy-sync'], ['an assigned one', 'change-service', 's1', 'ibuilder-auth']])('asks before it removes %s', async (_, part, id, name) => {
    const wrapper = make();
    await click(wrapper, part);
    if (part === 'change-service') await click(wrapper, 'remove-service');
    expect(wrapper.findAll('dialog[open]')).toHaveLength(1);
    expect(dialogText(wrapper)).toContain(`¿Quitar ${name}?`);
    expect(actions.remove).not.toHaveBeenCalled();
    await submit(wrapper);
    expect(actions.remove.mock.calls).toEqual([[id]]);
  });

  it('says how they arrive while there are none, and lets them be added before', () => {
    const wrapper = make({ services: [] });
    expect(wrapper.text()).toContain(copy.empty.title);
    expect(wrapper.text()).toContain(copy.empty.text);
    expect(wrapper.find('[data-part="add-services"]').exists()).toBe(true);
    expect(wrapper.find('table').exists()).toBe(false);
  });

  it('sends to the components first while the organization has none', () => {
    const wrapper = make({ catalog: { ...catalog, groups: [] }, services: [legacy] });
    expect(wrapper.get('[data-part="no-components"]').text()).toContain(copy.noComponents.title);
    expect(wrapper.get('[data-part="no-components"] a').attributes('href')).toBe('/shirase/components');
    expect(waiting(wrapper)).toHaveLength(1);
    expect(wrapper.find('[data-part="add-services"], [data-part="multi-select-trigger"]').exists()).toBe(false);
  });
});
