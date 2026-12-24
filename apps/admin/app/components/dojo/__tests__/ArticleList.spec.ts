// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ArticleListItem, Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ArticleFilters } from '../../../utils/articles';
import ArticleList from '../ArticleList.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const topic = (id: string, name: string, parentTopicId: string | null = null): Topic => ({ id, productId: 'p1', name, parentTopicId, depth: parentTopicId === null ? 1 : 2, archived: false });
const TOPICS = [topic('t1', 'Cuenta'), topic('t2', 'Clave', 't1')];
const item = (id: string, title: string, overrides: Partial<ArticleListItem> = {}): ArticleListItem => ({ id, title, status: 'PUBLISHED', topicIds: [], language: 'es', hasDraft: false, publishedAt: '2026-12-24T12:00:00.000Z', updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: { agentId: 'a1', displayName: 'Ana' }, ...overrides });

function make(articles: ArticleListItem[], options: { writes?: boolean; filters?: Partial<ArticleFilters> } = {}) {
  const wrapper = mount(ArticleList, {
    props: {
      articles,
      topics: TOPICS,
      productName: 'Mesa de ayuda',
      writes: options.writes ?? true,
      filters: { query: '', state: 'CURRENT', topicId: '', ...options.filters },
      'onUpdate:filters': (filters: ArticleFilters) => void wrapper.setProps({ filters }),
    },
    global: { stubs: { NuxtLink } },
  });
  return wrapper;
}
const titles = (wrapper: ReturnType<typeof make>): string[] => wrapper.findAll('[data-part="article-title"]').map((link) => link.text());

describe('the list of articles (ADR-0170 §9)', () => {
  it('says of each its state in words, its topics by their path, and who edited it last', () => {
    const wrapper = make([item('x1', 'Cambiar la clave', { topicIds: ['t2'], hasDraft: true }), item('x2', 'Factura', { status: 'DRAFT', updatedBy: null })]);
    const [first, second] = wrapper.findAll('[data-part="article"]');
    expect(first!.get('a').attributes('href')).toBe('/dojo/articles/x1');
    expect(first!.text()).toContain(es.dojo.articles.status.PUBLISHED);
    expect(first!.get('[data-part="article-pending"]').text()).toBe(es.dojo.articles.pending);
    expect(first!.text()).toContain('Cuenta › Clave');
    expect(first!.text()).toMatch(/24 dic 2026, \d\d:\d\d, Ana/);
    expect(second!.text()).toContain(es.dojo.articles.status.DRAFT);
    expect(second!.find('[data-part="article-pending"]').exists()).toBe(false);
    expect(second!.text()).toContain(es.dojo.articles.noTopic);
  });

  it('says the language only where the product writes in more than one', () => {
    expect(make([item('x1', 'Uno')]).find('[data-part="article-language"]').exists()).toBe(false);
    expect(make([item('x1', 'Uno'), item('x2', 'Two', { language: 'en' })]).findAll('[data-part="article-language"]').map((line) => line.text())).toEqual(['Español', 'Inglés']);
  });

  it('finds by title, by state and by topic, and says when nothing matches', async () => {
    const wrapper = make([item('x1', 'Cambiar la clave', { topicIds: ['t2'] }), item('x2', 'Factura', { status: 'DRAFT' }), item('x3', 'Vieja', { status: 'ARCHIVED' })]);
    expect(titles(wrapper)).toEqual(['Cambiar la clave', 'Factura']);
    await wrapper.get('[data-part="articles-search"] input').setValue('CLAVE');
    expect(titles(wrapper)).toEqual(['Cambiar la clave']);
    await wrapper.get('[data-part="articles-search"] input').setValue('nada');
    expect(wrapper.text()).toContain(es.dojo.articles.noMatch);
    expect(titles(make([item('x3', 'Vieja', { status: 'ARCHIVED' })], { filters: { state: 'ARCHIVED' } }))).toEqual(['Vieja']);
    expect(titles(make([item('x1', 'Uno', { topicIds: ['t2'] }), item('x2', 'Dos')], { filters: { topicId: 't1' } }))).toEqual(['Uno']);
  });

  it('shows whoever only reads neither states nor a filter for them, and an empty product says what will be here', () => {
    const reader = make([item('x1', 'Uno')], { writes: false });
    expect(reader.find('[data-part="articles-state"]').exists()).toBe(false);
    expect(reader.text()).not.toContain(es.dojo.articles.status.PUBLISHED);
    expect(make([], { writes: false }).text()).toContain('Cuando se publique un artículo de Mesa de ayuda, estará aquí.');
    expect(make([]).text()).toContain('Escribe el primero de Mesa de ayuda');
  });
});
