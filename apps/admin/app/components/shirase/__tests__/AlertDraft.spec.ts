// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bulletin } from '@tasuke/sdk';
import type { BulletinOutcome, SubmitBulletin } from '../../../composables/useBulletins';
import type { RememberServices } from '../../../composables/useServiceChoices';
import BulletinEditor from '../BulletinEditor.vue';
import { alertsDetail, catalog, draft, person, preparedBulletin, suggestion } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';

/** ADR-0173 §6: the editor of the draft that an alert left, or that an alert joined. */
const NOW = Date.parse('2026-12-26T09:22:00.000Z');
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
beforeAll(() => setDisplayTimeZone('UTC'));
beforeEach(() => vi.stubGlobal('useApi', () => () => Promise.resolve({ items: [] })));
afterEach(() => {
  document.body.innerHTML = '';
});

/** `answer` says what the API answers to each change, and what is read after it. */
function make({ bulletin = preparedBulletin(), publishes = true, answer }: { bulletin?: Bulletin; publishes?: boolean; answer?: (version: number) => { outcome: BulletinOutcome; read: Bulletin } } = {}) {
  let current = bulletin;
  const submit = vi.fn<SubmitBulletin>(async (action) => {
    const asked = 'body' in action ? (action.body as { expectedVersion: number }).expectedVersion : current.version;
    const { outcome, read } = answer?.(asked) ?? { outcome: { ok: true, version: current.version + 1 }, read: { ...current, version: current.version + 1 } };
    current = read;
    await wrapper.setProps({ bulletin: read });
    return outcome;
  });
  const remember = vi.fn<RememberServices>((services) => Promise.resolve(services.map(({ name }) => name)));
  const wrapper = mount(BulletinEditor, {
    props: { bulletin, catalog, publishes, agentName: 'Grace Hopper', submit, remember, now: NOW } as never,
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });
  /** What the page reads by itself meanwhile. */
  const reads = async (read: Bulletin): Promise<void> => {
    current = read;
    await wrapper.setProps({ bulletin: read });
  };
  return { wrapper, submit, remember, reads };
}
type W = ReturnType<typeof make>['wrapper'];

/** The body of each change that was asked. */
const sent = (submit: ReturnType<typeof make>['submit']) => submit.mock.calls.map(([action]) => (action as { body: { expectedVersion: number } }).body);
const value = (wrapper: W, part: 'title' | 'message'): string => (wrapper.get(`[data-part="${part}"] ${part === 'title' ? 'input' : 'textarea'}`).element as HTMLInputElement).value;
const click = async (wrapper: W, part: string) => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};
const rows = (wrapper: W) => wrapper.findAll('[data-part="chosen-component"]');
const impacts = (wrapper: W) => rows(wrapper).map((row) => row.findAll('input').filter((input) => (input.element as HTMLInputElement).checked).map((input) => input.attributes('value')));
const chooseAll = async (wrapper: W, impact = 'DOWN') => {
  for (const row of rows(wrapper)) await row.get(`input[value="${impact}"]`).setValue();
};
const notice = (wrapper: W) => wrapper.find('[data-part="notice"]');

