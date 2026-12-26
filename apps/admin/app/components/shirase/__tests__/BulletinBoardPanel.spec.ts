// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import BulletinBoardPanel from '../BulletinBoardPanel.vue';
import { catalog, summary } from './bulletin-fixtures';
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
