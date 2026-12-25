// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ArticleIndicator, ArticleIndicators, TicketTopicCount, Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import ArticleIndicatorsReport from '../ArticleIndicators.vue';
import UncoveredTopics from '../UncoveredTopics.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const UNREAD = { opened: 0, resolved: 0, unresolved: 0 };
const NOTHING = { shown: 0, ...UNREAD, tickets: 0, academy: UNREAD };
const item = (articleId: string, title: string, overrides: Partial<ArticleIndicator> = {}): ArticleIndicator => ({ articleId, title, published: true, topicIds: [], ...NOTHING, ...overrides });
const KEYS = item('x1', 'Cambiar la clave', { shown: 40, opened: 9, resolved: 2, unresolved: 1, tickets: 3 });

function report(indicators: Partial<ArticleIndicators> = {}, settingsTo?: string) {
  const value: ArticleIndicators = { suggestsArticles: true, totals: { ...NOTHING, shown: 42, opened: 10, resolved: 2, unresolved: 1, tickets: 3 }, items: [KEYS, item('x2', 'Factura', { shown: 2, opened: 1 })], ...indicators };
  return mount(ArticleIndicatorsReport, { props: { indicators: value, productName: 'Mesa de ayuda', settingsTo }, global: { stubs: { NuxtLink } } });
}
type Wrapper = ReturnType<typeof report>;
const part = (wrapper: Wrapper, name: string): string => wrapper.get(`[data-part="${name}"]`).text().replace(/\s+/g, ' ');
const tile = (wrapper: Wrapper, name: string): string[] => wrapper.findAll(`[data-part="${name}"] > *`).map((line) => line.text());
const rows = (wrapper: Wrapper, section: 'suggested' | 'academy' = 'suggested'): string[][] =>
  wrapper.findAll(`[data-part="indicators-${section}"] [data-part="indicators-row"]`).map((row) => row.findAll('th, td').map((cell) => cell.text().replace(/\s+/g, ' ')));
const copy = es.dojo.indicators;

describe('the report of the indicators (ADR-0170 §4)', () => {
  it('says what was shown, opened and answered, who left without answering, and the tickets that came after', () => {
    const wrapper = report();
    expect(tile(wrapper, 'indicators-shown')).toEqual([copy.tiles.shown.label, '42', copy.tiles.shown.hint]);
    expect(tile(wrapper, 'indicators-opened')[1]).toBe('10');
    expect(tile(wrapper, 'indicators-resolved')).toEqual([copy.tiles.resolved.label, '67 %', '2 de 3 respuestas']);
    expect(tile(wrapper, 'indicators-unanswered')).toEqual([copy.tiles.unanswered.label, '7', copy.tiles.unanswered.hint]);
    expect(tile(wrapper, 'indicators-tickets')[1]).toBe('3');
  });

  it('says the same of each article, which opens from its title', () => {
    const wrapper = report();
    expect(rows(wrapper)).toEqual([
      ['Cambiar la clave', '40', '9', '67 % 2 de 3', '6', '3'],
      ['Factura', '2', '1', '—Sin datos', '1', '0'],
    ]);
    expect(wrapper.get('[data-part="indicators-row"] a').attributes('href')).toBe('/dojo/articles/x1');
  });

  it('marks an article the customers no longer read', () => {
    expect(rows(report({ items: [{ ...KEYS, published: false }] }))[0]?.[0]).toBe(`Cambiar la clave ${copy.table.unpublished}`);
  });

  it('shows no percentage while nobody has answered, instead of a 0', () => {
    const resolved = part(report({ totals: { ...NOTHING, shown: 4, opened: 2 } }), 'indicators-resolved');
    expect(resolved).toContain(es.config.satisfactionReport.noData);
    expect(resolved).not.toContain('0');
  });

  it('says in words that nothing was shown in the period, or that nothing is published yet, instead of a row of zeros', () => {
    const quiet = report({ totals: NOTHING, items: [item('x1', 'Cambiar la clave')] });
    expect(quiet.text()).toContain(copy.empty.title);
    expect(quiet.findAll('dl, table')).toHaveLength(0);
    const unwritten = report({ totals: NOTHING, items: [] });
    expect(unwritten.text()).toContain(copy.unwritten.title);
    expect(unwritten.text()).toContain('Mesa de ayuda');
  });

  it('says that the product does not suggest its articles, with the way to the setting only for its administrator', () => {
    const off = { suggestsArticles: false, totals: NOTHING, items: [item('x1', 'Cambiar la clave')] };
    const administered = report(off, '/dojo/settings');
    expect(administered.text()).toContain(copy.off.title);
    expect(administered.get('a').attributes('href')).toBe('/dojo/settings');
    expect(report(off).find('a').exists()).toBe(false);
  });

  it('keeps the figures of when it did suggest them, and says so', () => {
    const wrapper = report({ suggestsArticles: false });
    expect(part(wrapper, 'indicators-off')).toContain(copy.off.notice.replace('{product}', 'Mesa de ayuda'));
    expect(rows(wrapper)).toHaveLength(2);
    expect(report().find('[data-part="indicators-off"]').exists()).toBe(false);
  });
});