describe('the draft that an alert left', () => {
  it('comes written, and asks for the one thing that the alert does not know', async () => {
    const { wrapper, submit } = make();
    expect(wrapper.text()).not.toContain('¿Qué quieres avisar?');
    expect([value(wrapper, 'title'), value(wrapper, 'message')]).toEqual([preparedBulletin().title, preparedBulletin().draftText]);
    expect(impacts(wrapper)).toEqual([[], []]);
    expect(wrapper.get('[data-part="choose-impact"]').text()).toBe('Elige «Con problemas» o «Caído» en cada uno: la alerta no lo sabe.');
    await rows(wrapper)[0]!.get('input[value="DOWN"]').setValue();
    await click(wrapper, 'review');
    expect(submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(rows(wrapper)[1]!.get('input[value="DEGRADED"]').element);
    await rows(wrapper)[1]!.get('input[value="DEGRADED"]').setValue();
    expect(wrapper.find('[data-part="choose-impact"]').exists()).toBe(false);
    await click(wrapper, 'review');
    expect(submit).toHaveBeenCalledWith({ kind: 'draft', id: 'd2', body: expect.objectContaining({ expectedVersion: 1, components: [{ componentId: 'c1', impact: 'DOWN' }, { componentId: 'c2', impact: 'DEGRADED' }] }) as never });
    expect(wrapper.find('[data-part="publish-dialog"]').exists()).toBe(true);
  });

  it('may be saved as it is, without its impact nor its title', async () => {
    const { wrapper, submit } = make({ bulletin: preparedBulletin({ title: '', draftText: '', components: [], alerts: alertsDetail({ services: [] }) }) });
    await click(wrapper, 'save');
    expect(submit).toHaveBeenCalledWith({ kind: 'draft', id: 'd2', body: expect.objectContaining({ title: '', text: '', components: [] }) as never });
    await click(wrapper, 'review');
    expect(submit).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('Escribe un título.');
  });

  it('says which services brought each component', () => {
    const { wrapper } = make({ bulletin: preparedBulletin({ alerts: alertsDetail({ services: [...alertsDetail().services, { id: 's3', name: 'login-web', componentIds: ['c1'], since: '2026-12-26T09:16:00.000Z' }] }) }) });
    expect(rows(wrapper).map((row) => row.get('[data-part="brought-by"]').text())).toEqual(['Por ibuilder-auth y login-web', 'Por onsite-gateway']);
  });

  it('follows its alerts while nobody typed anything, and says that it changed', async () => {
    const { wrapper, submit, reads } = make({ bulletin: preparedBulletin({ title: 'Problemas en Ingreso', components: preparedBulletin().components.slice(0, 1) }) });
    expect(notice(wrapper).exists()).toBe(false);
    await reads(preparedBulletin({ version: 2 }));
    expect(value(wrapper, 'title')).toBe('Problemas en Ingreso y App Onsite');
    expect(rows(wrapper)).toHaveLength(2);
    expect(wrapper.get('[data-part="renewed"]').text()).toContain('El borrador cambió mientras lo mirabas');
    await chooseAll(wrapper);
    expect(wrapper.find('[data-part="renewed"]').exists()).toBe(false);
    await click(wrapper, 'save');
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ expectedVersion: 2 }) as never }));
  });

  it('keeps what was typed when another alert comes, and saves over it only when asked again', async () => {
    const newer = preparedBulletin({ version: 2, title: 'Problemas en Ingreso, App Onsite y Documentos' });
    const { wrapper, submit, reads } = make({ answer: (version) => (version === 1 ? { outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' }, read: newer } : { outcome: { ok: true, version: 3 }, read: { ...newer, version: 3 } }) });
    await chooseAll(wrapper);
    await reads(newer);
    expect(impacts(wrapper)).toEqual([['DOWN'], ['DOWN']]);
    await click(wrapper, 'save');
    expect(notice(wrapper).text()).toContain('Este borrador cambió mientras escribías: otra persona lo guardó o llegó otra alerta. Si guardas, queda lo tuyo.');
    await click(wrapper, 'save');
    expect(sent(submit).map(({ expectedVersion }) => expectedVersion)).toEqual([1, 2]);
    expect(notice(wrapper).exists()).toBe(false);
  });

  it('does not offer to publish over what came while it was being saved', async () => {
    const newer = preparedBulletin({ version: 3, title: 'Problemas en Ingreso, App Onsite y Documentos' });
    let typed = '';
    const { wrapper, submit } = make({
      answer: () => {
        if (typed !== '') void wrapper.get('[data-part="title"] input').setValue(typed);
        return { outcome: { ok: true, version: 2 }, read: newer };
      },
    });
    await chooseAll(wrapper);
    typed = 'Mi título';
    await click(wrapper, 'review');
    expect(wrapper.find('[data-part="publish-dialog"]').exists()).toBe(false);
    expect([value(wrapper, 'title'), notice(wrapper).text()]).toEqual(['Mi título', expect.stringContaining('Este borrador cambió mientras escribías')]);
    typed = '';
    await click(wrapper, 'save');
    expect(sent(submit).map(({ expectedVersion }) => expectedVersion)).toEqual([1, 3]);
  });

  it('gives what is new to who prefers it', async () => {
    const newer = preparedBulletin({ version: 2, title: 'Problemas en Ingreso, App Onsite y Documentos' });
    const { wrapper } = make({ answer: () => ({ outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' }, read: newer }) });
    await chooseAll(wrapper);
    await click(wrapper, 'save');
    expect(wrapper.get('[data-part="take-theirs"]').text()).toBe('Usar lo nuevo');
    await click(wrapper, 'take-theirs');
    expect(value(wrapper, 'title')).toBe('Problemas en Ingreso, App Onsite y Documentos');
    expect(notice(wrapper).exists()).toBe(false);
  });

  it('shows what is new, instead of a conflict, to who had typed nothing', async () => {
    const newer = preparedBulletin({ version: 2, title: 'Problemas en Ingreso, App Onsite y Documentos' });
    const { wrapper } = make({ answer: () => ({ outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' }, read: newer }) });
    await click(wrapper, 'save');
    expect(value(wrapper, 'title')).toBe('Problemas en Ingreso, App Onsite y Documentos');
    expect(notice(wrapper).exists()).toBe(false);
    expect(wrapper.find('[data-part="renewed"]').exists()).toBe(true);
  });

  it.each([
    ['published', { publishedAt: '2026-12-26T09:21:00.000Z' }, 'Este comunicado ya fue publicado', 'Ver comunicado'],
    ['discarded', { discarded: { at: '2026-12-26T09:21:00.000Z', by: null, into: null } }, 'Este borrador ya se descartó', 'Ver borrador'],
    ['joined', { discarded: { at: '2026-12-26T09:21:00.000Z', by: person, into: 'b7' } }, 'Este borrador se juntó con otro.', 'Ver el que quedó'],
  ])('says at once that somebody else %s it, and keeps what was typed', async (_, over, said, way) => {
    const { wrapper, reads } = make();
    await wrapper.get('[data-part="title"] input').setValue('Mi título');
    await reads(preparedBulletin({ version: 2, ...over }));
    expect(notice(wrapper).text()).toContain(said);
    expect(value(wrapper, 'title')).toBe('Mi título');
    expect(wrapper.get('[data-part="see-it"]').text()).toBe(way);
    await click(wrapper, 'see-it');
    expect(wrapper.emitted('show')).toHaveLength(1);
  });

  it('publishes the version that was reviewed, whatever is read while the dialog is open', async () => {
    const { wrapper, submit, reads } = make();
    await chooseAll(wrapper);
    await click(wrapper, 'review');
    await reads(preparedBulletin({ version: 9, title: 'Otro título' }));
    expect(wrapper.get('[data-part="publish-dialog"]').text()).toContain('Problemas en Ingreso y App Onsite');
    await click(wrapper, 'publish');
    expect(submit).toHaveBeenLastCalledWith({ kind: 'publish', id: 'd2', body: { expectedVersion: 2 } });
  });
});

describe('the alerts of a draft', () => {
  const line = (over: Partial<ReturnType<typeof alertsDetail>>) => make({ bulletin: preparedBulletin({ alerts: alertsDetail(over) }) }).wrapper.get('[data-part="draft-alerts"] p').text();

  it('say who sent them, since when, and how many are still active', () => {
    expect(line({})).toBe('New Relic avisó a las 09:12. Las 2 alertas siguen activas.');
    expect(line({ total: 1, active: 1 })).toBe('New Relic avisó a las 09:12. La alerta sigue activa.');
    expect(line({ sources: ['New Relic', 'Grafana'], total: 3, active: 1 })).toBe('New Relic y Grafana avisaron a las 09:12. 1 de las 3 alertas sigue activa.');
    expect(line({ sources: [], total: 5, active: 2 })).toBe('Tu herramienta avisó a las 09:12. 2 de las 5 alertas siguen activas.');
  });

  it('say that they recovered, and when the draft goes away by itself', () => {
    const over = { active: 0, recoveredAt: '2026-12-26T09:20:00.000Z', discardsAt: '2026-12-27T09:20:00.000Z' };
    expect(line(over)).toBe('New Relic avisó a las 09:12. Las 2 alertas se recuperaron, la última a las 09:20. Se descarta solo mañana.');
    expect(line({ ...over, total: 1, discardsAt: null })).toBe('New Relic avisó a las 09:12. La alerta se recuperó a las 09:20.');
  });

  it('are listed one by one for the team', async () => {
    const recovered = { ...alertsDetail().latest[1]!, times: 1, recoveredAt: '2026-12-26T09:21:00.000Z' };
    const { wrapper } = make({ bulletin: preparedBulletin({ alerts: alertsDetail({ latest: [alertsDetail().latest[0]!, recovered] }) }) });
    await click(wrapper, 'see-alerts');
    const dialog = wrapper.get('dialog[open]');
    expect(dialog.text()).toContain('Alertas de este borrador');
    expect(dialog.findAll('th').map((head) => head.text())).toEqual(['Servicios', 'Se disparó', 'Ahora', 'Identificador en New Relic']);
    const cells = dialog.findAll('[data-part="alert-row"]').map((row) => row.findAll('td').map((cell) => cell.text()));
    expect(cells[0]).toEqual(['ibuilder-authonsite-gateway', '09:15, 2 veces', 'Activa', 'b07e5519']);
    expect(cells[1]).toEqual(['ibuilder-auth', '09:12', 'Recuperada a las 09:21', '8f41a7c2']);
    expect(dialog.text()).toContain('Esto lo ve solo tu equipo. Nada de aquí llega al texto del cliente.');
  });

  it('do not name one tool over the identifiers of several, and say that there are more', async () => {
    const [first, second] = alertsDetail().latest;
    const { wrapper } = make({ bulletin: preparedBulletin({ alerts: alertsDetail({ sources: ['New Relic', 'Grafana'], total: 140, latest: [first!, { ...second!, source: 'Grafana' }] }) }) });
    await click(wrapper, 'see-alerts');
    const dialog = wrapper.get('dialog[open]');
    expect(dialog.findAll('th').at(-1)!.text()).toBe('Identificador');
    expect(dialog.text()).toContain('Aquí están las 2 más recientes, de 140.');
  });

  it('are not there in a draft that no alert touched', () => {
    expect(make({ bulletin: draft() }).wrapper.find('[data-part="draft-alerts"]').exists()).toBe(false);
  });
});

describe('the services that nobody said what they affect', () => {
  const unknown = [
    { id: 's4', name: 'legacy-sync', componentIds: [], since: '2026-12-26T09:05:00.000Z' },
    { id: null, name: 'pdf-worker', componentIds: [], since: '2026-12-25T23:07:00.000Z' },
  ];
  const lost = (over: Partial<Bulletin> = {}) => preparedBulletin({ title: '', draftText: '', components: [], alerts: alertsDetail({ services: unknown }), ...over });
  const service = (wrapper: W, name: string) => wrapper.findAll('[data-part="unknown-service"]').find((row) => row.text().includes(name))!;
  const pick = async (wrapper: W, name: string, label: string) => {
    const row = service(wrapper, name);
    if (!row.find('input[type="checkbox"][value]').exists()) await row.get('[data-part="multi-select-trigger"]').trigger('click');
    const option = row.findAll('.check').find((candidate) => candidate.text() === label)!.get('input');
    await option.setValue(!(option.element as HTMLInputElement).checked);
  };
  const remembers = (wrapper: W, name: string) => service(wrapper, name).find('[data-part="remember"] input');

  it('are asked one by one, and what is chosen is added without an impact', async () => {
    const { wrapper } = make({ bulletin: lost() });
    expect(wrapper.get('[data-part="unknown-services"]').text()).toContain('Todavía no sabemos qué nota el cliente cuando fallan estos servicios.');
    expect(wrapper.findAll('[data-part="unknown-service"]').map((row) => row.get('[data-part="since"]').text())).toEqual(['Desde las 09:05', 'Desde el 25 dic 2026, 23:07']);
    expect(remembers(wrapper, 'legacy-sync').exists()).toBe(false);
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    expect(rows(wrapper).map((row) => row.text())).toEqual([expect.stringContaining('iBuilder · IngresoPor legacy-sync')]);
    expect(impacts(wrapper)).toEqual([[]]);
    expect((remembers(wrapper, 'legacy-sync').element as HTMLInputElement).checked).toBe(true);
    expect(remembers(wrapper, 'pdf-worker').exists()).toBe(false);
  });

  it('are remembered once the draft is saved, only the ones ticked and only once', async () => {
    const { wrapper, submit, remember } = make({ bulletin: lost() });
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    await pick(wrapper, 'pdf-worker', 'Agilice · Documentos');
    await remembers(wrapper, 'pdf-worker').setValue(false);
    expect(remember).not.toHaveBeenCalled();
    await click(wrapper, 'save');
    expect(submit).toHaveBeenCalledTimes(1);
    expect(remember.mock.calls).toEqual([[[{ name: 'legacy-sync', componentIds: ['c1'] }]]]);
    await click(wrapper, 'save');
    expect(remember).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the table did not keep them', () => Promise.resolve([])],
    ['nobody knows what became of them', () => Promise.reject(new Error('offline'))],
  ])('are tried again with the next saving when %s', async (_, answer: () => Promise<string[]>) => {
    const { wrapper, remember } = make({ bulletin: lost() });
    remember.mockImplementationOnce(answer);
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    await click(wrapper, 'save');
    await click(wrapper, 'save');
    expect(remember).toHaveBeenCalledTimes(2);
  });

  it('are not remembered when the draft could not be saved', async () => {
    const { wrapper, remember } = make({ bulletin: lost(), answer: () => ({ outcome: { ok: false, code: 'UNKNOWN' }, read: lost() }) });
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    await click(wrapper, 'save');
    expect(remember).not.toHaveBeenCalled();
  });

  it('are remembered also from a draft that is discarded', async () => {
    const { wrapper, remember } = make({ bulletin: lost() });
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    await click(wrapper, 'discard');
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
    expect(remember.mock.calls).toEqual([[[{ name: 'legacy-sync', componentIds: ['c1'] }]]]);
  });

  it('are said to the table one saving after another, so what was chosen last is said last', async () => {
    const { wrapper, remember } = make({ bulletin: lost() });
    let answer: ((kept: readonly string[]) => void) | undefined;
    remember.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    await click(wrapper, 'save');
    await pick(wrapper, 'legacy-sync', 'Agilice · Documentos');
    await click(wrapper, 'save');
    expect(remember).toHaveBeenCalledTimes(1);
    answer?.(['legacy-sync']);
    await flushPromises();
    expect(remember.mock.calls.map(([services]) => services)).toEqual([['c1'], ['c1', 'c3']].map((componentIds) => [{ name: 'legacy-sync', componentIds }]));
  });

  // To remember them is for the next alert: this one may be keeping the customers waiting.
  it.each([
    ['published', 'review', (wrapper: W) => wrapper.find('[data-part="publish-dialog"]').exists()],
    ['discarded', 'discard', (wrapper: W) => wrapper.emitted('discarded') !== undefined],
  ])('do not hold back a draft that is %s while the table does not answer, nor are said to it twice', async (_, way, done) => {
    const { wrapper, remember } = make({ bulletin: lost({ title: 'Problemas', draftText: 'Estamos revisando.' }) });
    remember.mockReturnValue(new Promise(() => undefined));
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    await chooseAll(wrapper);
    await click(wrapper, 'save');
    await click(wrapper, way);
    if (way === 'discard') await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
    expect([done(wrapper), remember.mock.calls.length]).toEqual([true, 1]);
  });

  it('may be chosen by who does not publish, who is not offered to remember them', async () => {
    const { wrapper, remember } = make({ bulletin: lost(), publishes: false });
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    expect(rows(wrapper)).toHaveLength(1);
    expect(remembers(wrapper, 'legacy-sync').exists()).toBe(false);
    await click(wrapper, 'save');
    expect(remember).not.toHaveBeenCalled();
  });

  it('take back what they brought, but not what the draft already had', async () => {
    const { wrapper } = make({ bulletin: lost({ components: preparedBulletin().components.slice(0, 1) }) });
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    await pick(wrapper, 'legacy-sync', 'Agilice · Documentos');
    expect(rows(wrapper)).toHaveLength(2);
    await pick(wrapper, 'legacy-sync', 'Agilice · Documentos');
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    expect(rows(wrapper).map((row) => row.get('.cfg-strong').text())).toEqual(['iBuilder · Ingreso']);
  });

  it('leave a component that a service of the table brings too', async () => {
    const { wrapper, reads } = make({ bulletin: lost(), publishes: false });
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    await click(wrapper, 'save');
    const known = alertsDetail().services[0]!;
    await reads(lost({ version: 3, components: preparedBulletin().components.slice(0, 1), alerts: alertsDetail({ services: [...unknown, known] }) }));
    expect(rows(wrapper).map((row) => row.get('[data-part="brought-by"]').text())).toEqual(['Por legacy-sync e ibuilder-auth']);
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    expect(rows(wrapper).map((row) => row.get('[data-part="brought-by"]').text())).toEqual(['Por ibuilder-auth']);
  });

  it('forget the component that is taken out of the bulletin', async () => {
    const { wrapper, remember } = make({ bulletin: lost() });
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    await click(wrapper, 'remove-component');
    expect(remembers(wrapper, 'legacy-sync').exists()).toBe(false);
    await click(wrapper, 'save');
    expect(remember).not.toHaveBeenCalled();
  });

  it('give the draft its prudent words, each of which follows the components until somebody writes it', async () => {
    const { wrapper } = make({ bulletin: lost() });
    await pick(wrapper, 'legacy-sync', 'iBuilder · Ingreso');
    expect([value(wrapper, 'title'), value(wrapper, 'message')]).toEqual(['Problemas en Ingreso', 'Algunas personas pueden tener problemas con Ingreso. Estamos revisando y avisaremos aquí.']);
    await pick(wrapper, 'pdf-worker', 'Agilice · Documentos');
    expect(value(wrapper, 'title')).toBe('Problemas en Ingreso y Documentos');
    await wrapper.get('[data-part="title"] input').setValue('No se puede ingresar');
    await pick(wrapper, 'pdf-worker', 'Agilice · Documentos');
    expect([value(wrapper, 'title'), value(wrapper, 'message')]).toEqual(['No se puede ingresar', 'Algunas personas pueden tener problemas con Ingreso. Estamos revisando y avisaremos aquí.']);
  });

  it('are shown a few at a time', async () => {
    const many = Array.from({ length: 14 }, (_, index) => ({ id: `m${index}`, name: `api-${index}`, componentIds: [], since: '2026-12-26T09:05:00.000Z' }));
    const { wrapper } = make({ bulletin: lost({ alerts: alertsDetail({ services: many }) }) });
    expect(wrapper.findAll('[data-part="unknown-service"]')).toHaveLength(10);
    await click(wrapper, 'more-unknown');
    expect(wrapper.findAll('[data-part="unknown-service"]')).toHaveLength(14);
    expect(wrapper.find('[data-part="more-unknown"]').exists()).toBe(false);
  });
});

describe('the draft of a person that an alert joined', () => {
  it('stays an incident, and says why to who chooses a maintenance', async () => {
    const mine = draft({ id: 'd2', version: 1 });
    const { wrapper, submit, reads } = make({ bulletin: mine });
    await wrapper.get('input[value="MAINTENANCE"]').setValue();
    expect(wrapper.find('[data-part="choice-error"]').exists()).toBe(false);
    await reads({ ...mine, alerts: alertsDetail() });
    expect(wrapper.get('[data-part="choice-error"]').text()).toBe('Una alerta llegó a este borrador: tiene que ser un incidente.');
    await click(wrapper, 'save');
    expect(submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(wrapper.get('input[value="MAINTENANCE"]').element);
    await wrapper.get('input[value="INCIDENT"]').setValue();
    expect(wrapper.find('[data-part="choice-error"]').exists()).toBe(false);
    await click(wrapper, 'save');
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe('the components that an alert suggests for a draft that a person wrote', () => {
  const mine = (over: Partial<Bulletin> = {}) => draft({ id: 'd2', version: 1, alerts: alertsDetail({ suggestions: [suggestion()] }), ...over });
  const suggested = (wrapper: W) => wrapper.findAll('[data-part="suggested-component"]');

  it('are added without an impact, which publishing asks for, and may be taken out again', async () => {
    const { wrapper, submit } = make({ bulletin: mine() });
    expect(suggested(wrapper).map((row) => row.text())).toEqual([expect.stringContaining('Por onsite-gateway, 09:52') as string]);
    await click(wrapper, 'add-suggested');
    expect(suggested(wrapper)).toHaveLength(0);
    expect(impacts(wrapper)).toEqual([['DOWN'], []]);
    expect(value(wrapper, 'title')).toBe('No se puede ingresar a iBuilder');
    await click(wrapper, 'review');
    expect(submit).not.toHaveBeenCalled();
    await rows(wrapper)[1]!.get('[data-part="remove-component"]').trigger('click');
    expect(suggested(wrapper)).toHaveLength(1);
    await click(wrapper, 'add-suggested');
    await rows(wrapper)[1]!.get('input[value="DEGRADED"]').setValue();
    await click(wrapper, 'save');
    expect(submit).toHaveBeenCalledExactlyOnceWith({ kind: 'draft', id: 'd2', body: expect.objectContaining({ expectedVersion: 1, components: [{ componentId: 'c1', impact: 'DOWN' }, { componentId: 'c2', impact: 'DEGRADED' }] }) as object });
  });

  it('are ignored without touching what was typed', async () => {
    const { wrapper, submit } = make({ bulletin: mine(), answer: () => ({ outcome: { ok: true }, read: mine({ alerts: alertsDetail() }) }) });
    await wrapper.get('[data-part="title"] input').setValue('Mi título');
    await click(wrapper, 'ignore-suggested');
    expect(submit).toHaveBeenCalledExactlyOnceWith({ kind: 'ignore', id: 'd2', componentId: 'c2' });
    expect(suggested(wrapper)).toHaveLength(0);
    expect(value(wrapper, 'title')).toBe('Mi título');
    expect(notice(wrapper).exists()).toBe(false);
    expect(document.activeElement?.textContent).toContain('¿Qué está fallando?');
  });
});

describe('discarding a draft from its editor', () => {
  const ask = async (wrapper: W) => {
    await click(wrapper, 'discard');
    return wrapper.get('dialog[open]');
  };
  const confirm = async (wrapper: W) => {
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
  };

  it('says what is left of it, and what its alerts do from then on', async () => {
    const dialog = await ask(make().wrapper);
    expect(dialog.text()).toContain('Ningún cliente lo vio. Queda en «Descartados».');
    expect(dialog.text()).toContain('Las alertas siguen activas, pero no crearán otro borrador');
    expect((await ask(make({ bulletin: draft() }).wrapper)).text()).not.toContain('alerta');
  });

  it('says in the question that the draft changed, and takes the next answer as it is now', async () => {
    const { wrapper, submit } = make({ answer: (version) => (version === 1 ? { outcome: { ok: false, code: 'CONCURRENT_MODIFICATION' }, read: preparedBulletin({ version: 2 }) } : { outcome: { ok: true }, read: preparedBulletin({ version: 3 }) }) });
    await ask(wrapper);
    await confirm(wrapper);
    expect(wrapper.get('dialog[open]').text()).toContain('El borrador cambió mientras lo mirabas.');
    await confirm(wrapper);
    expect(sent(submit)).toEqual([{ expectedVersion: 1 }, { expectedVersion: 2 }]);
    expect(wrapper.emitted('discarded')).toHaveLength(1);
  });

  it('asks again over the draft it asked for when nobody knows what became of the answer', async () => {
    const newer = preparedBulletin({ version: 2, title: 'De otra persona', alerts: alertsDetail({ total: 3, active: 3 }) });
    const { wrapper, submit } = make({ answer: (version) => ({ outcome: { ok: false, code: submit.mock.calls.length > 1 && version === 1 ? 'CONCURRENT_MODIFICATION' : 'UNKNOWN' }, read: newer }) });
    await wrapper.get('[data-part="title"] input').setValue('Mi título');
    await ask(wrapper);
    await confirm(wrapper);
    expect(wrapper.get('dialog[open]').text()).not.toContain('El borrador cambió mientras lo mirabas.');
    expect(wrapper.get('dialog[open]').find('[data-part="joined"]').exists()).toBe(true);
    await confirm(wrapper);
    expect(wrapper.get('dialog[open]').text()).toContain('El borrador cambió mientras lo mirabas.');
    await confirm(wrapper);
    expect(sent(submit)).toEqual([{ expectedVersion: 1 }, { expectedVersion: 1 }, { expectedVersion: 2 }]);
  });

  it('says in the question that an alert came meanwhile, which changes nothing of what a person wrote', async () => {
    const mine = draft({ id: 'd2', version: 1 });
    const { wrapper, submit, reads } = make({ bulletin: mine });
    const dialog = await ask(wrapper);
    await reads({ ...mine });
    expect(dialog.find('[data-part="joined"]').exists()).toBe(false);
    await reads({ ...mine, alerts: alertsDetail({ total: 1, active: 1 }) });
    expect(dialog.get('[data-part="joined"]').text()).toBe('Acaba de llegar una alerta a este borrador. Míralo antes de descartarlo.');
    expect(dialog.text()).toContain('La alerta sigue activa, pero no creará otro borrador');
    await wrapper.get('dialog[open] [data-part="cancel"]').trigger('click');
    expect((await ask(wrapper)).find('[data-part="joined"]').exists()).toBe(false); // it is known now
    await confirm(wrapper);
    expect(sent(submit)).toEqual([{ expectedVersion: 1 }]);
  });

  it('closes the question when there is no draft left to discard, and says why', async () => {
    const { wrapper } = make({ answer: () => ({ outcome: { ok: false, code: 'BULLETIN_PUBLISHED' }, read: preparedBulletin({ version: 2, publishedAt: '2026-12-26T09:21:00.000Z' }) }) });
    await ask(wrapper);
    await confirm(wrapper);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(notice(wrapper).text()).toContain('Este comunicado ya fue publicado');
  });
});

// Design 16B: whoever gets the alert at night answers it from one screen.
describe('the draft of an alert on a phone', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query === '(max-width: 47.99rem)', addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const phone = async (options: Parameters<typeof make>[0] = {}) => {
    const made = make(options);
    await flushPromises();
    return made;
  };
  const words = (wrapper: W) => wrapper.get('[data-part="words"]').text();
  const seen = (wrapper: W, selector: string) => wrapper.findAll(selector).some((element) => element.isVisible());
  const isOpen = (wrapper: W) => wrapper.get('[data-part="more-options"]').attributes('aria-expanded') === 'true';

  it('shows what fails, what the customer will read and the way to publish it, and folds the rest', async () => {
    const { wrapper } = await phone();
    expect(wrapper.get('[data-part="draft-alerts"]').text()).toBe('New Relic avisó a las 09:12. Las 2 alertas siguen activas.');
    expect(rows(wrapper).map((row) => row.text())).toEqual([expect.stringContaining('iBuilder · IngresoPor ibuilder-auth'), expect.stringContaining('iBuilder · App OnsitePor onsite-gateway')]);
    expect(wrapper.text()).toContain('Lo que leerá el cliente');
    expect(words(wrapper)).toBe(`${preparedBulletin().title}${preparedBulletin().draftText}`);
    expect(seen(wrapper, '[data-part="title"], [data-part="message"]')).toBe(false);
    const folded = '[data-part="add-component"], [data-part="see-alerts"], .editor__cards select, input[type="time"], [data-part="companies"]';
    expect([isOpen(wrapper), seen(wrapper, folded)]).toEqual([false, false]);
    await click(wrapper, 'more-options');
    expect(isOpen(wrapper)).toBe(true);
    expect(folded.split(', ').map((selector) => seen(wrapper, selector))).toEqual([true, true, true, true, true]);
    await click(wrapper, 'more-options');
    expect(seen(wrapper, folded)).toBe(false);
  });

  it('is published with its states alone', async () => {
    const { wrapper, submit } = await phone();
    await click(wrapper, 'review-phone');
    expect(submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(rows(wrapper)[0]!.get('input[value="DEGRADED"]').element);
    await chooseAll(wrapper);
    await click(wrapper, 'review-phone');
    const { title, draftText } = preparedBulletin();
    expect(submit).toHaveBeenCalledExactlyOnceWith({ kind: 'draft', id: 'd2', body: expect.objectContaining({ title, text: draftText, components: [{ componentId: 'c1', impact: 'DOWN' }, { componentId: 'c2', impact: 'DOWN' }] }) as object });
    expect(wrapper.find('[data-part="publish-dialog"]').exists()).toBe(true);
  });

  it('lets one change the words in their place, where they stay open', async () => {
    const { wrapper, submit } = await phone();
    await click(wrapper, 'change-words');
    expect(document.activeElement).toBe(wrapper.get('[data-part="title"] input').element);
    expect(wrapper.find('[data-part="words"]').exists()).toBe(false);
    await wrapper.get('[data-part="title"] input').setValue('');
    await wrapper.get('[data-part="title"] input').setValue('No se puede ingresar');
    expect(value(wrapper, 'title')).toBe('No se puede ingresar');
    await click(wrapper, 'save');
    expect(sent(submit)).toEqual([expect.objectContaining({ title: 'No se puede ingresar' })]);
    expect(wrapper.get('[data-part="saved-at"]').text()).toBe('Borrador guardado a las 09:22');
  });

  it('opens the rest by itself for what has to be put right there', async () => {
    const { wrapper, submit } = await phone();
    await chooseAll(wrapper);
    await wrapper.get('input[type="time"]').setValue('23:59');
    await click(wrapper, 'review-phone');
    expect([isOpen(wrapper), wrapper.text().includes('No puede ser más tarde que ahora.')]).toEqual([true, true]);
    expect(document.activeElement).toBe(wrapper.get('input[type="time"]').element);
    await wrapper.get('input[type="time"]').setValue('09:12');
    await click(wrapper, 'more-options');
    await wrapper.get('[data-part="companies"] input[value="SOME"]').setValue();
    await click(wrapper, 'review-phone');
    expect(isOpen(wrapper)).toBe(true);
    expect(submit).not.toHaveBeenCalled();
  });

  it('adds another component from the rest, which the words follow, and goes back to the list', async () => {
    const { wrapper } = await phone();
    await click(wrapper, 'more-options');
    await click(wrapper, 'add-component');
    await wrapper.findAll('[data-part="component-choice"]').find((choice) => choice.text() === 'Agilice · Documentos')!.trigger('click');
    await flushPromises();
    expect(rows(wrapper).map((row) => row.get('.cfg-strong').text())).toEqual(['iBuilder · Ingreso', 'iBuilder · App Onsite', 'Agilice · Documentos']);
    expect(impacts(wrapper)).toEqual([[], [], ['DEGRADED']]);
    expect(words(wrapper)).toContain('Problemas en Ingreso, App Onsite y Documentos');
    expect(document.activeElement?.textContent).toContain('¿Qué está fallando?');
  });

  it('writes the words once the component of a service is known, and offers to add one where there is none', async () => {
    const lost = preparedBulletin({ title: '', draftText: '', components: [], alerts: alertsDetail({ services: [{ id: 's4', name: 'legacy-sync', componentIds: [], since: '2026-12-26T09:05:00.000Z' }] }) });
    const { wrapper, reads } = await phone({ bulletin: lost });
    expect(words(wrapper)).toBe('Se escribe solo al elegir un componente.');
    expect(seen(wrapper, '[data-part="add-component"]')).toBe(false);
    const row = wrapper.get('[data-part="unknown-service"]');
    await row.get('[data-part="multi-select-trigger"]').trigger('click');
    await row.findAll('.check').find((option) => option.text() === 'iBuilder · Ingreso')!.get('input').setValue(true);
    expect(words(wrapper)).toContain('Problemas en Ingreso');
    await rows(wrapper)[0]!.get('[data-part="remove-component"]').trigger('click');
    await reads({ ...lost, version: 2, alerts: alertsDetail({ services: [] }) });
    expect(seen(wrapper, '[data-part="add-component"]')).toBe(true);
    await click(wrapper, 'review-phone');
    expect(wrapper.text()).toContain('Escribe un título.');
    expect(document.activeElement).toBe(wrapper.get('[data-part="title"] input').element);
  });

  it('asks for the word that is missing', async () => {
    const { wrapper } = await phone({ bulletin: preparedBulletin({ draftText: '' }) });
    expect(seen(wrapper, '[data-part="message"]')).toBe(true);
    await wrapper.get('[data-part="message"] textarea').setValue('E');
    expect(value(wrapper, 'message')).toBe('E');
  });

  it('is saved from its foot by who does not publish', async () => {
    const { wrapper, submit } = await phone({ publishes: false });
    expect(wrapper.find('[data-part="review-phone"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-part="save"]').map((button) => button.text())).toEqual(['Guardar borrador']);
    await wrapper.get('.editor__foot [data-part="save"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('is only for the ones that nobody wrote', async () => {
    const { wrapper } = await phone({ bulletin: preparedBulletin({ createdBy: person }) });
    expect(wrapper.find('[data-part="more-options"]').exists()).toBe(false);
    expect(value(wrapper, 'title')).toBe(preparedBulletin().title);
    expect(seen(wrapper, 'input[type="time"]')).toBe(true);
  });
});
