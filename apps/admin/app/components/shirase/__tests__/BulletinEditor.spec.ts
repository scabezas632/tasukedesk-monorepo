// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bulletin, ServiceCatalog } from '@tasuke/sdk';
import type { BulletinOutcome, SubmitBulletin } from '../../../composables/useBulletins';
import BulletinEditor from '../BulletinEditor.vue';
import { agilice, catalog, companies, draft, generalPage, ibuilder, maintenanceBulletin, norte, publicCatalog, statusPage, sur } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';

const NOW = Date.parse('2026-12-26T09:12:00.000Z');
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const api = vi.fn<(url: string) => Promise<unknown>>();
beforeEach(() => {
  api.mockReset().mockResolvedValue({ items: companies });
  vi.stubGlobal('useApi', () => api);
});

function make(options: { bulletin?: Bulletin; publishes?: boolean; outcomes?: BulletinOutcome[]; theirs?: Bulletin; stored?: Bulletin; catalog?: ServiceCatalog } = {}) {
  const outcomes = [...(options.outcomes ?? [])];
  const submit = vi.fn<SubmitBulletin>(async () => {
    const outcome = outcomes.shift() ?? { ok: true, id: 'b1', version: 4 };
    // As the screen does: what was saved is read again before the answer.
    if (outcome.ok) await wrapper.setProps({ bulletin: { ...(options.stored ?? draft()), version: outcome.version ?? 4 } });
    else if (outcome.code === 'CONCURRENT_MODIFICATION') await wrapper.setProps({ bulletin: options.theirs ?? draft({ version: 9, title: 'Otro título' }) });
    return outcome;
  });
  const wrapper = mount(BulletinEditor, {
    props: { bulletin: options.bulletin, catalog: options.catalog ?? catalog, publishes: options.publishes ?? true, agentName: 'Grace Hopper', submit, now: NOW } as never,
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });
  return { wrapper, submit };
}
type W = ReturnType<typeof make>['wrapper'];
beforeAll(() => setDisplayTimeZone('UTC'));
afterEach(() => {
  document.body.innerHTML = '';
});

const title = (wrapper: W) => wrapper.get('[data-part="title"] input');
const message = (wrapper: W) => wrapper.get('[data-part="message"] textarea');
const click = async (wrapper: W, part: string) => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};
const add = async (wrapper: W, name: string) => {
  await wrapper.get('[data-part="add-component"]').trigger('click');
  await wrapper.findAll('[data-part="component-choice"]').find((choice) => choice.text() === name)!.trigger('click');
};
const write = async (wrapper: W) => {
  await title(wrapper).setValue('No se puede ingresar');
  await message(wrapper).setValue('Estamos buscando la causa.');
  await add(wrapper, 'iBuilder · Ingreso');
};

