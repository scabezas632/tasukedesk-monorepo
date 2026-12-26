// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { ArticleIndicator, TicketTopicCount, Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import ArticlesToImprove from '../ArticlesToImprove.vue';
import UncoveredTopics from '../UncoveredTopics.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const global = { stubs: { NuxtLink } };
const NONE = { opened: 0, resolved: 0, unresolved: 0 };
const item = (articleId: string, title: string, over: Partial<ArticleIndicator> = {}): ArticleIndicator => ({ articleId, title, published: true, topicIds: [], shown: 0, ...NONE, tickets: 0, academy: NONE, reviewOn: '2027-06-24', improve: [], ...over });
const copy = es.dojo.indicators;
const mounted: { unmount: () => void }[] = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

const improve = (items: ArticleIndicator[]) => {
  const wrapper = mount(ArticlesToImprove, { props: { articles: items }, global, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
};
const rows = (wrapper: ReturnType<typeof improve>) => wrapper.findAll('[data-part="improve-row"]');

describe('«Qué mejorar» (ADR-0170 §4)', () => {
  it('says why each article is there, and takes to it from its title and from an action that names it', () => {
    const wrapper = improve([item('x1', 'Entrar', { opened: 4, resolved: 2, unresolved: 2, tickets: 2, improve: ['ANSWERS', 'TICKETS'] }), item('x2', 'Factura', { opened: 6, reviewOn: '2026-12-26', improve: ['REVIEW_DUE'] }), item('x3', 'Vieja', { published: false, reviewOn: null, opened: 1, tickets: 1, improve: ['TICKETS'] }), item('x4', 'Sin señales')]);
    expect(wrapper.get('h2').text()).toBe(copy.improve.title);
    expect(wrapper.text()).toContain(copy.improve.text);
    expect(rows(wrapper).map((row) => row.findAll('a').map((link) => [link.text(), link.attributes('href'), link.attributes('aria-label')]))).toEqual([
      [['Entrar', '/dojo/articles/x1', undefined], ['Editar', '/dojo/articles/x1', 'Editar «Entrar»']],
      [['Factura', '/dojo/articles/x2', undefined], ['Revisar', '/dojo/articles/x2', 'Revisar «Factura»']],
      [['Vieja', '/dojo/articles/x3', undefined], ['Ver', '/dojo/articles/x3', 'Ver «Vieja»']],
    ]);
    expect(rows(wrapper)[0]?.text()).toContain('2 de 4 dijeron que no resolvió, y hubo 2 tickets después');
    expect(rows(wrapper)[1]?.text()).toContain('6 lecturas y nadie dijo si sirvió. Hay que revisarlo antes del 26 dic');
  });

  it('shows five at most, then the rest, with the focus on the first of them', async () => {
    const wrapper = improve(Array.from({ length: 8 }, (_, index) => item(`x${index}`, `Artículo ${index}`, { improve: ['REVIEW_DUE'] })));
    expect(rows(wrapper)).toHaveLength(5);
    const more = wrapper.get('button');
    expect(more.text()).toBe('Ver los otros 3');
    await more.trigger('click');
    await flushPromises();
    expect(rows(wrapper)).toHaveLength(8);
    expect(wrapper.find('button').exists()).toBe(false);
    expect(document.activeElement?.textContent.trim()).toBe('Artículo 5');
  });

  it('says in one sentence that there is nothing to improve', () => {
    const wrapper = improve([item('x1', 'Entrar')]);
    expect(wrapper.text()).toContain(copy.improve.none);
    expect(wrapper.find('ul').exists()).toBe(false);
  });
});

describe('«Qué escribir» (ADR-0170 §4)', () => {
  const TOPICS: Topic[] = [
    { id: 't1', productId: 'p1', name: 'Cuenta', parentTopicId: null, depth: 1, archived: false },
    { id: 't2', productId: 'p1', name: 'Clave', parentTopicId: 't1', depth: 2, archived: false },
  ];
  const card = (counts: TicketTopicCount[] | undefined, articles: ArticleIndicator[] = []) => mount(UncoveredTopics, { props: { read: counts && { counts, topics: TOPICS }, articles }, slots: { default: 'leyendo' }, global });

  it('lists each topic with its path and its tickets, and takes to write its article', () => {
    const wrapper = card([{ topicId: 't2', count: 1000, capped: true }, { topicId: 't1', count: 1, capped: false }]);
    expect(wrapper.get('h2').text()).toBe(copy.topics.title);
    expect(wrapper.findAll('[data-part="uncovered-topic"]').map((row) => [row.text().replace(/\s+/g, ' '), row.get('a').attributes('href'), row.get('a').attributes('aria-label')])).toEqual([
      ['Cuenta › Clave1000+ tickets Escribir', '/dojo/articles/new?topic=t2', 'Escribir sobre «Cuenta › Clave»'],
      ['Cuenta1 ticket Escribir', '/dojo/articles/new?topic=t1', 'Escribir sobre «Cuenta»'],
    ]);
  });

  it('tells a period where every topic has its article from one with no tickets', () => {
    expect(card([{ topicId: 't1', count: 3, capped: false }], [item('x1', 'Entrar', { topicIds: ['t1'] })]).text()).toContain(copy.topics.covered);
    expect(card([{ topicId: null, count: 3, capped: false }]).text()).toContain(copy.topics.none);
  });

  it('says in its own card that the topics are not read yet', () => {
    const wrapper = card(undefined);
    expect(wrapper.text()).toContain('leyendo');
    expect(wrapper.text()).not.toContain(copy.topics.none);
  });
});