describe('what the customers read in the academy (ADR-0170 §3)', () => {
  const INVOICE = item('x2', 'Factura', { academy: { opened: 2, resolved: 0, unresolved: 0 } });
  const read = { totals: { ...NOTHING, academy: { opened: 7, resolved: 3, unresolved: 1 } }, items: [INVOICE, item('x1', 'Cambiar la clave', { academy: { opened: 5, resolved: 3, unresolved: 1 } })] };

  it('is counted apart, whether or not the widget suggests articles', () => {
    const wrapper = report({ suggestsArticles: false, ...read });
    expect(tile(wrapper, 'academy-opened')).toEqual([copy.academy.tiles.opened.label, '7', copy.academy.tiles.opened.hint]);
    expect(tile(wrapper, 'academy-resolved')).toEqual([copy.academy.tiles.resolved.label, '75 %', '3 de 4 respuestas']);
    expect(tile(wrapper, 'academy-unanswered')).toEqual([copy.academy.tiles.unanswered.label, '3', copy.academy.tiles.unanswered.hint]);
    expect(wrapper.get('[data-part="indicators-suggested"]').text()).toContain(copy.off.title);
  });

  it('is told of each article too, the most opened first', () => {
    expect(rows(report(read), 'academy')).toEqual([
      ['Cambiar la clave', '5', '75 % 3 de 4', '1'],
      ['Factura', '2', '—Sin datos', '2'],
    ]);
  });

  it('is told in words while nobody has opened any, with what puts the academy in the product', () => {
    const academy = report().get('[data-part="indicators-academy"]');
    expect(academy.findAll('dl, table')).toHaveLength(0);
    expect(academy.text()).toContain(copy.academy.empty.title);
    expect(academy.text()).toContain('<tasuke-academy>');
  });

  it('lists an article the customers no longer read only where it was read', () => {
    const [here, there] = [{ ...KEYS, published: false }, { ...INVOICE, published: false }];
    const wrapper = report({ totals: { ...NOTHING, shown: 40, academy: { opened: 2, resolved: 0, unresolved: 0 } }, items: [here, there] });
    expect([rows(wrapper), rows(wrapper, 'academy')].map((table) => table.map(([title]) => title))).toEqual([[`Cambiar la clave ${copy.table.unpublished}`], [`Factura ${copy.table.unpublished}`]]);
  });
});

describe('the topics without an article (ADR-0170 §4)', () => {
  const TOPICS: Topic[] = [
    { id: 't1', productId: 'p1', name: 'Cuenta', parentTopicId: null, depth: 1, archived: false },
    { id: 't2', productId: 'p1', name: 'Clave', parentTopicId: 't1', depth: 2, archived: false },
  ];
  const card = (counts: TicketTopicCount[], articles: ArticleIndicator[] = []) => mount(UncoveredTopics, { props: { counts, topics: TOPICS, articles } });

  it('lists each with its path and its tickets, and says when there are more than were counted', () => {
    const wrapper = card([{ topicId: 't2', count: 1000, capped: true }, { topicId: 't1', count: 1, capped: false }]);
    expect(wrapper.findAll('[data-part="uncovered-topic"]').map((row) => row.findAll('span').map((cell) => cell.text()))).toEqual([['Cuenta › Clave', '1000+ tickets'], ['Cuenta', '1 ticket']]);
  });

  it('tells a period where every topic has its article from one with no tickets', () => {
    const covered = card([{ topicId: 't1', count: 3, capped: false }], [item('x1', 'Entrar', { topicIds: ['t1'] })]);
    expect(covered.text()).toContain(copy.topics.covered);
    expect(card([{ topicId: null, count: 3, capped: false }]).text()).toContain(copy.topics.none);
  });
});
