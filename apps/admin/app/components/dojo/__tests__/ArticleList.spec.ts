// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleListItem, ArticleReview, TicketTopicCount, Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { EVERY_ARTICLE } from '../../../utils/article-list';
import type { ArticleSelection } from '../../../utils/article-list';
import { setDisplayTimeZone } from '../../../utils/format';
import ArticleList from '../ArticleList.vue';

/** ADR-0170 §9: Dojo opens with what there is to do, and shows the articles of the product grouped by topic. */
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const topic = (id: string, name: string, parentTopicId: string | null = null, archived = false): Topic => ({ id, productId: 'p1', name, parentTopicId, depth: parentTopicId === null ? 1 : 2, archived });
const TOPICS = [topic('t1', 'Acceso'), topic('t2', 'Login', 't1'), topic('t3', 'Libro de obra'), topic('t4', 'Firmas', 't3'), topic('t5', 'Antiguo', null, true)];
const ANA = { agentId: 'a1', displayName: 'Ana Rojas' };
const LUIS = { agentId: 'a2', displayName: 'Luis Soto' };
const review = (on: string, state: 'CURRENT' | 'DUE' | 'OVERDUE', owner: ArticleReview['owner'] = ANA): { review: ArticleReview } => ({ review: { owner, on, state } });
const item = (id: string, title: string, overrides: Partial<ArticleListItem> = {}): ArticleListItem => ({ id, title, status: 'PUBLISHED', topicIds: ['t1'], language: 'es', hasDraft: false, minutes: 3, publishedAt: '2026-12-24T12:00:00.000Z', updatedAt: '2026-12-25T14:53:00.000Z', updatedBy: ANA, translations: [], ...review('2027-06-24', 'CURRENT'), ...overrides });
const count = (topicId: string, n: number, capped = false): TicketTopicCount => ({ topicId, count: n, capped });

interface Options { writes?: boolean; edits?: boolean; phone?: boolean; counts?: TicketTopicCount[]; selection?: Partial<ArticleSelection>; topics?: Topic[] }
let mounted: Array<{ unmount: () => void }> = [];
function make(articles: ArticleListItem[], options: Options = {}) {
  const wrapper = mount(ArticleList, {
    props: {
      articles,
      topics: options.topics ?? TOPICS,
      productName: 'Mesa de ayuda',
      writes: options.writes ?? true,
      edits: options.edits ?? false,
      phone: options.phone ?? false,
      counts: options.counts ?? [],
      agentId: 'a1',
      selection: { ...EVERY_ARTICLE, ...options.selection },
      'onUpdate:selection': (selection: ArticleSelection) => void wrapper.setProps({ selection }),
    },
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
}
type Wrapper = ReturnType<typeof make>;
const groups = (wrapper: Wrapper) => wrapper.findAll('[data-part="article-group"]');
const heads = (wrapper: Wrapper): string[] => groups(wrapper).map((group) => group.get('[data-part="group-name"]').text());
/** Where each article says it is, a line at a time. */
const places = (wrapper: Wrapper): string[][] => wrapper.findAll('[data-part="article"]').map((row) => row.findAll('[data-part="article-subtopic"]').map((line) => line.text()));
const titles = (wrapper: Wrapper): string[] => wrapper.findAll('[data-part="article-title"]').filter((link) => link.isVisible()).map((link) => link.text());
/** The lines at the side: those of the tree of topics, then the articles without topic and the views. */
const lines = (wrapper: Wrapper) => wrapper.get('nav').findAll('[data-part="topic-line"], [data-part="nav-other"]');
const nameOf = (line: ReturnType<typeof lines>[number]): string => (line.get('[data-part="topic-name"]').element.firstChild?.textContent ?? '').trim();
const nav = (wrapper: Wrapper): string[][] => lines(wrapper).map((line) => [nameOf(line), line.get('[data-part="nav-count"]').text()]);
const press = async (wrapper: Wrapper, name: string): Promise<void> => void (await lines(wrapper).find((line) => nameOf(line) === name)!.trigger('click'));
/** The line that is the current one, of the tree or of the others. */
const current = (wrapper: Wrapper): string[] => lines(wrapper).filter((line) => line.attributes('aria-selected') === 'true' || line.attributes('aria-current') === 'true').map(nameOf);
const todos = (wrapper: Wrapper) => wrapper.findAll('[data-part="todo"]').map((todo) => [todo.get('h3').text(), todo.get('p').text(), todo.get('a').text(), todo.get('a').attributes('href')]);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-25T15:00:00.000Z'), toFake: ['Date'] });
  setDisplayTimeZone('UTC');
});
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  vi.useRealTimers();
  setDisplayTimeZone(null);
});

