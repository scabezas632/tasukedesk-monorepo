// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import BulletinBoardPanel from '../BulletinBoardPanel.vue';
import { catalog, maintenance, person, summary } from './bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';

const NuxtLink = { props: ['to'], template: '<a :href="typeof to === \'string\' ? to : to.path + \'?publish=1\'"><slot /></a>' };
const NOW = Date.parse('2026-12-26T10:55:00.000Z');
const board = { open: [summary()], drafts: [summary({ id: 'd1', publishedAt: null, lastUpdate: null, title: 'Lentitud', createdBy: { agentId: 'a2', displayName: 'Olga Reyes' } })], closedCount: 18 };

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
    const nothing = { open: [], drafts: [], closedCount: 0 };
    const admin = make({ catalog: empty, board: nothing, administers: true });
    expect(admin.findAll('[data-part="step"]')).toHaveLength(3);
    expect(admin.findAll('a').map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Agregar componentes', '/shirase/components'],
      ['Ir a Personas', '/platform/agents'],
    ]);
    expect(make({ catalog: empty, board: nothing }).findAll('a')).toEqual([]);
  });

  it('invites to write the first one when there are components and nothing was written', () => {
    const wrapper = make({ board: { open: [], drafts: [], closedCount: 0 } });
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
