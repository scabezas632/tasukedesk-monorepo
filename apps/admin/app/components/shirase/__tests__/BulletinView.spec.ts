// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { Bulletin, ServiceCatalog } from '@tasuke/sdk';
import type { BulletinOutcome, SubmitBulletin } from '../../../composables/useBulletins';
import AffectedDialog from '../AffectedDialog.vue';
import BulletinView from '../BulletinView.vue';
import { alertsDetail, bulletin, catalog, companies, draft, generalPage, maintenanceBulletin, norte, preparedBulletin, publicCatalog, statusPage, suggestion, sur } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';
import { toasts } from '../../../utils/toasts';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const NOW = Date.parse('2026-12-26T10:55:00.000Z');

function make(options: { bulletin?: Bulletin; catalog?: ServiceCatalog; publishes?: boolean; outcome?: BulletinOutcome; theirs?: Bulletin; focusComposer?: boolean } = {}) {
  const submit = vi.fn<SubmitBulletin>(async () => {
    const outcome = options.outcome ?? { ok: true, version: 4 };
    if (!outcome.ok) await wrapper.setProps({ bulletin: options.theirs ?? bulletin({ version: 8 }) });
    return outcome;
  });
  const wrapper = mount(BulletinView, {
    props: { bulletin: options.bulletin ?? bulletin(), catalog: options.catalog ?? catalog, publishes: options.publishes ?? true, submit, now: NOW, focusComposer: options.focusComposer ?? false } as never,
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });
  return { wrapper, submit };
}
type W = ReturnType<typeof make>['wrapper'];
beforeAll(() => setDisplayTimeZone('UTC'));
beforeEach(() => {
  vi.stubGlobal('useApi', () => () => Promise.resolve({ items: companies }));
  // The card of the linked tickets asks for them only for who has a role in Desk: here nobody does.
  vi.stubGlobal('useWorkspace', () => ({ agent: ref(undefined), productList: ref([]) }));
});
afterEach(() => {
  document.body.innerHTML = '';
});

