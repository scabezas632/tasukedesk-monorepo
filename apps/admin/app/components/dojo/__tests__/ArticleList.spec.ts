// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ArticleListItem, ArticleReview, Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { EVERY_ARTICLE } from '../../../utils/articles';
import type { ArticleFilters } from '../../../utils/articles';
import ArticleList from '../ArticleList.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const topic = (id: string, name: string, parentTopicId: string | null = null): Topic => ({ id, productId: 'p1', name, parentTopicId, depth: parentTopicId === null ? 1 : 2, archived: false });
const TOPICS = [topic('t1', 'Cuenta'), topic('t2', 'Clave', 't1')];
const item = (id: string, title: string, overrides: Partial<ArticleListItem> = {}): ArticleListItem => ({ id, title, status: 'PUBLISHED', topicIds: [], language: 'es', hasDraft: false, publishedAt: '2026-12-24T12:00:00.000Z', updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: { agentId: 'a1', displayName: 'Ana' }, review: { owner: { agentId: 'a1', displayName: 'Ana' }, on: '2027-06-24', state: 'CURRENT' }, ...overrides });

function make(articles: ArticleListItem[], options: { writes?: boolean; edits?: boolean; filters?: Partial<ArticleFilters> } = {}) {
  const wrapper = mount(ArticleList, {
    props: {
      articles,
      topics: TOPICS,
      productName: 'Mesa de ayuda',
      writes: options.writes ?? true,
      edits: options.edits ?? false,
      agentId: 'a1',
      filters: { ...EVERY_ARTICLE, ...options.filters },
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

  describe('validity (ADR-0170 §3)', () => {
    const LUIS = { agentId: 'a2', displayName: 'Luis' };
    const review = (state: 'CURRENT' | 'DUE' | 'OVERDUE', on: string, owner: ArticleReview['owner'] = { agentId: 'a1', displayName: 'Ana' }) => ({ review: { owner, on, state } });
    const some = () => [
      item('x1', 'Al día', review('CURRENT', '2027-06-24')),
      item('x2', 'Pronto', review('DUE', '2027-01-02')),
      item('x3', 'Vencido', review('OVERDUE', '2026-12-01')),
      item('x4', 'De Luis', review('OVERDUE', '2026-11-01', LUIS)),
      item('x5', 'De nadie', review('CURRENT', '2027-06-24', null)),
      item('x6', 'Archivado', { status: 'ARCHIVED', review: { owner: null, on: null, state: null } }),
    ];
    const notice = (wrapper: ReturnType<typeof make>, key: string) => wrapper.find(`[data-part="articles-${key}"]`);

    it('says who is in charge of each, and until when it has to be reviewed once that is near or passed', () => {
      const rows = make(some()).findAll('[data-part="article"]');
      expect(rows.map((row) => row.get('[data-part="article-owner"]').text())).toEqual(['Ana', 'Ana', 'Ana', 'Luis', es.dojo.articles.noOwner]);
      expect(rows.map((row) => (row.find('[data-part="article-review"]').exists() ? row.get('[data-part="article-review"]').text() : ''))).toEqual(['', 'Revisar hasta el 2 ene 2027', 'Revisión vencida: 1 dic 2026', 'Revisión vencida: 1 nov 2026', '']);
    });

    it('tells the agent what is theirs to review and shows it, the most overdue first', async () => {
      const wrapper = make(some());
      expect(notice(wrapper, 'mine').text()).toContain('Tienes 2 artículos por revisar.');
      expect(notice(wrapper, 'unowned').exists()).toBe(false);
      await notice(wrapper, 'mine').get('button').trigger('click');
      expect(titles(wrapper)).toEqual(['Vencido', 'Pronto']);
      expect(notice(wrapper, 'mine').exists()).toBe(false);
      await wrapper.get('[data-part="articles-owner"] select').setValue('');
      expect(titles(wrapper)).toEqual(['De Luis', 'Vencido', 'Pronto']);
    });

    it('puts the articles of nobody in sight of an editor, archived ones apart', async () => {
      const wrapper = make(some(), { edits: true });
      expect(notice(wrapper, 'unowned').text()).toContain('Hay un artículo sin responsable.');
      await notice(wrapper, 'unowned').get('button').trigger('click');
      expect(titles(wrapper)).toEqual(['De nadie']);
    });

    it('says nothing of it to whoever only reads', () => {
      const reader = make([item('x1', 'Uno', { review: null })], { writes: false });
      expect(reader.find('[data-part="article-owner"]').exists()).toBe(false);
      expect(reader.find('[data-part="articles-owner"]').exists()).toBe(false);
      expect(reader.find('.notice').exists()).toBe(false);
    });
  });
});
