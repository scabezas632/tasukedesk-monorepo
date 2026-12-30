// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ArticleListItem, CourseListItem } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import CourseList from '../CourseList.vue';

const copy = es.dojo.courses;
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const article = (id: string, title: string, status: ArticleListItem['status'] = 'PUBLISHED'): ArticleListItem => ({ id, title, status, topicIds: [], language: 'es', hasDraft: false, minutes: 3, publishedAt: null, updatedAt: '', updatedBy: null, review: null, translations: [] });
const ARTICLES = [article('x1', 'Entrar'), article('x2', 'Tu perfil'), article('x3', 'Cobros', 'DRAFT'), article('x4', 'Claves'), article('x5', 'Equipos'), article('x6', 'Facturas'), article('x7', 'Obras'), article('x8', 'Planos')];
const course = (id: string, title: string, overrides: Partial<CourseListItem> = {}): CourseListItem => ({
  id, title, status: 'PUBLISHED', languages: ['es'], articleIds: ['x1', 'x2'], certificate: false, image: null, exam: null, finishers: 3, minutes: 3, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: null, ...overrides,
});

function make(courses: CourseListItem[], query = '') {
  const wrapper = mount(CourseList, {
    props: { courses, articles: ARTICLES, productName: 'Mesa de ayuda', query, 'onUpdate:query': (next: string) => void wrapper.setProps({ query: next }) },
    global: { stubs: { NuxtLink } },
  });
  return wrapper;
}
type W = ReturnType<typeof make>;
const cards = (wrapper: W) => wrapper.findAll('[data-part="course"]');
const titles = (wrapper: W): string[] => wrapper.findAll('[data-part="course-title"]').map((link) => link.text());
const steps = (card: ReturnType<typeof cards>[number]): string[] => card.findAll('[data-part="course-step"]').map((step) => step.findAll('[data-part="step-text"] > *').map((line) => line.text()).join(' | '));

describe('the list of courses (ADR-0170 §5, §9)', () => {
  it('says the languages of one the customers read in more than one (ADR-0172 §5)', () => {
    const wrapper = make([course('r1', 'Primeros pasos', { languages: ['es', 'en'] }), course('r2', 'Cobros')]);
    expect(cards(wrapper).map((card) => (card.find('[data-part="course-languages"]').exists() ? card.get('[data-part="course-languages"]').text() : ''))).toEqual(['En español e inglés', '']);
  });

  it('says of each, in the order given, its title as the link, its state and who completed it', () => {
    const wrapper = make([
      course('r1', 'Primeros pasos'),
      course('r2', 'Cobros', { finishers: 0 }),
      course('r3', 'Obra', { finishers: 1 }),
      course('r4', 'Borrador con pasos', { status: 'DRAFT', finishers: 0 }),
      course('r5', 'Vacía', { status: 'DRAFT', articleIds: [], finishers: 0 }),
    ]);
    expect(titles(wrapper)).toEqual(['Primeros pasos', 'Cobros', 'Obra', 'Borrador con pasos', 'Vacía']);
    expect(wrapper.get('[data-part="course-title"]').attributes('href')).toBe('/dojo/courses/r1');
    expect(cards(wrapper).map((card) => card.get('[data-part="state-word"]').text())).toEqual([copy.status.PUBLISHED, copy.status.PUBLISHED, copy.status.PUBLISHED, copy.status.DRAFT, copy.status.DRAFT]);
    const said = cards(wrapper).map((card) => (card.find('[data-part="course-finishers"]').exists() ? card.get('[data-part="course-finishers"]').text() : null));
    expect(said).toEqual(['3 personas lo completaron', copy.nobody, '1 persona lo completó', null, copy.noArticles]);
  });

  it('reads as a list of steps: each article by its title, then the exam and the certificate', () => {
    const [card] = cards(make([course('r1', 'Primeros pasos', { exam: { questionCount: 4 }, certificate: true })]));
    expect(card!.find('ol').exists()).toBe(true);
    expect(steps(card!)).toEqual(['Entrar', 'Tu perfil', `${copy.exam} | 4 preguntas`, `${copy.certificate} | ${copy.certificateName}`]);
  });

  it('shows six steps at most: the first articles, how many more there are, and what ends it', () => {
    const all = ['x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8'];
    const [ended] = cards(make([course('r1', 'Larga', { articleIds: all, exam: { questionCount: 1 }, certificate: true })]));
    expect(steps(ended!)).toEqual(['Entrar', 'Tu perfil', `Cobros | ${copy.unpublished}`, '5 artículos más', `${copy.exam} | 1 pregunta`, `${copy.certificate} | ${copy.certificateName}`]);
    const [plain] = cards(make([course('r2', 'Seis', { articleIds: all.slice(0, 6) })]));
    expect(steps(plain!)).toEqual(['Entrar', 'Tu perfil', `Cobros | ${copy.unpublished}`, 'Claves', 'Equipos', 'Facturas']);
  });

  it('says of an article the customers do not read now that it is not published, in words', () => {
    const [card] = cards(make([course('r1', 'Primeros pasos', { articleIds: ['x3', 'gone'] })]));
    expect(steps(card!)).toEqual([`Cobros | ${copy.unpublished}`, `${es.dojo.course.unknownArticle} | ${copy.unpublished}`]);
  });

  it('invites to add the first article to one without any, opening its editor ready to choose', () => {
    const [card] = cards(make([course('r1', 'Presupuestos', { status: 'DRAFT', articleIds: [], finishers: 0 })]));
    expect(card!.text()).toContain(copy.start);
    expect(card!.find('ol').exists()).toBe(false);
    expect(card!.get('[data-part="course-add-article"]').text()).toBe(copy.addArticle);
    expect(card!.get('[data-part="course-add-article"]').attributes('href')).toBe('/dojo/courses/r1?add=1');
  });

  it('keeps the archived ones in a closed disclosure at the foot, with their number', () => {
    const wrapper = make([course('r1', 'Primeros pasos'), course('r2', 'Vieja', { status: 'ARCHIVED' }), course('r3', 'Antigua', { status: 'ARCHIVED', articleIds: [], finishers: 0 })]);
    const archived = wrapper.get<HTMLDetailsElement>('[data-part="courses-archived"]');
    expect(archived.element.open).toBe(false);
    expect(archived.get('summary').text()).toBe(`${copy.archived} 2`);
    expect(archived.findAll('[data-part="course-title"]').map((link) => link.text())).toEqual(['Vieja', 'Antigua']);
    // An archived one takes no articles.
    expect(wrapper.find('[data-part="course-add-article"]').exists()).toBe(false);
    expect(make([course('r1', 'Primeros pasos')]).find('[data-part="courses-archived"]').exists()).toBe(false);
  });

  it('finds by title in all of them, and says when none matches with a way to clear the search', async () => {
    const all = [course('r1', 'Primeros pasos'), course('r2', 'Facturación', { status: 'ARCHIVED' })];
    const wrapper = make(all, ' facturacion');
    expect(titles(wrapper)).toEqual(['Facturación']);
    expect(wrapper.find('[data-part="courses-archived"]').exists()).toBe(false);
    await wrapper.setProps({ query: 'nada' });
    expect(titles(wrapper)).toEqual([]);
    expect(wrapper.text()).toContain(copy.noMatch);
    await wrapper.get('[data-part="courses-clear"]').trigger('click');
    expect(titles(wrapper)).toEqual(['Primeros pasos', 'Facturación']);
  });

  it('says what a course is for where there is none yet', () => {
    expect(make([]).text()).toContain('Arma el primero de Mesa de ayuda');
  });
});