const message = (wrapper: W) => wrapper.get('[data-part="composer"] textarea');
const click = async (wrapper: W, part: string) => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('a published incident', () => {
  it('lists the updates newest first, marking the edited ones, with its components and where it is seen', () => {
    const { wrapper } = make();
    const updates = wrapper.findAll('[data-part="update"]').map((row) => row.text());
    expect(updates[0]).toContain('Identificado10:00, Grace Hopper');
    expect(updates[1]).toContain('Editada');
    expect(wrapper.get('[data-part="side-components"]').text()).toContain('Ingreso');
    expect(wrapper.get('[data-part="side-seen"]').text()).toContain('Widget iBuilder');
    expect(wrapper.get('[data-part="side-seen"]').text()).not.toContain('Widget Agilice');
    expect(wrapper.get('[data-part="side-seen"]').text()).toContain('Todas las empresas');
    expect(wrapper.get('[data-part="composer"]').text()).toContain('Lo ve el Widget iBuilder, todas las empresas.');
  });

  it('publishes an update with the stage chosen and clears the composer', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('input[type="radio"][value="MONITORING"]').setValue();
    await message(wrapper).setValue('Ya se puede ingresar.');
    await click(wrapper, 'publish-update');
    expect(submit).toHaveBeenCalledWith({ kind: 'post', id: 'b1', body: { expectedVersion: 3, stage: 'MONITORING', text: 'Ya se puede ingresar.' } });
    expect((message(wrapper).element as HTMLTextAreaElement).value).toBe('');
  });

  it('says in the button that «Resuelto» closes the incident', async () => {
    const { wrapper } = make();
    expect(wrapper.get('[data-part="publish-update"]').text()).toBe('Publicar');
    await wrapper.get('input[type="radio"][value="RESOLVED"]').setValue();
    expect(wrapper.get('[data-part="publish-update"]').text()).toBe('Publicar y cerrar el incidente');
  });

  it('asks for a message, and keeps it when somebody else got there first', async () => {
    const { wrapper, submit } = make({ outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' } });
    await click(wrapper, 'publish-update');
    expect(submit).not.toHaveBeenCalled();
    await message(wrapper).setValue('Mi texto');
    await click(wrapper, 'publish-update');
    expect((message(wrapper).element as HTMLTextAreaElement).value).toBe('Mi texto');
    expect(wrapper.text()).toContain('Otra persona cambió este comunicado');
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('focuses the composer when the address asks for it, and a poll never writes over it', async () => {
    const { wrapper } = make({ focusComposer: true });
    await flushPromises();
    expect(document.activeElement).toBe(message(wrapper).element);
    await message(wrapper).setValue('A medias');
    await wrapper.setProps({ bulletin: bulletin({ version: 5 }) });
    expect((message(wrapper).element as HTMLTextAreaElement).value).toBe('A medias');
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([true]);
  });

  it('corrects an update in place with the version it had when it was opened', async () => {
    const { wrapper, submit } = make();
    await wrapper.findAll('[data-part="correct"]')[0]!.trigger('click');
    await wrapper.setProps({ bulletin: bulletin({ version: 6 }) });
    await wrapper.get('[data-part="correction"] textarea').setValue('Encontramos la causa: un cambio.');
    await click(wrapper, 'save-correction');
    expect(submit).toHaveBeenCalledWith({ kind: 'correct', id: 'b1', updateId: 'u2', body: { expectedVersion: 3, text: 'Encontramos la causa: un cambio.' } });
    expect(wrapper.find('[data-part="correction"]').exists()).toBe(false);
  });

  it('changes the title and the components in a dialog', async () => {
    const { wrapper, submit } = make();
    await click(wrapper, 'change');
    await wrapper.get('[data-part="change-title"] input').setValue('Nuevo título');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'change', id: 'b1', body: { expectedVersion: 3, kind: 'INCIDENT', title: 'Nuevo título', components: [{ componentId: 'c1', impact: 'DOWN' }], audience: { kind: 'ALL' } } });
  });

  it('says what a text reads now when somebody else corrected it first', async () => {
    const [first, last] = bulletin().updates;
    const theirs = bulletin({ version: 8, updates: [first!, { ...last!, text: 'Era el servicio de ingreso.' }] });
    const { wrapper } = make({ outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' }, theirs });
    await wrapper.findAll('[data-part="correct"]')[0]!.trigger('click');
    await wrapper.get('[data-part="correction"] textarea').setValue('Mi corrección.');
    await click(wrapper, 'save-correction');
    expect((wrapper.get('[data-part="correction"] textarea').element as HTMLTextAreaElement).value).toBe('Mi corrección.');
    expect(wrapper.get('[data-part="correction"]').text()).toContain('Ahora dice: «Era el servicio de ingreso.»');
  });

  it.each([
    ['shows the title as the other person left it', 'Lo que puso otra persona', 'Lo que puso otra persona'],
    ['keeps the title typed when the other change was not about it', bulletin().title, 'Nuevo título'],
  ])('in the dialog, after somebody else got there first, %s', async (_, theirTitle, expected) => {
    const { wrapper, submit } = make({ outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' }, theirs: bulletin({ version: 8, title: theirTitle }) });
    await click(wrapper, 'change');
    const field = wrapper.get('[data-part="change-title"] input');
    await field.setValue('Nuevo título');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect((field.element as HTMLInputElement).value).toBe(expected);
    expect(wrapper.get('dialog').text()).toContain('Otra persona cambió este comunicado');
    await wrapper.get('dialog form').trigger('submit');
    expect((submit.mock.calls[1]![0] as { body: { expectedVersion: number } }).body.expectedVersion).toBe(8);
  });

  it('takes no more updates once resolved, and its texts can still be corrected', () => {
    const resolved = bulletin({ stage: 'RESOLVED', closedAt: '2026-12-26T10:30:00.000Z' });
    const { wrapper } = make({ bulletin: resolved });
    expect(wrapper.find('[data-part="composer"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="correct"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('no recibe más actualizaciones');
  });

  it('lets the title of a resolved one be corrected, sending its components as they were', async () => {
    const resolved = bulletin({ stage: 'RESOLVED', closedAt: '2026-12-26T10:30:00.000Z' });
    const { wrapper, submit } = make({ bulletin: resolved });
    expect(wrapper.get('[data-part="change"]').text()).toBe('Corregir el título');
    await click(wrapper, 'change');
    const dialog = wrapper.get('dialog');
    expect(dialog.find('[data-part="add-component"]').exists()).toBe(false);
    expect(dialog.find('input[type="radio"]').exists()).toBe(false);
    expect(dialog.get('[data-part="fixed-components"]').text()).toContain('Ingreso');
    await dialog.get('[data-part="change-title"] input').setValue('Título corregido');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'change', id: 'b1', body: { expectedVersion: 3, kind: 'INCIDENT', title: 'Título corregido', components: [{ componentId: 'c1', impact: 'DOWN' }], audience: { kind: 'ALL' } } });
  });

  it('is read without actions by who cannot publish, a draft included', () => {
    const { wrapper } = make({ publishes: false });
    expect(wrapper.find('[data-part="composer"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="correct"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="change"]').exists()).toBe(false);
    const unpublished = make({ publishes: false, bulletin: draft() }).wrapper;
    expect(unpublished.text()).toContain('Borrador sin publicar.');
    expect(unpublished.text()).toContain('Estamos mirando.');
  });
});

const seen = (wrapper: W) => wrapper.get('[data-part="side-seen"]');
const composer = (wrapper: W) => wrapper.get('[data-part="composer"]');
const bodyOf = (submit: ReturnType<typeof make>['submit']) => (submit.mock.calls[0]![0] as { body: Record<string, unknown> }).body;
const saveDialog = async (wrapper: W) => {
  await wrapper.get('dialog form').trigger('submit');
  await flushPromises();
};

describe('a draft that an alert left', () => {
  it('says its alerts to who only reads it, also once it was discarded', async () => {
    for (const over of [{}, { discarded: { at: '2026-12-26T10:00:00.000Z', by: null, into: null } }]) {
      const { wrapper } = make({ bulletin: preparedBulletin(over), publishes: false });
      expect(wrapper.get('[data-part="draft-alerts"] p').text()).toBe('New Relic avisó a las 09:12. Las 2 alertas siguen activas.');
      await click(wrapper, 'see-alerts');
      expect(wrapper.findAll('dialog[open] [data-part="alert-row"]')).toHaveLength(2);
    }
  });
});

describe('the alerts of a published incident', () => {
  const [second, first] = alertsDetail().latest;
  const latest = [{ ...second!, recoveredAt: '2026-12-26T10:45:00.000Z' }, { ...first!, recoveredAt: '2026-12-26T10:42:00.000Z' }];
  const recovered = alertsDetail({ active: 0, recoveredAt: '2026-12-26T10:45:00.000Z', latest });
  const notice = (over: Partial<Bulletin>, publishes = true) => make({ bulletin: bulletin(over), publishes }).wrapper.find('[data-part="recovered"]');

  it('suggest to watch it once all of them recovered: the button picks the stage and leaves the message to be written', async () => {
    const { wrapper, submit } = make({ bulletin: bulletin({ alerts: recovered }) });
    const said = wrapper.get('[data-part="recovered"]');
    expect(said.text()).toContain('Las 2 alertas se recuperaron, la última a las 10:45');
    expect(said.text()).toContain('¿Ya funciona para el cliente? Cuéntaselo y míralo un rato antes de cerrar.');
    expect(wrapper.get('[data-part="watch"]').text()).toBe('Pasar a «En observación»');
    await click(wrapper, 'watch');
    expect((wrapper.get('input[type="radio"][value="MONITORING"]').element as HTMLInputElement).checked).toBe(true);
    expect(document.activeElement).toBe(message(wrapper).element);
    expect(submit).not.toHaveBeenCalled();
    await message(wrapper).setValue('Ya funciona.');
    await click(wrapper, 'publish-update');
    expect(submit).toHaveBeenCalledWith({ kind: 'post', id: 'b1', body: { expectedVersion: 3, stage: 'MONITORING', text: 'Ya funciona.' } });
  });

  it('say it of a single one, with its day when it was not today', () => {
    expect(notice({ alerts: alertsDetail({ total: 1, active: 0, recoveredAt: '2026-12-25T22:05:00.000Z' }) }).text()).toContain('La alerta se recuperó ayer a las 22:05');
  });

  it('suggest nothing while one is active, once it is being watched or closed, nor to who does not publish', () => {
    expect(notice({ alerts: alertsDetail({ active: 1 }) }).exists()).toBe(false);
    expect(notice({ alerts: null }).exists()).toBe(false);
    expect(notice({ alerts: recovered, stage: 'MONITORING' }).exists()).toBe(false);
    expect(notice({ alerts: recovered, stage: 'RESOLVED', closedAt: '2026-12-26T10:50:00.000Z' }).exists()).toBe(false);
    expect(notice({ alerts: recovered }, false).exists()).toBe(false);
  });

  it('are at its side for the whole team, each with its services, when it was active and whether it still is', () => {
    const { wrapper } = make({ bulletin: bulletin({ alerts: alertsDetail({ active: 1, latest: [second!, latest[1]!] }) }), publishes: false });
    const side = wrapper.get('[data-part="side-alerts"]');
    expect(side.get('h2').text()).toBe('Alertas de New Relic');
    expect(side.findAll('[data-part="side-alert"]').map((row) => row.text())).toEqual(['ibuilder-authonsite-gatewayDesde las 09:15Activa', 'ibuilder-auth09:12 a 10:42Recuperada']);
    expect(side.get('[data-part="see-alerts"]').text()).toBe('Ver alertas');
    expect(make().wrapper.find('[data-part="side-alerts"]').exists()).toBe(false);
  });

  it('say the days of what was not today', () => {
    const over = { firstFiredAt: '2026-12-25T22:05:00.000Z' };
    const rows = [over, { ...over, recoveredAt: '2026-12-25T23:10:00.000Z' }, { ...over, recoveredAt: '2026-12-26T01:10:00.000Z' }].map((alert, index) => ({ ...first!, ...alert, id: `al${index}` }));
    const { wrapper } = make({ bulletin: bulletin({ alerts: alertsDetail({ latest: rows, total: 3 }) }) });
    expect(wrapper.findAll('[data-part="side-alert"] [data-part="span"]').map((words) => words.text())).toEqual(['Desde el 25 dic 2026, 22:05', '25 dic 2026, 22:05 a 23:10', '25 dic 2026, 22:05 a 01:10']);
  });

  it('are a few there and whole in a dialog, which gives what finds one in its tool', async () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ ...first!, id: `al${index}`, identifier: `id-${index}`, services: { names: ['ibuilder-auth'], more: 2 } }));
    const { wrapper } = make({ bulletin: bulletin({ alerts: alertsDetail({ sources: ['New Relic', 'Grafana'], latest: many, total: 8, active: 8 }) }) });
    const side = wrapper.get('[data-part="side-alerts"]');
    expect(side.get('h2').text()).toBe('Alertas de New Relic y Grafana');
    expect(side.findAll('[data-part="side-alert"]')).toHaveLength(5);
    expect(side.get('[data-part="side-alert"]').text()).toContain('y 2 más');
    expect(side.get('[data-part="see-alerts"]').text()).toBe('Ver las 8');
    await click(wrapper, 'see-alerts');
    expect(wrapper.get('dialog[open] h2').text()).toBe('Alertas de New Relic y Grafana');
    expect(wrapper.findAll('dialog[open] [data-part="alert-row"]')).toHaveLength(8);
    expect(wrapper.get('dialog[open]').text()).toContain('id-7');
  });

  it('name no tool once its connection is gone', () => {
    const { wrapper } = make({ bulletin: bulletin({ alerts: alertsDetail({ sources: [] }) }) });
    expect(wrapper.get('[data-part="side-alerts"] h2').text()).toBe('Alertas');
  });
});

describe('the components that an alert suggests for a published incident', () => {
  const suggesting = (over: Partial<Bulletin> = {}) => bulletin({ alerts: alertsDetail({ suggestions: [suggestion()] }), ...over });
  const suggested = (wrapper: W) => wrapper.findAll('[data-part="side-components"] [data-part="suggested-component"]');
  const added = (wrapper: W) => wrapper.findAll('dialog[open] [data-part="chosen-component"]')[1]!;
  const choice = (wrapper: W) => added(wrapper).findAll('input[type="radio"]')[0]!.element;

  it('are among its components, each with what brought it and since when, for the whole team', () => {
    const { wrapper } = make({ bulletin: suggesting() });
    const row = suggested(wrapper)[0]!;
    expect(row.text()).toContain('iBuilder · App Onsite');
    expect(row.text()).toContain('Por onsite-gateway, 09:52');
    expect(row.get('[data-part="alert-tag"]').text()).toBe('Activa');
    expect(row.findAll('button').map((button) => [button.text(), button.attributes('aria-label')])).toEqual([['Agregar', 'Agregar iBuilder · App Onsite'], ['Ignorar', 'Ignorar iBuilder · App Onsite']]);
    const read = suggested(make({ bulletin: suggesting(), publishes: false }).wrapper)[0]!;
    expect(read.text()).toContain('iBuilder · App Onsite');
    expect(read.findAll('button')).toHaveLength(0);
  });

  it('are added in the dialog of any other change, which asks for the impact that the alert does not know', async () => {
    const { wrapper, submit } = make({ bulletin: suggesting() });
    await click(wrapper, 'add-suggested');
    expect(added(wrapper).text()).toContain('iBuilder · App Onsite');
    expect(document.activeElement).toBe(choice(wrapper));
    expect(added(wrapper).get('fieldset').attributes('data-invalid')).toBeUndefined();
    (document.activeElement as HTMLElement).blur();
    await saveDialog(wrapper);
    expect(submit).not.toHaveBeenCalled();
    expect(added(wrapper).get('fieldset').attributes('data-invalid')).toBe('true');
    expect(document.activeElement).toBe(choice(wrapper));
    await added(wrapper).get('input[value="DEGRADED"]').setValue();
    await saveDialog(wrapper);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(bodyOf(submit)).toMatchObject({ expectedVersion: 3, components: [{ componentId: 'c1', impact: 'DOWN' }, { componentId: 'c2', impact: 'DEGRADED' }] });
  });

  it('leave the focus on the components once added, since the one that had it is gone', async () => {
    const { wrapper, submit } = make({ bulletin: suggesting() });
    submit.mockImplementation(async () => {
      await wrapper.setProps({ bulletin: bulletin({ version: 4, alerts: alertsDetail() }) });
      return { ok: true, version: 4 };
    });
    await click(wrapper, 'add-suggested');
    await added(wrapper).get('input[value="DOWN"]').setValue();
    await saveDialog(wrapper);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(document.activeElement).toBe(wrapper.get('[data-part="side-components"] h2').element);
  });

  it('are not added by closing the dialog, nor by the next change', async () => {
    const { wrapper } = make({ bulletin: suggesting() });
    await click(wrapper, 'add-suggested');
    await wrapper.get('dialog[open] [data-part="cancel"]').trigger('click');
    await flushPromises();
    expect(suggested(wrapper)).toHaveLength(1);
    await click(wrapper, 'change');
    expect(wrapper.findAll('dialog[open] [data-part="chosen-component"]')).toHaveLength(1);
  });

  it('stay in the dialog when somebody else changed the incident first', async () => {
    const theirs = suggesting({ version: 8, title: 'Lo que puso otra persona' });
    const { wrapper, submit } = make({ bulletin: suggesting(), outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' }, theirs });
    await click(wrapper, 'add-suggested');
    await added(wrapper).get('input[value="DOWN"]').setValue();
    await saveDialog(wrapper);
    expect((wrapper.get('[data-part="change-title"] input').element as HTMLInputElement).value).toBe('Lo que puso otra persona');
    expect(added(wrapper).text()).toContain('iBuilder · App Onsite');
    await added(wrapper).get('input[value="DOWN"]').setValue();
    await saveDialog(wrapper);
    expect(submit.mock.calls[1]![0]).toMatchObject({ body: { expectedVersion: 8, components: [{ componentId: 'c1' }, { componentId: 'c2', impact: 'DOWN' }] } });
  });

  it('are ignored for good, and the focus stays among the components', async () => {
    const { wrapper, submit } = make({ bulletin: suggesting() });
    submit.mockImplementation(async () => {
      await wrapper.setProps({ bulletin: bulletin({ alerts: alertsDetail() }) });
      return { ok: true };
    });
    await click(wrapper, 'ignore-suggested');
    expect(submit).toHaveBeenCalledExactlyOnceWith({ kind: 'ignore', id: 'b1', componentId: 'c2' });
    expect(suggested(wrapper)).toHaveLength(0);
    expect(document.activeElement).toBe(wrapper.get('[data-part="side-components"] h2').element);
  });

  it('say why one could not be ignored, and stay there', async () => {
    toasts.value = [];
    const { wrapper } = make({ bulletin: suggesting(), outcome: { ok: false, code: 'BULLETIN_CLOSED' }, theirs: suggesting() });
    await click(wrapper, 'ignore-suggested');
    expect(suggested(wrapper)).toHaveLength(1);
    expect(toasts.value.map(({ kind, message: said }) => [kind, said])).toEqual([['error', expect.stringContaining('cerrado')]]);
  });

  it('wait for the catalog that names them', () => {
    expect(suggested(make({ bulletin: suggesting({ alerts: alertsDetail({ suggestions: [suggestion({ componentId: 'new' })] }) }) }).wrapper)).toHaveLength(0);
  });
});

describe('a published maintenance', () => {
  const stages = (...of: ('SCHEDULED' | 'IN_PROGRESS' | 'FINISHED')[]) => of.map((stage, index) => ({ ...maintenanceBulletin().updates[0]!, id: `u${index}`, stage }));
  const waiting = { startsAt: '2027-01-02T22:00:00.000Z', endsAt: '2027-01-02T23:30:00.000Z', visibleFrom: '2027-01-01T00:00:00.000Z' };
  /** Over by its own hours, and still «Programada». */
  const over = { startsAt: '2026-12-26T06:00:00.000Z', endsAt: '2026-12-26T08:00:00.000Z', visibleFrom: null };

  it('says when it is and how long it lasts, with no impact beside its components', () => {
    const { wrapper } = make({ bulletin: maintenanceBulletin() });
    expect(wrapper.get('header').text()).toContain('Mantención, sábado 2 de enero, 22:00 a 23:30');
    expect(wrapper.get('[data-part="side-when"]').text()).toContain('Sábado 2 de enero, 22:00 a 23:30Dura 1 h 30 min, hora de UTC.');
    expect(wrapper.get('[data-part="side-components"]').text()).not.toContain('Con problemas');
    expect(make().wrapper.find('[data-part="side-when"]').exists()).toBe(false);
  });

  it('closes with «Terminada», which the button says', async () => {
    const { wrapper, submit } = make({ bulletin: maintenanceBulletin() });
    await wrapper.get('input[type="radio"][value="FINISHED"]').setValue();
    expect(wrapper.get('[data-part="publish-update"]').text()).toBe('Publicar y cerrar la mantención');
    await message(wrapper).setValue('Terminamos.');
    await click(wrapper, 'publish-update');
    expect(bodyOf(submit)).toEqual({ expectedVersion: 3, stage: 'FINISHED', text: 'Terminamos.' });
    const { wrapper: finished } = make({ bulletin: maintenanceBulletin({ stage: 'FINISHED', closedAt: '2026-12-26T10:30:00.000Z', updates: stages('SCHEDULED', 'FINISHED') }) });
    expect(finished.text()).toContain('La mantención terminó: no recibe más actualizaciones.');
    expect(finished.find('[data-part="change-when"]').exists()).toBe(false);
  });

  it.each([
    ['its start', 'SCHEDULED' as const, '2026-12-26T10:30:00.000Z', '2026-12-26T12:00:00.000Z', 'La hora de inicio ya pasó.'],
    ['its end', 'IN_PROGRESS' as const, '2026-12-26T09:00:00.000Z', '2026-12-26T10:30:00.000Z', 'La hora de fin ya pasó.'],
  ])('tells who publishes that %s has passed, and changes no stage by itself', (_, stage, startsAt, endsAt, words) => {
    const late = maintenanceBulletin({ stage, schedule: { startsAt, endsAt, visibleFrom: null }, updates: stages(stage) });
    const { wrapper } = make({ bulletin: late });
    expect(wrapper.get('[data-part="late"]').text()).toContain(words);
    expect((wrapper.get(`input[type="radio"][value="${stage}"]`).element as HTMLInputElement).checked).toBe(true);
    expect(make({ bulletin: late, publishes: false }).wrapper.find('[data-part="late"]').exists()).toBe(false);
    expect(make({ bulletin: maintenanceBulletin() }).wrapper.find('[data-part="late"]').exists()).toBe(false);
  });

  it('says from which day its customers see it while they do not, and what each stage does to that', async () => {
    const { wrapper } = make({ bulletin: maintenanceBulletin({ schedule: waiting }) });
    expect(seen(wrapper).text()).toContain('Los clientes lo ven desde el viernes 1 de enero.');
    expect(composer(wrapper).text()).toContain('Los clientes lo ven desde el viernes 1 de enero.');
    await wrapper.get('input[type="radio"][value="IN_PROGRESS"]').setValue();
    expect(composer(wrapper).text()).toContain('Lo ve el Widget Agilice, todas las empresas.');
    await wrapper.get('input[type="radio"][value="FINISHED"]').setValue();
    expect(composer(wrapper).text()).toContain('Ningún cliente la verá: se cierra antes del día en que la verían.');
  });

  it('says that day of what only a public page tells, and of nothing that nobody sees', () => {
    const from = 'Los clientes lo ven desde el viernes 1 de enero.';
    const only = seen(make({ bulletin: maintenanceBulletin({ schedule: waiting, widgets: [], statusPages: [statusPage()] }) }).wrapper);
    expect(only.text()).toContain('Página de estado de iBuilder');
    expect(only.text()).toContain(from);
    const nowhere = seen(make({ bulletin: maintenanceBulletin({ schedule: waiting, widgets: [] }) }).wrapper);
    expect(nowhere.text()).toContain('En ningún widget.');
    expect(nowhere.text()).not.toContain(from);
  });

  it('is seen before that day once it is in progress, and never when it closed before it', () => {
    expect(seen(make({ bulletin: maintenanceBulletin({ stage: 'IN_PROGRESS', schedule: waiting, updates: stages('SCHEDULED', 'IN_PROGRESS') }) }).wrapper).text()).not.toContain('desde el');
    const off = maintenanceBulletin({ stage: 'FINISHED', closedAt: '2026-12-26T10:30:00.000Z', schedule: waiting, updates: stages('SCHEDULED', 'FINISHED') });
    expect(seen(make({ bulletin: off }).wrapper).text()).toContain('Ningún cliente la vio');
  });

  it('changes when it is in the same dialog, asking for every hour', async () => {
    const { wrapper, submit } = make({ bulletin: maintenanceBulletin() });
    await click(wrapper, 'change-when');
    const dialog = wrapper.get('dialog');
    expect(dialog.text()).toContain('Desde que se publicó');
    expect(dialog.text()).toContain('le recordamos a quien la publicó pasarla a «En curso».');
    expect(dialog.find('input[value="DOWN"]').exists()).toBe(false);
    await dialog.get('[data-part="window-to"] input').setValue('');
    await saveDialog(wrapper);
    expect(submit).not.toHaveBeenCalled();
    expect(dialog.get('[data-part="window-to"]').text()).toContain('Escribe la hora.');
    await dialog.get('[data-part="window-to"] input').setValue('23:45');
    await saveDialog(wrapper);
    expect(bodyOf(submit)).toEqual({
      expectedVersion: 3,
      kind: 'MAINTENANCE',
      title: 'Mantención de documentos',
      components: [{ componentId: 'c3' }],
      audience: { kind: 'ALL' },
      schedule: { startsAt: '2027-01-02T22:00:00.000Z', endsAt: '2027-01-02T23:45:00.000Z', visibleFrom: null },
    });
  });

  it('reminds nobody of a start that already came', async () => {
    const begun = make({ bulletin: maintenanceBulletin({ stage: 'IN_PROGRESS', updates: stages('SCHEDULED', 'IN_PROGRESS') }) }).wrapper;
    await click(begun, 'change-when');
    expect(begun.find('[data-part="window-reminder"]').exists()).toBe(false);
    const late = make({ bulletin: maintenanceBulletin({ schedule: over }) }).wrapper;
    await click(late, 'change-when');
    expect(late.get('[data-part="window-reminder"]').text()).toContain('su hora de inicio ya pasó');
  });

  it('keeps an end that already came, and takes no other that did', async () => {
    const { wrapper, submit } = make({ bulletin: maintenanceBulletin({ schedule: over }) });
    await click(wrapper, 'change-when');
    await saveDialog(wrapper);
    expect(bodyOf(submit).schedule).toEqual(over);
    submit.mockClear();
    await click(wrapper, 'change-when');
    await wrapper.get('[data-part="window-to"] input').setValue('07:30');
    await saveDialog(wrapper);
    expect(submit).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="window-to"]').text()).toContain('Esa hora ya pasó.');
    await wrapper.get('[data-part="window-to"] input').setValue('23:00');
    await saveDialog(wrapper);
    expect(bodyOf(submit).schedule).toEqual({ ...over, endsAt: '2026-12-26T23:00:00.000Z' });
  });
});

describe('the dialog that changes a published one', () => {
  it('opens at what its button says: the hours, or who sees it', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    const { wrapper } = make({ bulletin: maintenanceBulletin({ companies: [norte] }) });
    await click(wrapper, 'change-when');
    expect(document.activeElement).toBe(wrapper.get('[data-part="window-day"] input').element);
    await click(wrapper, 'close');
    await click(wrapper, 'change-companies');
    expect(document.activeElement).toBe(wrapper.get('input[value="SOME"]').element);
    expect(scrolled.mock.contexts.map((element) => (element as HTMLElement).dataset.part)).toEqual(['change-window-field', 'change-companies-field']);
    scrolled.mockRestore();
  });
});

describe('a bulletin that public pages tell', () => {
  const lines = (wrapper: W) => seen(wrapper).findAll('li').map((line) => line.text());

  it('names them after the widgets, and says so beside the update that is being written', () => {
    const { wrapper } = make({ bulletin: bulletin({ statusPages: [statusPage(), statusPage({ groupId: 'g2', name: 'Agilice', componentIds: [], shown: false }), generalPage()] }) });
    expect(lines(wrapper)).toEqual(['Widget iBuilder', 'Página de estado de iBuilder', 'Página de estado general', 'Todas las empresas']);
    expect(composer(wrapper).text()).toContain('Lo ve el Widget iBuilder, todas las empresas. También se ve en la página de estado.');
  });

  it('is not one that nobody sees when no widget shows it', () => {
    const { wrapper } = make({ bulletin: bulletin({ widgets: [], statusPages: [statusPage()] }) });
    expect(lines(wrapper)).toEqual(['Página de estado de iBuilder', 'Todas las empresas']);
    expect(seen(wrapper).text()).not.toContain('En ningún widget.');
    expect(composer(wrapper).text()).toContain('Se ve solo en la página de estado.');
    const nowhere = make({ bulletin: bulletin({ widgets: [] }) }).wrapper;
    expect(seen(nowhere).text()).toContain('En ningún widget.');
    expect(composer(nowhere).text()).toContain('Ningún widget lo muestra.');
  });

  it('is told there from the same day', () => {
    const planned = maintenanceBulletin({ widgets: [], schedule: { startsAt: '2027-01-02T22:00:00.000Z', endsAt: '2027-01-02T23:30:00.000Z', visibleFrom: '2027-01-01T00:00:00.000Z' }, statusPages: [statusPage({ groupId: 'g2', name: 'Agilice', componentIds: ['c3'] })] });
    const { wrapper } = make({ bulletin: planned });
    for (const said of [seen(wrapper), composer(wrapper)]) expect(said.text()).toContain('Los clientes lo ven desde el viernes 1 de enero.');
  });
});

describe('a bulletin for some companies', () => {
  it('names them while they are few, and says how many they are in the composer', () => {
    const { wrapper } = make({ bulletin: bulletin({ companies: [norte, sur] }) });
    expect(seen(wrapper).text()).toContain('Solo Constructora Norte y Edificios Sur');
    expect(composer(wrapper).text()).toContain('Lo ve el Widget iBuilder, solo 2 empresas.');
  });

  it('says that a public page does not tell it', () => {
    const { wrapper } = make({ bulletin: bulletin({ companies: [norte], statusPages: [statusPage({ shown: false })] }) });
    for (const said of [seen(wrapper), composer(wrapper)]) expect(said.text().toLowerCase()).not.toContain('página de estado');
  });

  it('folds a long list under how many they are', () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ id: `x${index}`, name: `Empresa ${index}` }));
    const { wrapper } = make({ bulletin: bulletin({ companies: many }) });
    expect(seen(wrapper).get('summary').text()).toBe('Solo 12 empresas');
    expect(seen(wrapper).findAll('details li')).toHaveLength(12);
  });

  it('changes who sees it, and asks for one at least', async () => {
    const { wrapper, submit } = make({ bulletin: bulletin({ companies: [norte] }) });
    await click(wrapper, 'change-companies');
    const dialog = wrapper.get('dialog');
    await dialog.get('[data-part="company-remove"]').trigger('click');
    await saveDialog(wrapper);
    expect(submit).not.toHaveBeenCalled();
    expect(dialog.text()).toContain('Elige al menos una empresa');
    await dialog.get('input[type="radio"][value="ALL"]').setValue();
    await saveDialog(wrapper);
    expect(bodyOf(submit).audience).toEqual({ kind: 'ALL' });
  });

  it('warns who opens it to every company that a public page will tell it, unless one does already or none is on', async () => {
    const opened = async (over: Partial<Bulletin>, of: ServiceCatalog) => {
      const { wrapper } = make({ bulletin: bulletin(over), catalog: of });
      await click(wrapper, 'change-companies');
      const before = wrapper.find('[data-part="goes-public"]').exists();
      await wrapper.get('dialog input[type="radio"][value="ALL"]').setValue();
      const notice = wrapper.find('[data-part="goes-public"]');
      return { before, after: notice.exists() ? notice.text() : undefined };
    };
    const untold = { companies: [norte], statusPages: [statusPage({ shown: false })] };
    expect(await opened(untold, publicCatalog)).toEqual({ before: false, after: 'Con este cambio, cualquiera podrá leerlo en la página de estado, con todas sus actualizaciones.' });
    expect(await opened({ statusPages: [statusPage()] }, publicCatalog)).toEqual({ before: false, after: undefined });
    expect(await opened({ companies: [norte] }, catalog)).toEqual({ before: false, after: undefined });
  });

  it('keeps those of a closed one, with nothing to change them', () => {
    const { wrapper } = make({ bulletin: bulletin({ companies: [norte], stage: 'RESOLVED', closedAt: '2026-12-26T10:30:00.000Z' }) });
    expect(wrapper.find('[data-part="change-companies"]').exists()).toBe(false);
    expect(seen(wrapper).text()).toContain('Solo Constructora Norte');
  });
});