describe('the list of articles by topic', () => {
  const some = () => [
    item('x1', 'Recuperar el acceso'),
    item('x2', 'Usuario no encontrado', { topicIds: ['t2'], hasDraft: true }),
    item('x3', 'Borrador del libro', { status: 'DRAFT', topicIds: ['t3', 't1'], ...review('2027-06-24', 'CURRENT', LUIS), updatedBy: LUIS }),
    item('x4', 'Sin clasificar', { topicIds: [] }),
    item('x5', 'Vieja', { status: 'ARCHIVED' }),
  ];

  it('groups them under their root topic in the order of the topics, an article of two roots in both, and those without topic last', () => {
    const wrapper = make(some());
    expect(heads(wrapper)).toEqual(['Acceso', 'Libro de obra', es.dojo.articles.noTopic]);
    expect(groups(wrapper).map((group) => group.get('[data-part="group-count"]').text())).toEqual(['3 artículos', '1 artículo', '1 artículo']);
    expect(groups(wrapper).map((group) => group.findAll('[data-part="article-title"]').map((link) => link.text()))).toEqual([['Recuperar el acceso', 'Usuario no encontrado', 'Borrador del libro'], ['Borrador del libro'], ['Sin clasificar']]);
    expect(wrapper.get('a[data-part="article-title"]').attributes('href')).toBe('/dojo/articles/x1');
    expect(groups(wrapper)[0]!.attributes('aria-labelledby')).toBe(groups(wrapper)[0]!.get('h2 [data-part="group-name"]').attributes('id'));
    expect(groups(wrapper)[0]!.findAll('ul > li')).toHaveLength(3);
  });

  it('says of each its subtopic, state, review and unpublished changes, who is in charge and when it changed, naming the bare ones', () => {
    const wrapper = make([item('x2', 'Usuario no encontrado', { topicIds: ['t2'], hasDraft: true, ...review('2026-12-26', 'DUE') }), item('x3', 'Sin dueño', review('2026-12-01', 'OVERDUE', null))]);
    const [first, second] = wrapper.findAll('[data-part="article"]');
    expect(first!.get('[data-part="article-subtopic"]').text()).toContain('Login');
    expect(first!.get('[data-part="state-word"]').text()).toBe('Publicado');
    expect(first!.get('[data-part="article-review"]').text()).toBe('Revisar antes del 26 dic');
    expect(first!.get('[data-part="article-pending"]').text()).toBe('Cambios sin publicar');
    expect(first!.get('[data-part="article-owner"]').text()).toContain('Responsable: Ana Rojas');
    expect(first!.get('[data-part="article-when"]').text()).toContain('hoy, 14:53');
    expect(first!.get('[data-part="article-when"]').text()).toContain('Editado por Ana Rojas');
    expect(first!.get('[data-part="article-when"]').attributes('title')).toBe('Editado por Ana Rojas');
    expect(second!.get('[data-part="article-review"]').text()).toBe('Revisión vencida: 1 dic 2026');
    expect(second!.get('[data-part="article-owner"]').text()).toContain(es.dojo.articles.noOwner);
  });

  it('says the language only where the product writes in more than one', () => {
    expect(make([item('x1', 'Uno')]).find('[data-part="article-language"]').exists()).toBe(false);
    expect(make([item('x1', 'Uno'), item('x2', 'Two', { language: 'en' })]).findAll('[data-part="article-language"]').map((line) => line.text())).toEqual(['Español', 'Inglés']);
  });

  it('finds by title or by who is in charge, without accents or case, and says when nothing matches', async () => {
    const wrapper = make(some(), { selection: { query: 'RECUPERAR' } });
    expect(titles(wrapper)).toEqual(['Recuperar el acceso']);
    await wrapper.setProps({ selection: { ...EVERY_ARTICLE, query: 'luis' } });
    expect(titles(wrapper)).toEqual(['Borrador del libro']);
    await wrapper.setProps({ selection: { ...EVERY_ARTICLE, query: 'nada' } });
    expect(wrapper.text()).toContain(es.dojo.articles.noMatch);
    expect(groups(wrapper)).toEqual([]);
  });

  describe('while looking for something', () => {
    const topics = [...TOPICS, topic('t6', 'Registro', 't1')];
    const books = () => [
      item('x1', 'Firmar un libro', { topicIds: ['t4', 't6', 't3', 't2'] }),
      item('x2', 'Abrir un libro', { status: 'DRAFT' }),
      item('x3', 'Un libro suelto', { topicIds: [] }),
      item('x4', 'Otra cosa'),
    ];

    it('shows each article once, with all its topics in a line for each root topic, or that it has none', async () => {
      const wrapper = make(books(), { topics, selection: { query: 'libro' } });
      expect([heads(wrapper), titles(wrapper)]).toEqual([['Resultados'], ['Firmar un libro', 'Abrir un libro', 'Un libro suelto']]);
      expect(groups(wrapper)[0]!.get('[data-part="group-count"]').text()).toBe('3 artículos');
      expect(places(wrapper)).toEqual([['Acceso › Login, Registro', 'Libro de obra › Firmas'], ['Acceso'], [es.dojo.articles.noTopic]]);
      await press(wrapper, 'Sin publicar');
      expect([heads(wrapper), titles(wrapper), places(wrapper)]).toEqual([['Resultados'], ['Abrir un libro'], [['Acceso']]]);
    });

    it('stays in the chosen topic, which heads what it finds there', async () => {
      const wrapper = make(books(), { topics, selection: { query: 'libro', topicId: 't1' } });
      expect([heads(wrapper), titles(wrapper), places(wrapper)]).toEqual([['Acceso'], ['Firmar un libro', 'Abrir un libro'], [['Acceso › Registro, Login'], ['Acceso']]]);
      await press(wrapper, 'Sin tema');
      expect([heads(wrapper), titles(wrapper), places(wrapper)]).toEqual([['Sin tema'], ['Un libro suelto'], [[]]]);
    });
  });

  it('shows whoever only reads the title, the subtopic and the date', () => {
    const reader = make([item('x1', 'Uno', { topicIds: ['t2'], review: null })], { writes: false });
    const row = reader.get('[data-part="article"]');
    expect(row.text()).toContain('Login');
    expect(row.text()).toContain('hoy, 14:53');
    for (const part of ['article-state', 'article-owner', 'article-review']) expect(reader.find(`[data-part="${part}"]`).exists()).toBe(false);
    expect(reader.find('[data-part="todos"]').exists()).toBe(false);
    expect(nav(reader).map(([name]) => name)).toEqual(['Todos', 'Acceso', 'Libro de obra']);
  });
});

