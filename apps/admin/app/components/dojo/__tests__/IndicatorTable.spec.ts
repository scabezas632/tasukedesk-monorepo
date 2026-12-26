// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ArticleIndicator } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import IndicatorTable from '../IndicatorTable.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const NONE = { opened: 0, resolved: 0, unresolved: 0 };
const item = (articleId: string, title: string, over: Partial<ArticleIndicator> = {}): ArticleIndicator => ({ articleId, title, published: true, topicIds: [], shown: 0, ...NONE, tickets: 0, academy: NONE, reviewOn: '2027-06-24', improve: [], ...over });
const ITEMS = [item('x1', 'Cambiar la clave', { shown: 40, opened: 9, resolved: 2, unresolved: 1, tickets: 3, academy: { opened: 2, resolved: 0, unresolved: 0 } }), item('x2', 'Factura', { published: false, academy: { opened: 5, resolved: 3, unresolved: 1 } })];
const copy = es.dojo.indicators;
const table = (items = ITEMS) => mount(IndicatorTable, { props: { items }, global: { stubs: { NuxtLink } } });
const text = (cells: { text: () => string }[]) => cells.map((cell) => cell.text().replace(/\s+/g, ' '));

describe('article by article (ADR-0170 §3, §4)', () => {
  it('is closed until asked for, by a button that says what it does and what it opens', async () => {
    const wrapper = table();
    expect(wrapper.get('h2').text()).toBe(copy.table.title);
    expect(wrapper.text()).toContain('2 artículos');
    const button = wrapper.get('button');
    expect([button.text(), button.attributes('aria-expanded')]).toEqual([copy.table.show, 'false']);
    const panel = wrapper.get(`[id="${button.attributes('aria-controls') ?? ''}"]`);
    expect(panel.attributes('style')).toContain('display: none');
    await button.trigger('click');
    expect([button.text(), button.attributes('aria-expanded')]).toEqual([copy.table.hide, 'true']);
    expect(panel.attributes('style') ?? '').not.toContain('display: none');
  });

  it('keeps the two places apart under their names, one row per article', () => {
    const wrapper = table();
    const [groups, columns] = wrapper.findAll('thead tr');
    expect(groups?.findAll('th').map((cell) => [cell.text(), cell.attributes('scope'), cell.attributes('colspan')])).toEqual([
      [copy.table.article, 'col', undefined],
      [copy.suggested, 'colgroup', '5'],
      [copy.academy.title, 'colgroup', '3'],
    ]);
    expect(text(columns?.findAll('th') ?? [])).toEqual([copy.table.shown, copy.table.opened, copy.table.resolved, copy.table.unanswered, copy.table.tickets, copy.table.opened, copy.table.helped, copy.table.unanswered]);
    expect(wrapper.findAll('[data-part="indicators-row"]').map((row) => text(row.findAll('th, td')))).toEqual([
      ['Cambiar la clave', '40', '9', '67 % 2 de 3', '6', '3', '2', '—Sin datos', '2'],
      [`Factura ${copy.table.unpublished}`, '0', '0', '—Sin datos', '0', '0', '5', '75 % 3 de 4', '1'],
    ]);
    expect(wrapper.get('[data-part="indicators-row"] a').attributes('href')).toBe('/dojo/articles/x1');
    expect(wrapper.text()).toContain(copy.table.note);
  });

  it('scrolls in a region of its own that the keyboard reaches, named as the table', () => {
    const region = table().get('[role="region"]');
    expect(region.attributes('tabindex')).toBe('0');
    expect(region.attributes('aria-labelledby')).toBeTruthy();
  });
});
