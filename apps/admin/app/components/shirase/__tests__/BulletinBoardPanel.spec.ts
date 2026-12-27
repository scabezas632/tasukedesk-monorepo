// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BulletinSummary } from '@tasuke/sdk';
import type { BulletinOutcome } from '../../../composables/useBulletins';
import { toasts } from '../../../utils/toasts';
import BulletinBoardPanel from '../BulletinBoardPanel.vue';
import { alertsSummary, catalog, maintenance, person, prepared, summary } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';

const NuxtLink = { props: ['to'], template: '<a :href="typeof to === \'string\' ? to : to.path + \'?publish=1\'"><slot /></a>' };
const NOW = Date.parse('2026-12-26T10:55:00.000Z');
const board = { open: [summary()], drafts: [summary({ id: 'd1', publishedAt: null, lastUpdate: null, title: 'Lentitud', createdBy: { agentId: 'a2', displayName: 'Olga Reyes' } })], closedCount: 18, discardedCount: 0 };

const make = (props: Record<string, unknown> = {}) =>
  mount(BulletinBoardPanel, { props: { board, catalog, publishes: true, drafts: true, administers: false, now: NOW, ...props } as never, global: { stubs: { NuxtLink } } });
beforeAll(() => setDisplayTimeZone('UTC'));
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the list of bulletins', () => {
  it('shows one card per group with its state in words and its open incidents', () => {
    const cards = make().findAll('[data-part="state-card"]');
    expect(cards.map((card) => card.text())).toEqual(['iBuilder Caído1 incidente abierto', 'Agilice OperativoSin incidentes abiertos']);
  });

  it('says of an open one its impact, stage, since when, components, last update and silence', () => {
    const card = make().get('[data-part="open-card"]');
    expect(card.text()).toContain('Caído');
    expect(card.text()).toContain('Identificado');
    expect(card.text()).toContain('Desde las 09:12, hace 1 h 43 min');
    expect(card.text()).toContain('iBuilder · Ingreso');
    expect(card.text()).toContain('Encontramos la causa.');
    expect(card.text()).toContain('Última actualización a las 10:00, Grace Hopper');
    expect(card.text()).toContain('Hace 55 min sin novedades');
    expect(card.findAll('a').map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Publicar actualización', '/shirase/bulletins/b1?publish=1'],
      ['Ver comunicado', '/shirase/bulletins/b1'],
    ]);
  });

  it('offers to publish an update only to who publishes', () => {
    expect(make({ publishes: false }).get('[data-part="open-card"]').text()).not.toContain('Publicar actualización');
  });

  it('lists the drafts with who wrote them, and how many are closed', () => {
    const wrapper = make();
    expect(wrapper.get('[data-part="draft-row"]').text()).toContain('Borrador de Olga Reyes, sin publicar');
    expect(wrapper.get('[data-part="draft-row"]').text()).toContain('Seguir escribiendo');
    expect(wrapper.get('[data-part="closed-row"]').text()).toContain('18 comunicados cerrados');
    expect(wrapper.get('[data-part="closed-row"] a').attributes('href')).toBe('/shirase/bulletins/closed');
    expect(make({ drafts: false }).get('[data-part="draft-row"]').text()).not.toContain('Seguir escribiendo');
  });

  it('shows the three steps with their actions only to the administrator while there is no component', () => {
    const empty = { ...catalog, groups: [] };
    const nothing = { open: [], drafts: [], closedCount: 0, discardedCount: 0 };
    const admin = make({ catalog: empty, board: nothing, administers: true });
    expect(admin.findAll('[data-part="step"]')).toHaveLength(3);
    expect(admin.findAll('a').map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Agregar componentes', '/shirase/components'],
      ['Ir a Personas', '/platform/agents'],
    ]);
    expect(make({ catalog: empty, board: nothing }).findAll('a')).toEqual([]);
  });

  it('invites to write the first one when there are components and nothing was written', () => {
    const wrapper = make({ board: { open: [], drafts: [], closedCount: 0, discardedCount: 0 } });
    expect(wrapper.text()).toContain('Aún no hay comunicados');
    expect(wrapper.find('[data-part="state-card"]').exists()).toBe(true);
    expect(make({ board: { open: [], drafts: [], closedCount: 1 } }).text()).toContain('No hay incidentes abiertos.');
  });
});