describe('who the incident affects', () => {
  const side = (over: Partial<Bulletin>) => make({ bulletin: bulletin(over) }).wrapper.find('[data-part="side-affected"]');
  const resolved = { stage: 'RESOLVED' as const, closedAt: '2026-12-26T10:30:00.000Z' };

  it('says first in the side how many said it, the number apart', () => {
    const { wrapper } = make({ bulletin: bulletin({ affectedCount: 23 }) });
    const first = wrapper.get('aside > section');
    expect(first.attributes('data-part')).toBe('side-affected');
    expect(first.get('h2').text()).toBe('A quiénes afecta');
    expect(first.get('strong').text()).toBe('23');
    expect(first.text()).toContain('23 personas dijeron «Me pasa lo mismo»');
    expect(side({ affectedCount: 1 }).text()).toContain('1 persona dijo «Me pasa lo mismo»');
  });

  it('speaks in the past once it is closed', () => {
    const closed = side({ ...resolved, affectedCount: 4 });
    expect(closed.get('h2').text()).toBe('A quiénes afectó');
    expect(closed.text()).toContain('4 personas dijeron «Me pasa lo mismo»');
  });

  it('says that nobody did, yet or at all', () => {
    expect(side({ affectedCount: 0 }).text()).toContain('Nadie dijo todavía «Me pasa lo mismo».');
    expect(side({ ...resolved, affectedCount: 0 }).text()).toContain('Nadie dijo «Me pasa lo mismo».');
  });

  it('is not there without a number', () => {
    expect(side({ affectedCount: null, linkedTicketCount: null }).exists()).toBe(false);
  });

  it('offers who they are only to whom the list says something, and reads it when asked', async () => {
    const api = vi.fn(() => Promise.resolve({ total: 1, others: 0, items: [{ contactId: 'c9', displayName: 'Ana Rojas', companyName: null, at: '2026-12-26T10:00:00.000Z' }], nextCursor: null }));
    vi.stubGlobal('useApi', () => api);
    expect(side({ affectedCount: 4 }).find('[data-part="see-affected"]').exists()).toBe(false);
    const { wrapper } = make({ bulletin: bulletin({ affectedCount: 4, canSeeAffected: true }) });
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="see-affected"]').text()).toBe('Ver quiénes');
    await click(wrapper, 'see-affected');
    expect(api).toHaveBeenCalledWith('/api/bulletins/b1/affected-contacts?limit=20');
    expect(wrapper.get('[data-part="affected-person"]').text()).toContain('Ana Rojas');
    await wrapper.getComponent(AffectedDialog).get('[data-part="close"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="affected-person"]').exists()).toBe(false);
  });
});