describe('the topics at the side', () => {
  const some = () => [
    item('x1', 'Uno', { topicIds: ['t1', 't2'] }),
    item('x2', 'Dos', { topicIds: ['t2'], status: 'DRAFT' }),
    item('x3', 'Tres', { topicIds: [], ...review('2026-12-28', 'DUE', null) }),
    item('x4', 'Vieja', { status: 'ARCHIVED' }),
  ];

  it('lists all, each root topic with what it holds, and apart the articles without topic and the views that hold something', () => {
    const wrapper = make(some(), { edits: true });
    expect(nav(wrapper)).toEqual([['Todos', '3'], ['Acceso', '2'], ['Libro de obra', '0'], ['Sin tema', '1'], ['Por revisar', '1'], ['Sin publicar', '1'], ['Sin responsable', '1'], ['Archivados', '1']]);
    expect(wrapper.get('nav').get('[role="tree"]').findAll('[data-part="nav-other"]')).toHaveLength(0);
    expect(lines(wrapper)[1]!.text()).toContain('2 artículos'); // what a screen reader says of the number
    expect(nav(make(some())).map(([name]) => name)).not.toContain('Sin responsable');
    expect(nav(make([item('x1', 'Uno')])).map(([name]) => name)).toEqual(['Todos', 'Acceso', 'Libro de obra']);
  });

  it('folds the subtopics of each topic, and shows them without choosing it', async () => {
    const wrapper = make(some());
    await wrapper.get('[data-part="topic-toggle"][data-topic="t1"]').trigger('click');
    expect(nav(wrapper).slice(0, 4)).toEqual([['Todos', '3'], ['Acceso', '2'], ['Login', '2'], ['Libro de obra', '0']]);
    expect(current(wrapper)).toEqual(['Todos']);
    expect(nav(make(some(), { selection: { topicId: 't2' } })).map(([name]) => name)).toContain('Login'); // chosen before going into an article
  });

  it('finds a topic by its name when there are many, and leaves the articles and the views as they are', async () => {
    expect(make(some()).find('[data-part="topic-search"]').exists()).toBe(false);
    const wrapper = make(some(), { topics: [...TOPICS, ...Array.from({ length: 7 }, (_, n) => topic(`m${n}`, `Módulo ${n}`))] });
    const before = titles(wrapper);
    await wrapper.get('[data-part="topic-search"]').setValue('LOGÍN');
    expect(nav(wrapper).map(([name]) => name)).toEqual(['Acceso', 'Login', 'Sin tema', 'Por revisar', 'Sin publicar', 'Archivados']);
    expect(titles(wrapper)).toEqual(before);
    await press(wrapper, 'Login');
    expect([heads(wrapper), titles(wrapper)]).toEqual([['Acceso › Login'], ['Uno', 'Dos']]);
  });

  it('shows the chosen topic alone, named with its path when it is a subtopic, and marks one line as the current one', async () => {
    const wrapper = make(some(), { edits: true });
    expect(current(wrapper)).toEqual(['Todos']);
    await press(wrapper, 'Acceso');
    expect([heads(wrapper), current(wrapper)]).toEqual([['Acceso'], ['Acceso']]);
    await press(wrapper, 'Login');
    expect([heads(wrapper), titles(wrapper), current(wrapper)]).toEqual([['Acceso › Login'], ['Uno', 'Dos'], ['Login']]);
    await press(wrapper, 'Sin tema');
    expect([titles(wrapper), current(wrapper)]).toEqual([['Tres'], ['Sin tema']]);
    await press(wrapper, 'Archivados');
    expect(current(wrapper)).toEqual(['Archivados']);
  });

  it('shows the articles of a view', async () => {
    const wrapper = make(some(), { edits: true });
    await press(wrapper, 'Archivados');
    expect([heads(wrapper), titles(wrapper)]).toEqual([['Acceso'], ['Vieja']]);
    await press(wrapper, 'Sin publicar');
    expect(titles(wrapper)).toEqual(['Dos']);
    await press(wrapper, 'Sin responsable');
    expect(titles(wrapper)).toEqual(['Tres']);
    await press(wrapper, 'Por revisar');
    expect(titles(wrapper)).toEqual(['Tres']);
    await press(wrapper, 'Todos');
    expect(titles(wrapper)).toEqual(['Uno', 'Dos', 'Tres']);
  });

  it('shows an archived article whose topic is archived too, which is not one to write for', async () => {
    const articles = [item('x1', 'Uno'), item('x2', 'Vieja', { status: 'ARCHIVED', topicIds: ['t5'] })];
    const wrapper = make(articles);
    expect(nav(wrapper)).toEqual([['Todos', '1'], ['Acceso', '1'], ['Libro de obra', '0'], ['Archivados', '1']]);
    expect(heads(wrapper)).toEqual(['Acceso', 'Libro de obra']);
    await press(wrapper, 'Archivados');
    expect([heads(wrapper), titles(wrapper)]).toEqual([['Antiguo'], ['Vieja']]);
    expect(heads(make(articles, { phone: true }))).toEqual(['Acceso', 'Libro de obra', 'Archivados']);
  });
});