describe('the maintenances in the list', () => {
  const list = (open: ReturnType<typeof summary>[]) => make({ board: { open, drafts: board.drafts, closedCount: 0 } });
  const hours = (startsAt: string, endsAt: string) => ({ schedule: { startsAt: `2026-12-26T${startsAt}:00.000Z`, endsAt: `2026-12-26T${endsAt}:00.000Z`, visibleFrom: null } });
  const cards = (wrapper: ReturnType<typeof make>) => wrapper.findAll('[data-part="state-card"]').map((card) => card.text());

  it('says in the card of a group without incidents when its next one is, or until when it goes on', () => {
    expect(cards(list([maintenance(), summary()]))).toEqual(['iBuilder Caído1 incidente abierto', 'Agilice OperativoMantención el sábado 2 de enero, 22:00']);
    expect(cards(list([maintenance({ stage: 'IN_PROGRESS', ...hours('10:00', '23:30') })]))[1]).toContain('Mantención en curso, hasta las 23:30');
    expect(cards(list([maintenance({ stage: 'IN_PROGRESS', ...hours('09:00', '10:30') })]))[1]).toMatch(/Mantención en curso$/);
  });

  it('lists a scheduled one before the drafts, with its components and when it is', () => {
    const wrapper = list([summary(), maintenance()]);
    expect(wrapper.findAll('[data-part="open-card"]')).toHaveLength(1);
    expect(wrapper.findAll('[data-part$="-row"]').map((row) => row.attributes('data-part'))).toEqual(['planned-row', 'draft-row']);
    const row = wrapper.get('[data-part="planned-row"]');
    expect(row.text()).toContain('Mantención de documentos');
    expect(row.text()).toContain('Agilice · Documentos. Sábado 2 de enero, 22:00 a 23:30');
    expect(row.text()).toContain('Programada');
    expect(row.get('a').text()).toBe('Abrir');
    expect(row.get('a').attributes('href')).toBe('/shirase/bulletins/m1');
  });

  it('says which one did not start at its hour', () => {
    expect(list([maintenance(hours('10:30', '12:00'))]).get('[data-part="planned-row"] [data-part="late"]').text()).toBe('Debía empezar hoy, 10:30');
    expect(list([maintenance()]).find('[data-part="late"]').exists()).toBe(false);
  });

  it('shows one in progress as a card after the incidents, until when and with no impact', () => {
    const lastUpdate = { id: 'u2', stage: 'IN_PROGRESS' as const, text: 'Empezamos.', at: '2026-12-26T10:00:00.000Z', author: person, editedAt: null };
    const wrapper = list([maintenance({ stage: 'IN_PROGRESS', lastUpdate, ...hours('10:00', '23:30') }), summary()]);
    const [first, second] = wrapper.findAll('[data-part="open-card"]').map((card) => card.text());
    expect(first).toContain('No se puede ingresar a iBuilder');
    expect(second).toContain('En curso');
    expect(second).toContain('Hasta las 23:30');
    expect(second).toContain('Publicar actualización');
    expect(second).not.toContain('Con problemas');
    expect(second).not.toContain('sin novedades');
    expect(wrapper.find('[data-part="planned-row"]').exists()).toBe(false);
  });

  it('says which one did not end at its hour', () => {
    const card = list([maintenance({ stage: 'IN_PROGRESS', ...hours('09:00', '10:30') })]).get('[data-part="open-card"]');
    expect(card.get('[data-part="late"]').text()).toBe('Debía terminar hoy, 10:30');
    expect(card.text()).not.toContain('Hasta las');
  });

  it('says of a bulletin for some companies how many they are', () => {
    const wrapper = list([summary({ companyCount: 1 }), maintenance({ companyCount: 3 })]);
    expect(wrapper.get('[data-part="open-card"]').text()).toContain('Solo 1 empresa');
    expect(wrapper.get('[data-part="planned-row"]').text()).toContain('Solo 3 empresas');
    const unfinished = make({ board: { ...board, drafts: [summary({ publishedAt: null, companyCount: 0 })] } });
    expect(unfinished.get('[data-part="draft-row"]').text()).toContain('Solo algunas empresas');
    expect(make().text()).not.toContain('empresa');
  });

  it('says that no incident is open when the only open one is a maintenance to come', () => {
    expect(list([maintenance()]).text()).toContain('No hay incidentes abiertos.');
  });
});