describe('the editor of an incident', () => {
  it('saves a draft that has only a title, and says so', async () => {
    const { wrapper, submit } = make();
    await title(wrapper).setValue('Algo falla');
    await click(wrapper, 'save');
    expect(submit).toHaveBeenCalledWith({ kind: 'create', body: { kind: 'INCIDENT', title: 'Algo falla', text: '', stage: 'INVESTIGATING', startedAt: '2026-12-26T09:12:00.000Z', components: [], audience: { kind: 'ALL' } } });
    expect(wrapper.emitted('saved')).toEqual([['b1']]);
    expect(wrapper.get('[data-part="saved-at"]').text()).toContain('Borrador guardado a las 09:12');
  });

  it('asks for a title before it sends anything', async () => {
    const { wrapper, submit } = make();
    await click(wrapper, 'save');
    expect(submit).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Escribe un título.');
  });

  it('adds components from the catalog with their state, and takes them out', async () => {
    const { wrapper, submit } = make();
    await write(wrapper);
    await wrapper.get('input[type="radio"][value="DOWN"]').setValue();
    await click(wrapper, 'save');
    expect((submit.mock.calls[0]![0] as { body: { components: unknown } }).body.components).toEqual([{ componentId: 'c1', impact: 'DOWN' }]);
    await click(wrapper, 'remove-component');
    expect(wrapper.find('[data-part="chosen-component"]').exists()).toBe(false);
  });

  it('shows what the customer will read and which widgets do not see it', async () => {
    const { wrapper } = make();
    await write(wrapper);
    const preview = wrapper.get('[data-part="preview"]');
    expect(preview.text()).toContain('No se puede ingresar');
    expect(preview.text()).toContain('Estamos buscando la causa.');
    expect(preview.text()).toContain('Ingreso');
    expect(preview.text()).toContain('Widget Agilice no ve este comunicado.');
    expect(preview.findAll('option').map((option) => option.text())).toEqual(['Widget iBuilder']);
  });

  it('warns that every system reads the same text when the components are of several groups', async () => {
    const { wrapper } = make();
    await add(wrapper, 'iBuilder · Ingreso');
    expect(wrapper.find('[data-part="systems"]').exists()).toBe(false);
    await add(wrapper, 'Agilice · Documentos');
    expect(wrapper.get('[data-part="systems"]').text()).toContain('publica dos comunicados');
  });

  it('offers to publish only to who publishes, and says who does', () => {
    const { wrapper } = make({ publishes: false });
    expect(wrapper.find('[data-part="review"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Un Publicador lo publica.');
  });

  it('saves, reads again and lists every widget of the answer before publishing', async () => {
    const { wrapper, submit } = make();
    await write(wrapper);
    await click(wrapper, 'review');
    const widgets = wrapper.findAll('[data-part="publish-widget"]').map((row) => row.text());
    expect(widgets).toEqual(['Widget iBuilderMuestra IngresoLo ve', 'Widget AgiliceNo muestra ninguno de estos componentesNo lo ve']);
    expect(wrapper.get('[data-part="publish"]').text()).toBe('Publicar para el widget iBuilder');
    await click(wrapper, 'publish');
    expect(submit).toHaveBeenLastCalledWith({ kind: 'publish', id: 'b1', body: { expectedVersion: 4 } });
    expect(wrapper.emitted('published')).toEqual([['b1']]);
  });

  it('warns that no customer will see it when no widget shows it', async () => {
    const nobody = draft({ widgets: [{ kind: 'PRODUCT', id: 'w1', name: 'iBuilder', products: [], componentIds: [] }] });
    const { wrapper } = make({ bulletin: nobody, stored: nobody });
    await click(wrapper, 'review');
    expect(wrapper.get('[data-part="publish-nobody"]').text()).toContain('Ningún cliente lo verá');
    expect(wrapper.get('[data-part="publish"]').text()).toBe('Publicar sin que nadie lo vea');
    expect(wrapper.find('[data-part="publish-companies"]').exists()).toBe(false); // of no widget
  });

  // ADR-0173 §8: whoever has the link of a page that is on reads it, so publishing makes it public.
  describe('with public pages that are on', () => {
    const rows = (wrapper: W) => wrapper.findAll('[data-part="publish-widget"], [data-part="publish-page"]').map((row) => row.text());
    const review = async (over: Partial<Bulletin>) => {
      const stored = draft(over);
      const { wrapper } = make({ bulletin: stored, stored });
      await click(wrapper, 'review');
      return wrapper;
    };
    const agiliceRow = 'Widget AgiliceNo muestra ninguno de estos componentesNo lo ve';

    it('lists them with the widgets, first who sees it', async () => {
      const wrapper = await review({ statusPages: [statusPage({ groupId: 'g2', name: 'Agilice', componentIds: [], shown: false }), statusPage(), generalPage()] });
      expect(rows(wrapper)).toEqual([
        'Widget iBuilderMuestra IngresoLo ve',
        'Página de estado de iBuilderCualquiera con el enlace, sin iniciar sesiónLo ve',
        'Página de estado generalCualquiera con el enlace, sin iniciar sesiónLo ve',
        agiliceRow,
        'Página de estado de AgiliceNo muestra ninguno de estos componentesNo lo ve',
      ]);
    });

    it('says that they do not tell what is for some companies', async () => {
      const wrapper = await review({ companies: [norte], statusPages: [statusPage({ shown: false })] });
      expect(rows(wrapper)).toEqual(['Widget iBuilderMuestra IngresoLo ve', 'Página de estado de iBuilderSolo muestra los que son para todos los clientesNo lo ve', agiliceRow]);
      expect(wrapper.get('[data-part="publish"]').text()).toBe('Publicar para el widget iBuilder');
    });

    const [own, desk] = [{ ...ibuilder, componentIds: ['c1'] }, { ...agilice, name: 'Mesa de Ayuda', componentIds: ['c1'] }];
    it.each([
      [[own], [statusPage()], 'Publicar en el widget iBuilder y su página de estado'],
      [[desk], [statusPage()], 'Publicar en el widget Mesa de Ayuda y la página de estado de iBuilder'],
      [[own], [generalPage()], 'Publicar en el widget iBuilder y la página de estado general'],
      [[own], [statusPage(), generalPage()], 'Publicar en el widget iBuilder y 2 páginas de estado'],
      [[own, desk], [statusPage()], 'Publicar en 2 widgets y la página de estado de iBuilder'],
      [[], [statusPage()], 'Publicar en la página de estado de iBuilder'],
      [[own, desk], [], 'Publicar para 2 widgets'],
    ])('says in the button where it goes: %#', async (widgets, statusPages, label) => {
      expect((await review({ widgets, statusPages })).get('[data-part="publish"]').text()).toBe(label);
    });

    it('does not say that nobody will see what only a page tells', async () => {
      const wrapper = await review({ widgets: [{ ...ibuilder, componentIds: [] }], statusPages: [statusPage()] });
      expect(wrapper.find('[data-part="publish-nobody"]').exists()).toBe(false);
      expect(wrapper.find('[data-part="publish-companies"]').exists()).toBe(false);
      const nobody = await review({ widgets: [{ ...ibuilder, componentIds: [] }], statusPages: [statusPage({ shown: false })] });
      expect(nobody.get('[data-part="publish-nobody"]').text()).toContain('Ningún cliente lo verá');
      expect(nobody.get('[data-part="publish"]').text()).toBe('Publicar sin que nadie lo vea');
    });

    it('says it while it is written too, unless it is for some companies', async () => {
      const { wrapper } = make({ catalog: publicCatalog });
      const who = () => wrapper.get('.editor__who').text();
      const note = () => wrapper.get('[data-part="preview"]').text();
      await add(wrapper, 'iBuilder · Ingreso');
      expect(who()).toBe('Se verá en el Widget iBuilder y en la página de estado.');
      await wrapper.setProps({ catalog: { ...publicCatalog, groups: publicCatalog.groups.map((group) => ({ ...group, visibility: { kind: 'ALL' as const } })) } });
      expect(who()).toBe('Se verá en 2 widgets y en la página de estado.');
      await wrapper.setProps({ catalog: { ...publicCatalog, groups: publicCatalog.groups.map((group) => ({ ...group, visibility: { kind: 'SOME' as const, widgets: [] } })) } });
      for (const said of [who, note]) expect(said()).toContain('Se verá solo en la página de estado.');
      await wrapper.get('input[type="radio"][value="SOME"]').setValue();
      await flushPromises();
      for (const said of [who, note]) expect(said()).toContain('Ningún cliente lo verá: ningún widget muestra estos componentes.');
    });
  });

  it('asks for a component and a message before the publish dialog, where they are seen', async () => {
    const { wrapper, submit } = make();
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    await title(wrapper).setValue('Algo falla');
    await click(wrapper, 'review');
    expect(submit).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Para publicar hacen falta');
    expect(scrolled.mock.contexts).toEqual([wrapper.get('[data-part="notice"]').element]);
    scrolled.mockRestore();
  });

  it('keeps what was typed when somebody else changed it, and only sends again when asked', async () => {
    const { wrapper, submit } = make({ bulletin: draft(), outcomes: [{ ok: false, code: 'CONCURRENT_MODIFICATION' }] });
    await title(wrapper).setValue('Lo que escribí');
    await click(wrapper, 'save');
    expect((title(wrapper).element as HTMLInputElement).value).toBe('Lo que escribí');
    expect(wrapper.get('[data-part="notice"]').text()).toContain('Si guardas, queda lo tuyo');
    expect(submit).toHaveBeenCalledTimes(1);
    await click(wrapper, 'save');
    expect((submit.mock.calls[1]![0] as { body: { expectedVersion: number } }).body.expectedVersion).toBe(9);
  });

  it('takes what the other person saved, when that is what one wants', async () => {
    const { wrapper, submit } = make({ bulletin: draft(), outcomes: [{ ok: false, code: 'CONCURRENT_MODIFICATION' }] });
    await title(wrapper).setValue('Lo que escribí');
    await click(wrapper, 'save');
    await click(wrapper, 'take-theirs');
    expect((title(wrapper).element as HTMLInputElement).value).toBe('Otro título');
    expect(wrapper.find('[data-part="notice"]').exists()).toBe(false);
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([false]);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('offers to see it, and never to save over it, when somebody else published it meanwhile', async () => {
    const theirs = draft({ version: 9, publishedAt: '2026-12-26T09:11:00.000Z' });
    const { wrapper } = make({ bulletin: draft(), outcomes: [{ ok: false, code: 'CONCURRENT_MODIFICATION' }], theirs });
    await title(wrapper).setValue('Lo que escribí');
    await click(wrapper, 'save');
    expect(wrapper.get('[data-part="notice"]').text()).toContain('ya fue publicado');
    expect(wrapper.find('[data-part="take-theirs"]').exists()).toBe(false);
    await click(wrapper, 'see-it');
    expect(wrapper.emitted('show')).toHaveLength(1);
  });

  it('does not take to the publish dialog an incident that starts later than now', async () => {
    const { wrapper, submit } = make();
    await write(wrapper);
    await wrapper.get('input[type="time"]').setValue('23:00');
    await click(wrapper, 'review');
    expect(submit).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('No puede ser más tarde que ahora.');
    await wrapper.get('input[type="time"]').setValue('08:00');
    await click(wrapper, 'review');
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('draws the two ways on of the widget, which nobody can press', async () => {
    const { wrapper } = make();
    await write(wrapper);
    const preview = wrapper.get('[data-part="preview"]');
    const actions = preview.get('[aria-hidden="true"][data-part="preview-actions"]');
    expect(actions.text()).toBe('Me pasa lo mismoVer novedades');
    expect(actions.find('svg').exists()).toBe(true);
    expect(actions.find('a, button, [tabindex]').exists()).toBe(false);
  });

  it('previews the time customers will read, which is the one of the message and not the start', async () => {
    const { wrapper } = make();
    await wrapper.get('input[type="time"]').setValue('08:00');
    expect(wrapper.get('[data-part="preview"]').text()).toContain('Investigando, 09:12');
  });

  it('never sends twice', async () => {
    const { wrapper, submit } = make();
    await title(wrapper).setValue('Algo falla');
    void wrapper.get('[data-part="save"]').trigger('click');
    await wrapper.get('[data-part="save"]').trigger('click');
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('says whether it has unsaved text', async () => {
    const { wrapper } = make({ bulletin: draft() });
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([false]);
    await title(wrapper).setValue('x');
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([true]);
  });

  it('asks before discarding a draft', async () => {
    const { wrapper, submit } = make({ bulletin: draft(), outcomes: [{ ok: true }] });
    await click(wrapper, 'discard');
    expect(submit).not.toHaveBeenCalled();
    await wrapper.findAll('form').at(-1)!.trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'discard', id: 'b1', body: { expectedVersion: 3 } });
    expect(wrapper.emitted('discarded')).toHaveLength(1);
  });
});

const choose = async (wrapper: W, value: string) => {
  await wrapper.get(`input[type="radio"][value="${value}"]`).setValue();
  await flushPromises();
};
const field = (wrapper: W, part: string) => wrapper.get(`[data-part="${part}"] input`);
const bodyOf = (submit: ReturnType<typeof make>['submit'], call = 0) => (submit.mock.calls[call]![0] as { body: Record<string, unknown> }).body;
const saturday = async (wrapper: W, to = '23:30') => {
  await field(wrapper, 'window-day').setValue('2027-01-02');
  await field(wrapper, 'window-from').setValue('22:00');
  await field(wrapper, 'window-to').setValue(to);
};
const plan = async (wrapper: W) => {
  await choose(wrapper, 'MAINTENANCE');
  await title(wrapper).setValue('Mantención de documentos');
  await message(wrapper).setValue('Vamos a cambiar el servidor.');
  await add(wrapper, 'Agilice · Documentos');
};
const plannedDraft = (over: Partial<Bulletin> = {}) => maintenanceBulletin({ publishedAt: null, updates: [], draftText: 'Vamos a cambiar el servidor.', ...over });

describe('the editor of a maintenance', () => {
  it('is chosen first, and asks what a maintenance needs', async () => {
    const { wrapper } = make();
    expect(wrapper.get('h1').text()).toBe('Nuevo incidente');
    await add(wrapper, 'iBuilder · Ingreso');
    await choose(wrapper, 'MAINTENANCE');
    expect(wrapper.get('h1').text()).toBe('Nueva mantención');
    expect(wrapper.text()).toContain('¿Qué entra en mantención?');
    expect(wrapper.get('[data-part="chosen-component"]').text()).toBe('iBuilder · Ingreso');
    expect(wrapper.text()).not.toContain('Empezó');
    expect(wrapper.find('[data-part="window-day"]').exists()).toBe(true);
  });

  it('is saved as a draft with what it has so far', async () => {
    const { wrapper, submit } = make();
    await choose(wrapper, 'MAINTENANCE');
    await title(wrapper).setValue('Mantención de documentos');
    await click(wrapper, 'save');
    expect(bodyOf(submit)).toEqual({ kind: 'MAINTENANCE', title: 'Mantención de documentos', text: '', components: [], audience: { kind: 'ALL' }, schedule: { startsAt: null, endsAt: null, visibleFrom: null } });
  });

  it('says how long it lasts, on which clock, and the day it ends when it is another', async () => {
    const { wrapper } = make();
    await choose(wrapper, 'MAINTENANCE');
    expect(wrapper.find('[data-part="window-lasts"]').exists()).toBe(false);
    await saturday(wrapper);
    expect(wrapper.get('[data-part="window-lasts"]').text()).toBe('Dura 1 h 30 min, hora de UTC.');
    await saturday(wrapper, '02:00');
    expect(wrapper.get('[data-part="window-lasts"]').text()).toBe('Dura 4 h, hora de UTC. Termina el domingo 3 de enero.');
  });

  it('may end on any other day', async () => {
    const { wrapper, submit } = make();
    await plan(wrapper);
    await saturday(wrapper);
    await wrapper.get('[data-part="window-other-day"] input').setValue(true);
    expect((field(wrapper, 'window-end-day').element as HTMLInputElement).value).toBe('2027-01-03');
    await field(wrapper, 'window-end-day').setValue('2027-01-04');
    expect(wrapper.get('[data-part="window-lasts"]').text()).toContain('Dura 2 d 1 h');
    await click(wrapper, 'save');
    expect(bodyOf(submit).schedule).toEqual({ startsAt: '2027-01-02T22:00:00.000Z', endsAt: '2027-01-04T23:30:00.000Z', visibleFrom: null });
  });

  it('is seen since it is published, or from the day before it on', async () => {
    const { wrapper, submit } = make();
    await plan(wrapper);
    await saturday(wrapper);
    expect(wrapper.text()).toContain('Desde que la publicasHoy, 7 días antes');
    await choose(wrapper, 'DAY');
    expect((field(wrapper, 'window-seen-day').element as HTMLInputElement).value).toBe('2027-01-01');
    await click(wrapper, 'save');
    expect((bodyOf(submit).schedule as { visibleFrom: string }).visibleFrom).toBe('2027-01-01T00:00:00.000Z');
  });

  it('says that it does not start by itself, and who is reminded', async () => {
    const { wrapper } = make();
    await choose(wrapper, 'MAINTENANCE');
    expect(wrapper.get('[data-part="window-reminder"]').text()).toBe('No empieza sola: a su hora le recordamos a Grace Hopper pasarla a «En curso».');
    await saturday(wrapper);
    expect(wrapper.get('[data-part="window-reminder"]').text()).toBe('No empieza sola: a las 22:00 le recordamos a Grace Hopper pasarla a «En curso».');
    const drafter = make({ publishes: false }).wrapper;
    await choose(drafter, 'MAINTENANCE');
    expect(drafter.get('[data-part="window-reminder"]').text()).toContain('le recordamos a quien la publique');
  });

  it('promises no reminder of a start that already came', async () => {
    const { wrapper } = make();
    await choose(wrapper, 'MAINTENANCE');
    await saturday(wrapper);
    await field(wrapper, 'window-day').setValue('2026-12-25');
    expect(wrapper.get('[data-part="window-reminder"]').text()).toBe('No empieza sola, y su hora de inicio ya pasó: pásala a «En curso» cuando empiece.');
  });

  it('does not save half of when it is, which would be lost', async () => {
    const { wrapper, submit } = make();
    await plan(wrapper);
    await field(wrapper, 'window-day').setValue('2027-01-02');
    await click(wrapper, 'save');
    expect(submit).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="window-from"]').text()).toContain('Escribe la hora.');
    expect(document.activeElement).toBe(field(wrapper, 'window-from').element);
    await field(wrapper, 'window-from').setValue('22:00');
    expect(wrapper.get('[data-part="window-from"]').text()).not.toContain('Escribe la hora.');
    await click(wrapper, 'save');
    expect(bodyOf(submit).schedule).toEqual({ startsAt: '2027-01-02T22:00:00.000Z', endsAt: null, visibleFrom: null });
  });

  it('asks for its hours, and for an end to come, before the publish dialog', async () => {
    const { wrapper, submit } = make({ stored: plannedDraft() });
    await plan(wrapper);
    await click(wrapper, 'review');
    expect(wrapper.get('[data-part="window-day"]').text()).toContain('Elige el día.');
    expect(wrapper.get('[data-part="window-to"]').text()).toContain('Escribe la hora.');
    await saturday(wrapper);
    await field(wrapper, 'window-day').setValue('2026-12-25');
    expect(wrapper.get('[data-part="window-to"]').text()).toContain('Esa hora ya pasó.');
    await click(wrapper, 'review');
    expect(submit).not.toHaveBeenCalled();
    await saturday(wrapper);
    await click(wrapper, 'review');
    const dialog = wrapper.get('[data-part="publish-dialog"]');
    expect(wrapper.text()).toContain('¿Quién verá esta mantención?');
    expect(dialog.get('[data-part="publish-when"]').text()).toBe('Sábado 2 de enero, 22:00 a 23:30');
    expect(dialog.text()).toContain('Dentro de esos widgets: todas las empresas');
    expect(dialog.text()).toContain('Los clientes lo ven apenas lo publicas.');
  });

  it('says from which day it is seen in the publish dialog, when it is not at once', async () => {
    const later = plannedDraft({ schedule: { startsAt: '2027-01-02T22:00:00.000Z', endsAt: '2027-01-02T23:30:00.000Z', visibleFrom: '2026-12-31T00:00:00.000Z' } });
    const { wrapper } = make({ bulletin: later, stored: later });
    expect(wrapper.get('h1').text()).toBe('Borrador de mantención');
    await click(wrapper, 'review');
    expect(wrapper.get('[data-part="publish-dialog"]').text()).toContain('Los clientes lo ven desde el jueves 31 de diciembre.');
  });

  it('previews the line and the message the customer reads', async () => {
    const { wrapper } = make();
    await plan(wrapper);
    await saturday(wrapper);
    const preview = wrapper.get('[data-part="preview"]').text();
    expect(preview).toContain('Mantención de documentos');
    expect(preview).toContain('Sábado 2 de enero, 22:00 a 23:30');
    expect(preview).toContain('Vamos a cambiar el servidor.');
    expect(preview).not.toContain('Con problemas');
    expect(preview).not.toContain('Me pasa lo mismo');
  });

  it('turned into an incident, offers this moment as its start', async () => {
    const { wrapper, submit } = make({ bulletin: plannedDraft() });
    await choose(wrapper, 'INCIDENT');
    await click(wrapper, 'save');
    expect(bodyOf(submit)).toMatchObject({ kind: 'INCIDENT', startedAt: '2026-12-26T09:12:00.000Z', components: [{ componentId: 'c3', impact: 'DEGRADED' }] });
  });
});

describe('who a bulletin is for', () => {
  const boxes = (wrapper: W) => wrapper.findAll('[data-part="company-list"] label').map((label) => label.text());

  it('is for every company unless one chooses some, read then and by name', async () => {
    const { wrapper, submit } = make();
    await write(wrapper);
    expect(api).not.toHaveBeenCalled();
    await choose(wrapper, 'SOME');
    expect(api).toHaveBeenCalledWith('/api/bulletins/companies');
    expect(boxes(wrapper)).toEqual(['Constructora Norte', 'Edificios Sur', 'Vivienda Centro']);
    expect(wrapper.text()).toContain('Los contactos sin empresa no lo ven.');
    await wrapper.findAll('[data-part="company-list"] input')[0]!.setValue(true);
    expect(wrapper.findAll('[data-part="company-chip"]').map((chip) => chip.text())).toEqual(['Constructora Norte']);
    await click(wrapper, 'save');
    expect(bodyOf(submit).audience).toEqual({ kind: 'SOME', companyIds: ['co1'] });
  });

  it('keeps the ones chosen when one goes to all and comes back', async () => {
    const { wrapper } = make({ bulletin: draft({ companies: [norte, sur] }) });
    await flushPromises();
    await choose(wrapper, 'ALL');
    expect(wrapper.find('[data-part="company-chip"]').exists()).toBe(false);
    await choose(wrapper, 'SOME');
    expect(wrapper.findAll('[data-part="company-chip"]')).toHaveLength(2);
    await wrapper.findAll('[data-part="company-remove"]')[0]!.trigger('click');
    expect(wrapper.findAll('[data-part="company-chip"]').map((chip) => chip.text())).toEqual(['Edificios Sur']);
    expect(document.activeElement).toBe(wrapper.get('[data-part="company-remove"]').element);
  });

  it('is saved with none as a draft, and asks for one before the publish dialog', async () => {
    const { wrapper, submit } = make();
    await write(wrapper);
    await choose(wrapper, 'SOME');
    expect(wrapper.get('.editor__who').text()).toBe('Lo verá solo el Widget iBuilder. Solo algunas empresas.');
    await click(wrapper, 'review');
    expect(submit).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Elige al menos una empresa');
    expect(document.activeElement).toBe(wrapper.get('input[type="radio"][value="SOME"]').element);
    await click(wrapper, 'save');
    expect(bodyOf(submit).audience).toEqual({ kind: 'SOME', companyIds: [] });
  });

  it('says why the companies could not be read, keeps the ones it has and reads them again', async () => {
    api.mockRejectedValueOnce({ data: { data: { code: 'UNKNOWN' } } });
    const { wrapper } = make({ bulletin: draft({ companies: [norte] }) });
    await flushPromises();
    expect(wrapper.get('[data-part="company-chip"]').text()).toBe('Constructora Norte');
    await click(wrapper, 'company-retry');
    expect(boxes(wrapper)).toHaveLength(3);
  });

  it('finds one by its name among many, without the accents', async () => {
    api.mockResolvedValue({ items: [...Array.from({ length: 80 }, (_, index) => ({ id: `x${index}`, name: `Empresa ${index}` })), { id: 'co9', name: 'Ñuñoa Construcción' }] });
    const { wrapper } = make();
    await choose(wrapper, 'SOME');
    expect(boxes(wrapper)).toHaveLength(50);
    expect(wrapper.text()).toContain('Hay 31 más');
    await field(wrapper, 'company-search').setValue('construccion');
    expect(boxes(wrapper)).toEqual(['Ñuñoa Construcción']);
    await field(wrapper, 'company-search').setValue('zzz');
    expect(wrapper.text()).toContain('Ninguna empresa se llama así.');
  });

  it('names them in the publish dialog, the first ones when they are many', async () => {
    const said = async (bulletin: Bulletin) => {
      const { wrapper } = make({ bulletin, stored: bulletin });
      await click(wrapper, 'review');
      return wrapper.get('[data-part="publish-companies"]').text();
    };
    expect(await said(draft({ companies: [norte, sur] }))).toBe('Dentro de esos widgets: Constructora Norte y Edificios Sur');
    expect(await said(draft({ companies: [norte, sur, companies[2]!, { id: 'co4', name: 'Obras Oriente' }] }))).toBe('Dentro de esos widgets: Constructora Norte, Edificios Sur y 2 más');
  });
});