describe('a topic without articles', () => {
  const some = () => [item('x1', 'Uno')];
  const empty = (wrapper: Wrapper) => groups(wrapper).find((group) => group.get('[data-part="group-name"]').text() === 'Libro de obra')!;

  it('says so and offers who writes the first one, with its topic chosen', () => {
    const wrapper = make(some());
    expect(empty(wrapper).get('[data-part="group-count"]').text()).toBe('sin artículos');
    expect(empty(wrapper).text()).toContain(es.dojo.articles.emptyTopic);
    expect(empty(wrapper).get('a').attributes('href')).toBe('/dojo/articles/new?topic=t3');
    expect(empty(make(some(), { writes: false })).find('a').exists()).toBe(false);
  });

  it('says the tickets of the topic and its subtopics when there are some, a capped count as such', () => {
    expect(empty(make(some(), { counts: [count('t3', 3), count('t4', 2)] })).text()).toContain('5 tickets de este tema en los últimos 30 días.');
    expect(empty(make(some(), { counts: [count('t3', 1000, true)] })).text()).toContain('1000+ tickets de este tema');
  });

  it('is left out while looking for something or in a view, and an archived one always', () => {
    expect(heads(make(some()))).toEqual(['Acceso', 'Libro de obra']);
    expect(heads(make(some(), { selection: { query: 'uno' } }))).toEqual(['Resultados']);
    expect(heads(make([item('x1', 'Uno', { status: 'DRAFT' })], { selection: { view: 'unpublished' } }))).toEqual(['Acceso']);
  });
});