describe('the people an incident affects', () => {
  const card = (affectedCount: number | null) => make({ board: { open: [summary({ affectedCount })], drafts: [], closedCount: 0 } }).get('[data-part="open-card"]');

  it('says how many, once, as a term and its value', () => {
    const lists = card(23).findAll('dl');
    expect(lists).toHaveLength(1);
    expect(lists[0]!.get('dt').text()).toBe('personas afectadas');
    expect(lists[0]!.get('dd').text()).toBe('23');
    expect(card(1).get('dl dt').text()).toBe('persona afectada');
  });

  // A phone has no room at the right: the styles show the one or the other.
  it('says it again in the line of the last update, for a phone', () => {
    expect(card(23).get('.open__meta').text()).toMatch(/^Última actualización .+\. 23 personas$/);
    expect(card(1).get('.open__meta').text()).toMatch(/\. 1 persona$/);
  });

  it.each([0, null])('says nothing with %s', (affectedCount) => {
    expect(card(affectedCount).find('dl').exists()).toBe(false);
    expect(card(affectedCount).text()).not.toContain('afectada');
  });
});

describe('how many tickets are linked to an open one', () => {
  const card = (affectedCount: number | null, linkedTicketCount: number) => make({ board: { open: [summary({ affectedCount, linkedTicketCount })], drafts: [], closedCount: 0 } }).get('[data-part="open-card"]');

  it('writes the second figure beside the first, and both in the line of the last update', () => {
    const both = card(23, 7);
    expect(both.findAll('dd').map((figure) => figure.text())).toEqual(['23', '7']);
    expect(both.findAll('dt').map((term) => term.text())).toEqual(['personas afectadas', 'tickets vinculados']);
    expect(both.get('.open__counted').text()).toBe('. 23 personas, 7 tickets');
    expect(both.classes()).toContain('open--counted');
  });

  it('writes one alone, in the singular, and none with neither', () => {
    const one = card(null, 1);
    expect(one.findAll('dd').map((figure) => figure.text())).toEqual(['1']);
    expect(one.get('dt').text()).toBe('ticket vinculado');
    expect(one.get('.open__counted').text()).toBe('. 1 ticket');
    expect(one.classes()).toContain('open--counted');
    expect(card(0, 0).find('dl').exists()).toBe(false);
  });
});