// 10A: «23 personas, 7 tickets», one line between writing and what was already said.
describe('who it affects, on a phone', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as MediaQueryList);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const card = async (over: Partial<Bulletin>, base = bulletin) => {
    const { wrapper } = make({ bulletin: base(over) });
    await flushPromises();
    return { wrapper, folded: wrapper.get('details[data-part="side-affected"]') };
  };

  it('is folded in one line with the numbers, between the composer and the updates', async () => {
    const { wrapper, folded } = await card({ affectedCount: 23, linkedTicketCount: 7 });
    expect(folded.attributes('open')).toBeUndefined();
    expect(folded.get('summary').text()).toBe('23 personas, 7 tickets');
    expect(folded.findAll('summary strong').map((figure) => figure.text())).toEqual(['23', '7']);
    expect(folded.text()).toMatch(/23 personas dijeron «Me pasa lo mismo»[\s\S]*7 tickets vinculados/);
    const order = wrapper.findAll('[data-part="composer"], [data-part="side-affected"], [data-part="update"], [data-part="side-components"]').map((part) => part.attributes('data-part'));
    expect(order).toEqual(['composer', 'side-affected', 'update', 'update', 'side-components']);
  });

  it.each([
    ['only of who said it', bulletin, { affectedCount: 1, linkedTicketCount: 0 }, '1 persona'],
    ['only of its tickets', bulletin, { affectedCount: 0, linkedTicketCount: 1 }, '1 ticket'],
    ['with nothing to count', bulletin, { affectedCount: 0, linkedTicketCount: 0 }, 'A quiénes afecta'],
    ['with nothing to count of a maintenance', maintenanceBulletin, { affectedCount: null, linkedTicketCount: 0 }, 'Tickets vinculados'],
  ])('says it %s', async (_, base, over, line) => {
    expect((await card(over, base)).folded.get('summary').text()).toBe(line);
  });
});

describe('the linked tickets on the page', () => {
  const side = (over: Partial<Bulletin>, base = bulletin) => make({ bulletin: base(over) }).wrapper.find('[data-part="side-affected"]');

  it('follows who said it in the card of an incident', () => {
    const card = side({ affectedCount: 23, linkedTicketCount: 7 });
    expect(card.get('h2').text()).toBe('A quiénes afecta');
    expect(card.text()).toMatch(/23 personas dijeron[\s\S]*7 tickets vinculados/);
  });

  it('is a card of its own for a maintenance', () => {
    const card = side({ affectedCount: null, linkedTicketCount: 2 }, maintenanceBulletin);
    expect(card.get('h2').text()).toBe('Tickets vinculados');
    expect(card.text()).toContain('2 tickets vinculados');
  });

  it('is not there in a draft', () => {
    expect(side({ affectedCount: null, linkedTicketCount: null, publishedAt: null, updates: [] }).exists()).toBe(false);
  });
});