describe('what there is to do', () => {
  const due = (id: string, title: string, on: string, state: 'DUE' | 'OVERDUE' = 'DUE', owner = ANA) => item(id, title, review(on, state, owner));

  it('asks to review what is mine by its most urgent day, counting the rest', () => {
    expect(todos(make([due('x1', 'Pronto', '2027-01-02'), due('x2', 'Mañana', '2026-12-26'), due('x3', 'Ajeno', '2026-12-25', 'DUE', LUIS)]))).toEqual([['Revisa antes de mañana', '«Mañana» y 1 más dejarán de sugerirse', 'Revisar', '/dojo/articles/x2']]);
    expect(todos(make([due('x1', 'Hoy', '2026-12-25')]))).toEqual([['Revisa hoy', '«Hoy» dejará de sugerirse', 'Revisar', '/dojo/articles/x1']]);
    expect(todos(make([due('x1', 'Pronto', '2027-01-02')]))[0]![0]).toBe('Revisa antes del 2 ene');
    expect(todos(make([due('x1', 'Vencido', '2026-12-01', 'OVERDUE')]))).toEqual([['Revisa lo vencido', '«Vencido» ya no se sugiere', 'Revisar', '/dojo/articles/x1']]);
  });

  it('asks an editor for who is in charge of what has nobody, archived apart', () => {
    const articles = [item('x1', 'De nadie', review('2027-06-24', 'CURRENT', null)), item('x2', 'Archivado', { status: 'ARCHIVED', ...review('2027-06-24', 'CURRENT', null) })];
    expect(todos(make(articles, { edits: true }))).toEqual([['Elige un responsable', '«De nadie» no tiene quién lo revise', 'Elegir', '/dojo/articles/x1']]);
    expect(todos(make(articles))).toEqual([]);
  });

  it('asks to publish or go on with my last unpublished changes before those of others', () => {
    const mine = item('x1', 'Mío', { status: 'DRAFT', updatedAt: '2026-12-20T10:00:00.000Z' });
    const later = item('x2', 'Mío reciente', { hasDraft: true, updatedAt: '2026-12-21T10:00:00.000Z' });
    const theirs = item('x3', 'De Luis', { status: 'DRAFT', updatedBy: LUIS });
    expect(todos(make([mine, later, theirs], { edits: true }))).toEqual([['Publica tus cambios', '«Mío reciente» y 1 más tienen un borrador', 'Seguir', '/dojo/articles/x2']]);
    expect(todos(make([mine]))).toEqual([['Sigue con tu borrador', '«Mío» tiene un borrador', 'Seguir', '/dojo/articles/x1']]);
    expect(todos(make([theirs], { edits: true }))).toEqual([['Publica los cambios de Luis Soto', '«De Luis» tiene un borrador', 'Revisar', '/dojo/articles/x3']]);
    expect(todos(make([theirs]))).toEqual([]);
  });

  it('asks for an article of the topic with most tickets and none published, with those of its subtopics as its group says them', () => {
    const counts = [count('t1', 9), count('t2', 6), count('t3', 5), count('t4', 2)];
    const draft = item('x2', 'Borrador', { status: 'DRAFT', topicIds: ['t3'], updatedBy: LUIS });
    expect(todos(make([item('x1', 'Uno'), draft], { counts }))).toEqual([['Escribe lo que preguntan', '«Libro de obra» tiene 7 tickets y ningún artículo; hay otro tema así', 'Escribir', '/dojo/articles/new?topic=t3']]);
    // One with an article of its own is not missing one: its tickets are not of the topic above it.
    expect(todos(make([item('x1', 'Uno', { topicIds: ['t1', 't4'] }), draft], { counts }))[0]![1]).toBe('«Acceso › Login» tiene 6 tickets y ningún artículo; hay otro tema así');
  });

  it('shows the first three in order, and nothing at all when there is nothing to do', () => {
    const wrapper = make([due('x1', 'Mañana', '2026-12-26'), item('x2', 'De nadie', review('2027-06-24', 'CURRENT', null)), item('x3', 'Mío', { status: 'DRAFT' })], { edits: true, counts: [count('t3', 5)] });
    expect(todos(wrapper).map(([title]) => title)).toEqual(['Revisa antes de mañana', 'Elige un responsable', 'Publica tus cambios']);
    expect(wrapper.get('h2').text()).toBe(es.dojo.articles.todo.title);
    expect(make([item('x1', 'Uno')]).find('[data-part="todos"]').exists()).toBe(false);
  });
});