describe('the drafts to review', () => {
  type Discard = (draft: BulletinSummary) => Promise<BulletinOutcome>;
  const PART = '[data-part="to-review"]';
  const list = (drafts: BulletinSummary[], props: Record<string, unknown> = {}) => make({ board: { ...board, drafts }, now: Date.parse('2026-12-26T09:16:00.000Z'), ...props });
  const recovered = (over: Partial<BulletinSummary> = {}) =>
    prepared({
      id: 'd3',
      title: '',
      components: [],
      alerts: alertsSummary({ services: { names: ['legacy-sync'], more: 0 }, total: 1, active: 0, firstFiredAt: '2026-12-26T08:05:00.000Z', recoveredAt: '2026-12-26T08:20:00.000Z', discardsAt: '2026-12-27T08:20:00.000Z' }),
      ...over,
    });
  const links = (wrapper: ReturnType<typeof make>) => wrapper.get(PART).findAll('a').map((link) => [link.text(), link.attributes('href')]);

  it('come before everything else: what failed, since when, what a customer notices and who said it', () => {
    const wrapper = list([prepared()]);
    expect(wrapper.findAll('h2')[0]!.text()).toBe('Por revisar');
    const card = wrapper.get('[data-part="alert-card"]');
    for (const said of ['Alerta activa', 'Desde las 09:12, hace 4 min', 'Problemas en Ingreso y App Onsite', 'iBuilder · Ingreso, App Onsite', 'New Relic avisó por']) expect(card.text()).toContain(said);
    expect(card.findAll('[data-part="service"]').map((name) => name.text())).toEqual(['ibuilder-auth', 'onsite-gateway']);
    expect(links(wrapper)).toEqual([['Revisar y publicar', '/shirase/bulletins/d2']]);
  });

  it('say in a line that one recovered, and when it goes away by itself', () => {
    const wrapper = list([recovered(), prepared()]);
    expect(wrapper.get(PART).findAll('[data-part="alert-card"], [data-part="recovered-row"]').map((row) => row.attributes('data-part'))).toEqual(['alert-card', 'recovered-row']);
    const row = wrapper.get('[data-part="recovered-row"]');
    expect(row.text()).toContain('Sin componente');
    expect(row.text()).toContain('New Relic avisó por legacy-sync a las 08:05 y se recuperó a las 08:20. Se descarta solo mañana.');
    expect(row.text()).toContain('Recuperado');
    expect(row.get('a').text()).toBe('Revisar');
  });

  it('say the day of what was not today, and the hour of what goes away today', () => {
    const alerts = alertsSummary({ sources: ['New Relic', 'Grafana'], active: 0, firstFiredAt: '2026-12-25T22:05:00.000Z', recoveredAt: '2026-12-25T22:20:00.000Z', discardsAt: '2026-12-26T22:20:00.000Z' });
    expect(list([prepared({ alerts })]).get('[data-part="recovered-row"]').text()).toContain(
      'New Relic y Grafana avisaron por ibuilder-auth y onsite-gateway ayer a las 22:05 y se recuperaron ayer a las 22:20. Se descarta solo hoy a las 22:20.',
    );
  });

  it('name a few services and count the rest', () => {
    const services = { names: ['a-api', 'b-api', 'c-api'], more: 4 };
    expect(list([prepared({ alerts: alertsSummary({ services }) })]).get('[data-part="alert-card"]').text()).toContain('y 4 más');
    expect(list([recovered({ alerts: { ...recovered().alerts!, services } })]).get('[data-part="recovered-row"]').text()).toContain('por a-api, b-api, c-api y 4 más a las 08:05 y se recuperaron');
  });

  it('are those that nobody wrote, and those of a person while an alert of theirs is active', () => {
    const wrapper = list([
      prepared({ id: 'saved', title: 'Lo guardó alguien' }),
      prepared({ id: 'theirs', title: 'Con alerta', createdBy: person }),
      recovered({ id: 'calm', title: 'Ya se recuperó', createdBy: person }),
      summary({ id: 'plain', title: 'Lentitud', publishedAt: null, lastUpdate: null }),
    ]);
    expect(wrapper.findAll('[data-part="alert-card"] h3').map((title) => title.text())).toEqual(['Lo guardó alguien', 'Con alerta']);
    expect(wrapper.find('[data-part="recovered-row"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-part="draft-row"] .cfg-strong').map((title) => title.text())).toEqual(['Ya se recuperó', 'Lentitud']);
  });

  it('are not there while nothing waits, and leave no draft below when all of them do', () => {
    expect(make().find(PART).exists()).toBe(false);
    const wrapper = make({ board: { open: [], drafts: [prepared()], closedCount: 0, discardedCount: 0 } });
    expect(wrapper.findAll('[data-part="draft-row"]')).toEqual([]);
    expect(wrapper.text()).toContain('No hay incidentes abiertos.');
  });

  it('offer what each one may do: publish, only write, or only read', () => {
    const offered = (props: Record<string, unknown>) => {
      const wrapper = list([prepared(), recovered()], props);
      return [...links(wrapper).map(([word]) => word), wrapper.findAll('[data-part="discard"]').length];
    };
    expect(offered({})).toEqual(['Revisar y publicar', 'Revisar', 1]);
    expect(offered({ publishes: false })).toEqual(['Revisar', 'Revisar', 1]);
    expect(offered({ publishes: false, drafts: false })).toEqual(['Abrir', 'Abrir', 0]);
  });

  it('are discarded after asking, saying what happens with the alerts that are still active', async () => {
    const discard = vi.fn<Discard>(() => Promise.resolve({ ok: true }));
    const wrapper = list([prepared()], { discard });
    await wrapper.get('[data-part="discard"]').trigger('click');
    const dialog = wrapper.get('dialog[open]');
    expect(dialog.text()).toContain('¿Descartar el borrador?');
    expect(dialog.text()).toContain('Ningún cliente lo vio. Queda en «Descartados».');
    expect(dialog.text()).toContain('Las alertas siguen activas, pero no crearán otro borrador hasta que se recuperen y vuelvan a fallar.');
    expect(discard).not.toHaveBeenCalled();
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
    expect(discard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'd2', version: 1 }));
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    const one = list([prepared({ alerts: alertsSummary({ active: 1 }) })]);
    await one.get('[data-part="discard"]').trigger('click');
    expect(one.get('dialog[open]').text()).toContain('La alerta sigue activa, pero no creará otro borrador hasta que se recupere y vuelva a fallar.');
  });

  it('say in the question that another alert came meanwhile, and how many are active now', async () => {
    const one = prepared({ alerts: alertsSummary({ total: 1, active: 1 }) });
    const wrapper = list([one]);
    await wrapper.get('[data-part="discard"]').trigger('click');
    expect(wrapper.get('dialog[open]').text()).toContain('La alerta sigue activa');
    await wrapper.setProps({ board: { ...board, drafts: [{ ...one, alerts: alertsSummary({ total: 2, active: 2 }) }] } });
    expect(wrapper.get('dialog[open] [data-part="joined"]').text()).toBe('Acaba de llegar una alerta a este borrador. Míralo antes de descartarlo.');
    expect(wrapper.get('dialog[open]').text()).toContain('Las alertas siguen activas');
  });

  it('say that one changed meanwhile and take the next answer as it is now', async () => {
    const discard = vi.fn<Discard>(() => Promise.resolve({ ok: false, code: 'CONCURRENT_MODIFICATION' }));
    const wrapper = list([prepared()], { discard });
    await wrapper.get('[data-part="discard"]').trigger('click');
    // The page reads the list again before it answers.
    discard.mockImplementationOnce(async () => {
      await wrapper.setProps({ board: { ...board, drafts: [prepared({ version: 2 })] } });
      return { ok: false, code: 'CONCURRENT_MODIFICATION' };
    });
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('dialog[open]').text()).toContain('El borrador cambió mientras lo mirabas. Si aún quieres descartarlo, inténtalo de nuevo.');
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
    expect(discard.mock.calls.map(([{ version }]) => version)).toEqual([1, 2]);
  });

  it('are asked for again as they were when nobody knows what became of the answer', async () => {
    const discard = vi.fn<Discard>();
    const wrapper = list([prepared()], { discard });
    discard.mockImplementation(async () => {
      await wrapper.setProps({ board: { ...board, drafts: [prepared({ version: 2, alerts: alertsSummary({ total: 3, active: 3 }) })] } });
      return { ok: false, code: 'UNKNOWN' };
    });
    await wrapper.get('[data-part="discard"]').trigger('click');
    for (let time = 0; time < 2; time += 1) {
      await wrapper.get('dialog[open] form').trigger('submit');
      await flushPromises();
    }
    expect(wrapper.get('dialog[open]').find('[data-part="joined"]').exists()).toBe(true);
    expect(discard.mock.calls.map(([{ version }]) => version)).toEqual([1, 1]);
  });

  it('say why it was not discarded to who had closed the question, and open nothing again', async () => {
    toasts.value = [];
    let answer: (outcome: BulletinOutcome) => void = () => undefined;
    const wrapper = list([prepared()], { discard: () => new Promise<BulletinOutcome>((resolve) => (answer = resolve)) });
    await wrapper.get('[data-part="discard"]').trigger('click');
    await wrapper.get('dialog[open] form').trigger('submit');
    await wrapper.get('dialog[open] [data-part="cancel"]').trigger('click');
    answer({ ok: false, code: 'BULLETIN_NOT_ALLOWED' });
    await flushPromises();
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(toasts.value.map(({ message }) => message)).toEqual(['No tienes permiso para hacer esto con los comunicados.']);
  });

  it('take the focus to the title of what is left, since the card that had it is gone', async () => {
    const wrapper = mount(BulletinBoardPanel, {
      props: { board: { ...board, drafts: [prepared()] }, catalog, publishes: true, drafts: true, administers: false, now: NOW, discard: () => Promise.resolve({ ok: true }) } as never,
      global: { stubs: { NuxtLink } },
      attachTo: document.body,
    });
    await wrapper.setProps({
      discard: async () => {
        await wrapper.setProps({ board: { ...board, drafts: [] } });
        return { ok: true };
      },
    });
    await wrapper.get('[data-part="discard"]').trigger('click');
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
    expect(document.activeElement?.textContent.trim()).toBe('Abiertos');
  });

  it('close the question about one that is gone, and say why', async () => {
    toasts.value = [];
    const wrapper = list([prepared()], {
      discard: async () => {
        await wrapper.setProps({ board: { ...board, drafts: [] } });
        return { ok: false, code: 'BULLETIN_DISCARDED' };
      },
    });
    await wrapper.get('[data-part="discard"]').trigger('click');
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(toasts.value.map(({ kind, message }) => [kind, message])).toEqual([['error', 'Este borrador ya se descartó: no se puede cambiar ni publicar.']]);
  });
});

describe('the way to what is over', () => {
  const row = (closedCount: number, discardedCount: number) => make({ board: { open: [], drafts: [], closedCount, discardedCount } }).get('[data-part="closed-row"]');

  it('is there with only discarded drafts too, and takes to them', () => {
    expect(row(0, 1).text()).toContain('1 borrador descartado');
    expect(row(0, 3).text()).toContain('3 borradores descartados');
    expect(row(0, 3).get('a').attributes('href')).toBe('/shirase/bulletins/closed?tab=discarded');
    expect(row(2, 3).text()).toContain('2 comunicados cerrados');
    expect(row(2, 3).get('a').attributes('href')).toBe('/shirase/bulletins/closed');
  });
});