describe('on a phone', () => {
  const some = () => [
    item('x1', 'Uno', { ...review('2026-12-26', 'DUE') }),
    item('x2', 'Dos', { status: 'DRAFT', topicIds: ['t3'] }),
    item('x3', 'Tres', { topicIds: [] }),
    item('x4', 'Vieja', { status: 'ARCHIVED' }),
  ];
  const toggles = (wrapper: Wrapper) => groups(wrapper).map((group) => [group.get('h2 [data-part="group-name"]').text(), group.get('h2 button').attributes('aria-expanded')]);

  it('has no side list: each head opens and closes its group, the first two open, and the views after the topics closed', async () => {
    const wrapper = make(some(), { phone: true });
    expect(wrapper.find('nav').exists()).toBe(false);
    expect(toggles(wrapper)).toEqual([['Acceso', 'true'], ['Libro de obra', 'true'], ['Sin tema', 'false'], ['Por revisar', 'false'], ['Sin publicar', 'false'], ['Archivados', 'false']]);
    expect(titles(wrapper)).toEqual(['Uno', 'Dos']);
    const archived = groups(wrapper)[5]!.get('h2 button');
    expect(document.getElementById(archived.attributes('aria-controls')!)).not.toBeNull();
    await archived.trigger('click');
    expect(titles(wrapper)).toEqual(['Uno', 'Dos', 'Vieja']);
    await groups(wrapper)[0]!.get('h2 button').trigger('click');
    expect(titles(wrapper)).toEqual(['Dos', 'Vieja']);
  });

  it('shows what a search finds once and open, with all its topics, the archived ones after the rest', () => {
    const wrapper = make(some(), { phone: true, selection: { query: 'ana' } });
    expect(toggles(wrapper)).toEqual([['Resultados', 'true'], ['Archivados', 'true']]);
    expect([titles(wrapper), places(wrapper)]).toEqual([['Uno', 'Dos', 'Tres', 'Vieja'], [['Acceso'], ['Libro de obra'], ['Sin tema'], ['Acceso']]]);
  });

  it('gives a way back from a topic chosen at a desk', async () => {
    const wrapper = make(some(), { phone: true, selection: { topicId: 't3' } });
    expect(toggles(wrapper)).toEqual([['Libro de obra', 'true']]);
    await wrapper.get('[data-part="articles-all"]').trigger('click');
    expect(toggles(wrapper).length).toBeGreaterThan(1);
  });

  it('shows what there is to do one at a time, going round', async () => {
    const wrapper = make(some(), { phone: true, counts: [count('t4', 2)] });
    const card = () => wrapper.get('[data-part="todos"]');
    const shown = () => card().findAll('[data-part="todo"]').map((todo) => todo.get('h3').text());
    expect([card().get('[data-part="todo-position"]').text(), shown()]).toEqual(['1 de 3', ['Revisa antes de mañana']]);
    const next = card().get<HTMLButtonElement>('[data-part="todo-next"]');
    next.element.focus();
    for (const [position, title] of [['2 de 3', 'Sigue con tu borrador'], ['3 de 3', 'Escribe lo que preguntan'], ['1 de 3', 'Revisa antes de mañana']]) {
      await next.trigger('click');
      expect([card().get('[data-part="todo-position"]').text(), shown()]).toEqual([position, [title]]);
      expect(document.activeElement).toBe(next.element); // for the one after it
    }
    expect(card().get('[aria-live="polite"]').text()).toContain('Revisa antes de mañana');
  });
});

describe('a product without articles', () => {
  const asked = (wrapper: Wrapper) => wrapper.findAll('[data-part="asked-topic"]').map((row) => [row.get('[data-part="asked-name"]').text(), row.get('[data-part="asked-count"]').text(), row.get('a').attributes('href')]);

  it('proposes where to start with the topics with tickets, five at most', () => {
    const many = [1, 2, 3, 4, 5, 6].map((n) => topic(`m${n}`, `Tema ${n}`));
    const wrapper = make([], { topics: many, counts: many.map(({ id }, index) => count(id, 6 - index)) });
    expect(wrapper.text()).toContain(es.dojo.articles.empty.asked);
    expect(wrapper.text()).toContain(es.dojo.articles.asked.title);
    expect(asked(wrapper)).toHaveLength(5);
    expect(asked(wrapper)[0]).toEqual(['Tema 1', '6 tickets', '/dojo/articles/new?topic=m1']);
    expect(make([], { phone: true, counts: [count('t4', 1)] }).text()).toContain(es.dojo.articles.empty.askedPhone);
    expect(asked(make([], { counts: [count('t4', 1)] }))).toEqual([['Libro de obra › Firmas', '1 ticket', '/dojo/articles/new?topic=t4']]);
  });

  it('says today\'s words without tickets to go by, and offers the first one to who writes', () => {
    const writer = make([]);
    expect(writer.text()).toContain('Escribe el primero de Mesa de ayuda');
    expect(writer.get('a').attributes('href')).toBe('/dojo/articles/new');
    expect(writer.find('[data-part="asked-topic"]').exists()).toBe(false);
    const reader = make([], { writes: false, counts: [count('t4', 1)] });
    expect(reader.text()).toContain('Cuando se publique un artículo de Mesa de ayuda, estará aquí.');
    expect(reader.find('a').exists()).toBe(false);
  });
});

describe('an article in two languages (ADR-0172 §4)', () => {
  const en = (overrides: Partial<ArticleListItem['translations'][number]> = {}) => ({ language: 'en' as const, published: true, hasDraft: false, outdated: false, ...overrides });
  const row = (wrapper: Wrapper) => wrapper.get('[data-part="article"]');

  it('says the languages the customers read it in, when there is more than one', () => {
    const read = (article: ArticleListItem) => make([article]).find('[data-part="article-language"]');
    expect(read(item('x1', 'Uno', { translations: [en()] })).text()).toBe(`${es.dojo.articles.inLanguage.readIn} Español · Inglés`);
    expect(read(item('x1', 'Uno', { translations: [en({ published: false, hasDraft: true })] })).exists()).toBe(false);
  });

  it('says that a translation is behind, or has a draft to publish, only to who writes', () => {
    const behind = make([item('x1', 'Uno', { translations: [en({ outdated: true, hasDraft: true })] })]);
    expect(row(behind).get('[data-part="article-outdated"]').text()).toBe('Inglés: por actualizar');
    expect(row(behind).get('[data-part="article-translation-draft"]').text()).toBe('Inglés: borrador sin publicar');
    const reader = make([item('x1', 'Uno', { translations: [en({ outdated: true })] })], { writes: false });
    expect(reader.find('[data-part="article-outdated"]').exists()).toBe(false);
  });

  it('counts what is behind among what the person in charge has pending, and reaches it', async () => {
    const articles = [item('x1', 'Mía', { translations: [en({ outdated: true })] }), item('x2', 'De Luis', { translations: [en({ outdated: true })], ...review('2027-06-24', 'CURRENT', LUIS) }), item('x3', 'Al día', { translations: [en()] })];
    const wrapper = make(articles);
    expect(todos(wrapper)).toEqual([[es.dojo.articles.todo.outdated.title, 'El original de «Mía» cambió', es.dojo.articles.todo.outdated.action, '/dojo/articles/x1']]);
    expect(nav(wrapper)).toContainEqual([es.dojo.articles.views.outdated, '2']);
    await press(wrapper, es.dojo.articles.views.outdated);
    expect(titles(wrapper)).toEqual(['Mía', 'De Luis']);
  });

  it('has a translation draft among what is not published', async () => {
    const wrapper = make([item('x1', 'Uno', { translations: [en({ published: false, hasDraft: true })] }), item('x2', 'Dos')]);
    await press(wrapper, es.dojo.articles.views.unpublished);
    expect(titles(wrapper)).toEqual(['Uno']);
  });
});
