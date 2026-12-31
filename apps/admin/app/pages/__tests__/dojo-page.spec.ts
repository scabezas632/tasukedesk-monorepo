// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref, watch } from 'vue';
import type { Component, Ref } from 'vue';
import type { Article, ArticleListItem, Exam, KnowledgeProduct, Course, LearningPath } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import { pickDays, rangeText } from '../../test-support/date-range';
import { noExam } from '../../test-support/exam';
import ArticleEditor from '../../components/dojo/ArticleEditor.vue';
import CourseEditor from '../../components/dojo/CourseEditor.vue';
import { useDojoTopicTickets } from '../../composables/useDojoTopicTickets';
import { useDojoTopics } from '../../composables/useDojoTopics';
import ExamPage from '../dojo/[subject]/[id]/exam.vue';
import ArticlePage from '../dojo/articles/[id].vue';
import NewArticlePage from '../dojo/articles/new.vue';
import DojoPage from '../dojo/index.vue';
import IndicatorsPage from '../dojo/indicators.vue';
import CoursePage from '../dojo/courses/[id].vue';
import CoursesPage from '../dojo/courses/index.vue';
import NewCoursePage from '../dojo/courses/new.vue';
import PathPage from '../dojo/paths/[id].vue';
import PathsPage from '../dojo/paths/index.vue';
import NewPathPage from '../dojo/paths/new.vue';
import SettingsPage from '../dojo/settings/index.vue';

/** The pages of Dojo (ADR-0170 §1, §8, §9), outside Nuxt. */
const ID = '0199a1b2-0000-7000-8000-000000000001';
const SETTINGS = '/api/knowledge/products/p1/settings';
const HELP: KnowledgeProduct = { id: 'p1', name: 'Mesa de ayuda', active: true, access: 'EDITOR', academyName: 'Academia' };
const content = { title: 'Cambiar la clave', summary: 'Los pasos', text: '# Entra', topicIds: ['t1'], language: 'es' as const, video: null, videos: [], captions: null, audio: null, screen: null };
const listed: ArticleListItem = { id: ID, title: content.title, status: 'PUBLISHED', topicIds: ['t1'], language: 'es', hasDraft: false, minutes: 3, publishedAt: null, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: null, review: null, translations: [] };
const article: Article = {
  id: ID, productId: 'p1', status: 'PUBLISHED', version: 2, draft: null, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: null, review: null,
  published: { number: 1, content, publishedAt: '2026-12-24T12:00:00.000Z', publishedBy: { agentId: 'a1', displayName: 'Ana' } },
  places: null, translations: [],
};
let catalog: { data: Ref<unknown>; error: Ref<unknown>; refresh: ReturnType<typeof vi.fn> };
let products: Ref<KnowledgeProduct[]>;
let productId: Ref<string | undefined>;
let answers: Record<string, unknown>;
/** The changes the settings send, and the code they are refused with, if any. */
let sent: unknown[];
let refused: string | undefined;
/** What the API keeps of a change of the settings, when it is not what was sent. */
let kept: object;
let api: ReturnType<typeof vi.fn>;
/** What the address of the page names. */
let params: { id: string; subject?: string };
/** What the page says of itself to Nuxt: the addresses it takes, and its title in the tab. */
let meta: { validate?: (route: { params: object }) => boolean };
let head: { title?: () => string };
const router = { push: vi.fn(), replace: vi.fn() };
const me = { error: ref<unknown>(), refresh: vi.fn(() => Promise.resolve()) };
/** The products the person has a role in, in Desk. */
let desk: string[];
/** What the address of the page asks for. */
let query: Record<string, unknown>;
/** Whether the screen is a phone. */
let phone: boolean;
/** Whether the organization runs its own installation, whose addresses somebody there decides. */
let selfHosted: Ref<boolean>;
const refusal = (code: string): Error => Object.assign(new Error('x'), { data: { data: { code } } });

/** `useAsyncData` as the pages use it: it reads at once and again when what it watches changes. */
function asyncData<T>(_key: unknown, read: () => Promise<T>, options: { watch?: Ref<unknown>[] } = {}) {
  const [data, error, status] = [ref<T>(), ref<unknown>(), ref('pending')];
  const refresh = async (): Promise<void> => {
    error.value = undefined;
    status.value = 'pending';
    try {
      data.value = await read();
    } catch (failure) {
      error.value = failure;
    }
    status.value = 'success';
  };
  if (options.watch !== undefined) watch(options.watch, () => void refresh());
  void refresh();
  return { data, error, status, refresh };
}

beforeEach(() => {
  products = ref([HELP]);
  productId = ref('p1');
  catalog = { data: ref({ items: products.value }), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) };
  sent = [];
  refused = undefined;
  kept = {};
  desk = [];
  [query, phone] = [{}, false];
  selfHosted = ref(true);
  params = reactive({ id: ID });
  [meta, head] = [{}, {}];
  answers = {
    [SETTINGS]: { suggestsArticles: false, academyName: null, academyUrl: null, portal: null, sharesCertificates: false, showsCompanyProgress: false, certificateAddress: { url: 'https://academia.example.com', forCustomers: true }, certificate: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' }, signature: null }, certificateBrand: { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' } },
    '/api/knowledge/articles': { items: [listed] },
    '/api/knowledge/products/p1/topics': { items: [{ id: 't1', productId: 'p1', name: 'Cuenta', parentTopicId: null, depth: 1, archived: false }] },
    [`/api/knowledge/articles/${ID}`]: article,
    [`/api/knowledge/articles/${ID}/versions`]: { items: [] },
    [`/api/knowledge/articles/${ID}/editing`]: { others: [] },
    [`/api/knowledge/exams/article/${ID}`]: noExam('ARTICLE', ID),
    [`/api/knowledge/exams/course/${ID}`]: noExam('COURSE', ID),
  };
  api = vi.fn<(url: string, options?: unknown) => Promise<unknown>>((url) => (answers[url] instanceof Error ? Promise.reject(answers[url]) : url in answers ? Promise.resolve(answers[url]) : Promise.reject(new Error(`unexpected ${url}`))));
  router.push.mockClear();
  router.replace.mockClear();
  const states = new Map<string, Ref<unknown>>();
  for (const [name, value] of Object.entries({
    useHead: (said: typeof head) => void (head = said),
    definePageMeta: (said: typeof meta) => void (meta = said),
    useApi: () => api,
    useAsyncData: asyncData,
    useDojoTopics,
    useDojoTopicTickets,
    matchMedia: () => ({ matches: phone, addEventListener: () => undefined, removeEventListener: () => undefined }),
    useConfigSubmit: (refresh: () => Promise<unknown>) => async (action: unknown) => {
      sent.push(action);
      if (refused !== undefined) return { ok: false, code: refused };
      const changes = Object.entries(action as object).filter(([key]) => key !== 'kind' && key !== 'productId');
      answers[SETTINGS] = { ...(answers[SETTINGS] as object), ...Object.fromEntries(changes), ...kept };
      await refresh();
      return { ok: true };
    },
    useRouter: () => router,
    useRoute: () => reactive({ params, query }),
    useState: (key: string, make: () => unknown) => states.get(key) ?? states.set(key, ref(make())).get(key),
    useWorkspace: () => ({ me, selfHosted, agent: ref({ memberships: desk.map((product) => ({ productId: product, role: 'AGENT' })) }) }),
    useDojo: () => ({ catalog, products, productId, product: ref(products.value.find((product) => product.id === productId.value)) }),
  })) vi.stubGlobal(name, value);
});
let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  vi.unstubAllGlobals();
});
const NuxtLink = { props: { to: {}, custom: Boolean }, template: '<slot v-if="custom" :href="String(to)" :navigate="() => undefined" /><a v-else :href="String(to)"><slot /></a>' };
async function open(page: Component) {
  const wrapper = mount(page, { global: { stubs: { NuxtLink } }, attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

describe('the articles of Dojo', () => {
  it('lists those of the product in use under a title that names no place, with their search, and offers a new one to whoever writes', async () => {
    const wrapper = await open(DojoPage);
    expect(wrapper.get('h1').text()).toBe('Artículos');
    expect(wrapper.find('header [data-part="context"]').exists()).toBe(false);
    expect(api).toHaveBeenCalledWith('/api/knowledge/articles', { query: { productId: 'p1' } });
    expect(wrapper.get('[data-part="article-title"]').text()).toBe(content.title);
    const search = wrapper.get('header [data-part="articles-search"]');
    expect(search.get('label').text()).toBe(es.dojo.articles.search);
    expect(search.get('input').attributes('placeholder')).toBe(es.dojo.articles.searchPlaceholder);
    await search.get('input').setValue('nada');
    expect(wrapper.text()).toContain(es.dojo.articles.noMatch);
    await wrapper.get('[data-part="article-add"]').trigger('click');
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/dojo/articles/new');
  });

  it('has on a phone a short button for a new one, and the search under what there is to do', async () => {
    phone = true;
    const wrapper = await open(DojoPage);
    expect(wrapper.find('header [data-part="articles-search"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="articles-search"]').exists()).toBe(true);
    const add = wrapper.get('[data-part="article-add"]');
    expect([add.text(), add.attributes('aria-label')]).toEqual([es.dojo.articles.addShort, es.dojo.articles.add]);
  });

  describe('the tickets by topic (ADR-0170 §4)', () => {
    const COUNTS = '/api/tickets/topic-counts';
    const asked = (): unknown[][] => api.mock.calls.filter(([url]) => url === COUNTS);
    beforeEach(() => {
      answers['/api/knowledge/products/p1/topics'] = { items: [{ id: 't1', productId: 'p1', name: 'Cuenta', parentTopicId: null, depth: 1, archived: false }, { id: 't2', productId: 'p1', name: 'Libro de obra', parentTopicId: null, depth: 1, archived: false }] };
      answers[COUNTS] = { counts: [{ topicId: 't2', count: 5, capped: false }] };
    });

    it('are read for the last 30 days for who has a role in Desk there, and say what nobody wrote about', async () => {
      desk = ['p1'];
      const wrapper = await open(DojoPage);
      const [, options] = asked()[0] as [string, { query: { productId: string; createdFrom: string; createdTo: string } }];
      expect(options.query.productId).toBe('p1');
      const days = Math.round((Date.parse(options.query.createdTo) - Date.parse(options.query.createdFrom)) / 86_400_000);
      expect([30, 31]).toContain(days); // whole days of the calendar, as the indicators ask them
      expect(wrapper.text()).toContain('5 tickets de este tema en los últimos 30 días.');
    });

    it('are not asked for without a role in Desk', async () => {
      const wrapper = await open(DojoPage);
      expect(asked()).toEqual([]);
      expect(wrapper.text()).toContain(es.dojo.articles.emptyTopic);
    });

    it('are a hint: the page shows the rest and says nothing when they cannot be read', async () => {
      desk = ['p1'];
      answers[COUNTS] = refusal('API_UNREACHABLE');
      const wrapper = await open(DojoPage);
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(wrapper.find('[data-part="article-title"]').exists()).toBe(true);
    });
  });

  it('offers whoever only reads no new article', async () => {
    products.value = [{ ...HELP, access: 'READER' }];
    expect((await open(DojoPage)).find('[data-part="article-add"]').exists()).toBe(false);
  });

  it('waits for the products, and says so when there is none', async () => {
    catalog.data.value = undefined;
    expect((await open(DojoPage)).find('[role="status"]').exists()).toBe(true);
    catalog.data.value = { items: [] };
    productId.value = undefined;
    products.value = [];
    expect((await open(DojoPage)).text()).toContain(es.config.noProduct.title);
  });

  it('says why they could not be read and reads them again', async () => {
    answers['/api/knowledge/articles'] = refusal('API_UNREACHABLE');
    const wrapper = await open(DojoPage);
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.API_UNREACHABLE);
    answers['/api/knowledge/articles'] = { items: [listed] };
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="article-title"]').exists()).toBe(true);
  });
});

describe('what each list of Dojo is for', () => {
  it.each([
    ['articles', DojoPage],
    ['courses', CoursesPage],
    ['paths', PathsPage],
  ] as const)('is said under the title of the %s, also on a phone and while nothing could be read', async (kind, page) => {
    for (const lists of ['articles', 'courses', 'learning-paths']) answers[`/api/knowledge/${lists}`] = { items: [] };
    const said = async (): Promise<string> => (await open(page)).get('header [data-part="description"]').text();
    expect(await said()).toBe(es.dojo[kind].description);
    phone = true;
    expect(await said()).toBe(es.dojo[kind].description);
    answers['/api/knowledge/articles'] = refusal('API_UNREACHABLE');
    expect(await said()).toBe(es.dojo[kind].description);
  });
});

describe('the page of an article', () => {
  it('is its editor for whoever writes in its product, whichever the product in use', async () => {
    products.value = [{ ...HELP, id: 'p2', name: 'Pagos', access: 'READER' }, HELP];
    productId.value = 'p2';
    const wrapper = await open(ArticlePage);
    expect(wrapper.get('h1').text()).toBe(content.title);
    expect(wrapper.get('[data-part="context"]').text()).toBe('Mesa de ayuda');
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe('/dojo');
    expect(wrapper.find('[data-part="article-editor"]').exists()).toBe(true);
  });

  it('is what the customers read for whoever only reads, and nobody is told they are editing', async () => {
    products.value = [{ ...HELP, access: 'READER' }];
    const wrapper = await open(ArticlePage);
    expect(wrapper.find('[data-part="article-editor"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="article-summary"]').text()).toBe('Los pasos');
    expect(wrapper.get('[data-part="article-body"] h2').text()).toBe('Entra');
    expect(wrapper.get('[data-part="article-facts"]').text()).toContain('Cuenta');
    expect(api.mock.calls.map(([url]) => url as string).filter((url) => /editing|versions/.test(url))).toEqual([]);
  });

  it('is read in either language by whoever only reads, once both are published (ADR-0172 §3)', async () => {
    products.value = [{ ...HELP, access: 'READER' }];
    const english = { language: 'en' as const, draft: null, outdated: false, published: { number: 2, content: { title: 'Change the password', summary: 'The steps', text: 'Log in', videos: [], captions: null, audio: null, screen: null }, publishedAt: '2026-12-24T12:00:00.000Z', publishedBy: null } };
    answers[`/api/knowledge/articles/${ID}`] = { ...article, translations: [english] };
    const wrapper = await open(ArticlePage);
    expect(wrapper.get('.paper__title').text()).toBe('Cambiar la clave');
    await wrapper.findAll('[role="tab"]').find((tab) => tab.text().includes('English'))!.trigger('click');
    expect([wrapper.get('.paper__title').text(), wrapper.get('.paper__title').attributes('lang')]).toEqual(['Change the password', 'en']);
    expect(wrapper.get('.paper').text()).toContain('Log in');
    answers[`/api/knowledge/articles/${ID}`] = { ...article, translations: [{ ...english, published: null }] };
    expect((await open(ArticlePage)).find('[role="tablist"]').exists()).toBe(false);
  });

  it('says that an article does not exist or is out of reach', async () => {
    answers[`/api/knowledge/articles/${ID}`] = refusal('ARTICLE_NOT_FOUND');
    expect((await open(ArticlePage)).get('[role="alert"]').text()).toContain(es.errors.ARTICLE_NOT_FOUND);
  });
});

describe('the page of a new article', () => {
  it('is an empty editor for whoever writes, and a refusal in words for whoever only reads', async () => {
    expect((await open(NewArticlePage)).find('[data-part="article-editor"]').exists()).toBe(true);
    products.value = [{ ...HELP, access: 'READER' }];
    const refused = await open(NewArticlePage);
    expect(refused.find('[data-part="article-editor"]').exists()).toBe(false);
    expect(refused.text()).toContain(es.errors.ARTICLE_NOT_ALLOWED);
  });

  it('starts with the topic its address names, when it can be chosen, and that is not a change to lose', async () => {
    const chosen = async (topic: unknown): Promise<boolean> => {
      query = { topic };
      const wrapper = await open(NewArticlePage);
      expect(wrapper.getComponent(ArticleEditor).emitted('dirty')).toEqual([[false]]);
      return wrapper.findAll('[data-part="article-topic-chip"]').some((chip) => chip.text() === 'Cuenta');
    };
    expect(await chosen('t1')).toBe(true);
    for (const other of ['t9', ['t1'], undefined]) expect(await chosen(other)).toBe(false);
    answers['/api/knowledge/products/p1/topics'] = { items: [{ id: 't1', productId: 'p1', name: 'Cuenta', parentTopicId: null, depth: 1, archived: true }] };
    query = { topic: 't1' };
    expect((await open(NewArticlePage)).find('[data-part="article-topic-chip"]').exists()).toBe(false);
  });
});

// ADR-0170 §5, §9: the courses of a product, for whoever publishes its articles.
describe('the courses of Dojo', () => {
  const COURSES = '/api/knowledge/courses';
  const course: Course = { id: ID, productId: 'p1', status: 'PUBLISHED', title: 'Primeros pasos', description: 'Para empezar', audience: '', articleIds: [ID], certificate: true, language: 'es', translations: [], sections: [], image: null, version: 2, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: null };
  const asked = (): string[] => api.mock.calls.map(([url]) => url as string);
  beforeEach(() => {
    answers[COURSES] = { items: [{ ...course, exam: null, languages: ['es'], finishers: 4 }] };
    answers[`${COURSES}/${ID}`] = course;
    for (const kind of ['courses', 'articles']) answers[`/api/knowledge/${kind}/${ID}/completions?limit=20`] = { total: 1, items: [{ contactId: 'c1', name: 'Ana Rojas', company: null, completedAt: '2026-12-24T12:00:00.000Z', certificate: null }], nextCursor: null };
  });

  it('are listed for the product in use, and a new one is offered', async () => {
    const wrapper = await open(CoursesPage);
    expect(wrapper.get('h1').text()).toBe(es.dojo.courses.title);
    expect(api).toHaveBeenCalledWith(COURSES, { query: { productId: 'p1' } });
    expect(wrapper.get('[data-part="course-title"]').text()).toBe(course.title);
    await wrapper.get('[data-part="course-add"]').trigger('click');
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/dojo/courses/new');
  });

  it('are not for who only writes: nothing is read, and the page says whose they are', async () => {
    products.value = [{ ...HELP, access: 'AUTHOR' }];
    for (const page of [CoursesPage, NewCoursePage]) expect((await open(page)).text()).toContain(es.dojo.courses.forbidden.title);
    expect(asked().filter((url) => url.startsWith(COURSES))).toEqual([]);
  });

  it('open with the articles of their own product, whichever the one in use, and link who completed them for whoever has Desk', async () => {
    products.value = [{ ...HELP, id: 'p2', name: 'Pagos', access: 'READER' }, HELP];
    productId.value = 'p2';
    const wrapper = await open(CoursePage);
    expect(wrapper.get('h1').text()).toBe(course.title);
    expect(wrapper.get('[data-part="context"]').text()).toBe('Mesa de ayuda');
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe('/dojo/courses');
    expect(api).toHaveBeenCalledWith('/api/knowledge/articles', { query: { productId: 'p1' } });
    expect(wrapper.get('[data-part="course-article-title"]').text()).toBe(content.title);
    expect(wrapper.get('[data-part="completer-name"]').element.tagName).not.toBe('A');
    desk = ['p1'];
    expect((await open(CoursePage)).get('[data-part="completer-name"]').attributes('href')).toBe('/contacts/c1');
    const article_ = await open(ArticlePage);
    await article_.get('[role="tab"][id$="-tab-activity"]').trigger('click');
    await flushPromises();
    expect(article_.get('[data-part="completer-name"]').attributes('href')).toBe('/contacts/c1');
  });

  it('say that one does not exist or is out of reach', async () => {
    answers[`${COURSES}/${ID}`] = refusal('COURSE_NOT_FOUND');
    expect((await open(CoursePage)).get('[role="alert"]').text()).toContain(es.errors.COURSE_NOT_FOUND);
  });

  it('keep what the agent is writing when the articles cannot be read again', async () => {
    const wrapper = await open(CoursePage);
    await wrapper.get('[data-part="course-title"] textarea').setValue('Otro título');
    const outdated = (): void => (wrapper.getComponent(CourseEditor).vm as unknown as { $emit(event: 'outdated'): void }).$emit('outdated');
    answers['/api/knowledge/articles'] = refusal('API_UNREACHABLE');
    outdated();
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-part="course-title"] textarea').element.value).toBe('Otro título');
    expect(wrapper.get('[data-part="course-article-title"]').text()).toBe(content.title);
    answers['/api/knowledge/articles'] = { items: [{ ...listed, title: 'Con otro nombre' }] };
    outdated();
    await flushPromises();
    expect(wrapper.get('[data-part="course-article-title"]').text()).toBe('Con otro nombre');
  });

  it('say that nobody gets their certificate while the academy of their product has no name (ADR-0170 §7)', async () => {
    const warns = async (page: Component): Promise<boolean> => {
      const wrapper = await open(page);
      const certificate = wrapper.get('[data-part="certificate"] [role="switch"]');
      if (certificate.attributes('aria-checked') === 'false') await certificate.trigger('click');
      return wrapper.find('[data-part="certificate-no-name"]').exists();
    };
    expect([await warns(CoursePage), await warns(NewCoursePage)]).toEqual([false, false]);
    products.value = [{ ...HELP, academyName: null }];
    expect([await warns(CoursePage), await warns(NewCoursePage)]).toEqual([true, true]);
  });

  it('start empty, with the articles of the product to choose from', async () => {
    const wrapper = await open(NewCoursePage);
    expect(wrapper.get('h1').text()).toBe(es.dojo.courses.add);
    await wrapper.get('[data-part="course-insert"]').trigger('click');
    expect(wrapper.get('[data-part="course-candidate-title"]').text()).toBe(content.title);
  });
});

// ADR-0170 §6, §9: the exam of an article or of a course, on a page of its own.
describe('the page of an exam', () => {
  const EXAM = `/api/knowledge/exams/article/${ID}`;
  const exam: Exam = {
    ...noExam('ARTICLE', ID), title: content.title, version: 2, enabled: true,
    questions: [{ id: 'q1', kind: 'TRUE_FALSE', text: '¿La clave se cambia en Perfil?', options: [], answer: true, reviewArticleId: null, translations: [], asked: 0, missed: 0 }],
  };
  beforeEach(() => {
    params.subject = 'articles';
    answers[EXAM] = exam;
    answers[`${EXAM}/passes?limit=20`] = { total: 1, items: [{ contactId: 'c1', name: 'Ana Rojas', company: null, completedAt: '2026-12-24T12:00:00.000Z', certificate: null }], nextCursor: null };
  });

  /** The page with the rules open, where the certificate and who passed it are. */
  async function onRules(): ReturnType<typeof open> {
    const wrapper = await open(ExamPage);
    await wrapper.get('[data-part="exam-rules-row"]').trigger('click');
    await flushPromises();
    return wrapper;
  }

  it('is the exam of the article its address names, whichever the product in use, with the way back to it', async () => {
    products.value = [{ ...HELP, id: 'p2', name: 'Pagos', access: 'READER' }, HELP];
    productId.value = 'p2';
    const wrapper = await open(ExamPage);
    expect(wrapper.get('[data-part="exam-heading"]').text()).toBe('Pregunta 1 de 1');
    expect(head.title?.()).toBe('Examen de «Cambiar la clave»');
    expect(wrapper.get('[data-part="context"]').text()).toBe('Mesa de ayuda');
    expect([wrapper.get('[data-part="back"]').text(), wrapper.get('[data-part="back"]').attributes('href')]).toEqual([content.title, `/dojo/articles/${ID}`]);
    expect(wrapper.get<HTMLTextAreaElement>('[data-part="exam-question-text"] textarea').element.value).toBe('¿La clave se cambia en Perfil?');
    expect((await onRules()).get('[data-part="completer-name"]').element.tagName).not.toBe('A');
    desk = ['p1'];
    productId.value = 'p1';
    const inUse = await onRules();
    expect(inUse.get('[data-part="completer-name"]').attributes('href')).toBe('/contacts/c1');
    expect(inUse.find('[data-part="context"]').exists()).toBe(false); // it is the one in use
  });

  it('says that nobody gets the certificate while the academy of its product has no name (ADR-0170 §7)', async () => {
    answers[EXAM] = { ...exam, certificate: true };
    expect((await onRules()).find('[data-part="certificate-no-name"]').exists()).toBe(false);
    products.value = [{ ...HELP, academyName: null }];
    expect((await onRules()).find('[data-part="certificate-no-name"]').exists()).toBe(true);
  });

  it('is the one of a course at the address of courses', async () => {
    params.subject = 'courses';
    answers[`/api/knowledge/exams/course/${ID}`] = { ...noExam('COURSE', ID), title: 'Primeros pasos' };
    const wrapper = await open(ExamPage);
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe(`/dojo/courses/${ID}`);
    expect(wrapper.text()).toContain(es.dojo.exam.enabled.course);
  });

  it('takes no other address', async () => {
    await open(ExamPage);
    const takes = (address: object): boolean | undefined => meta.validate?.({ params: address });
    expect([{ subject: 'articles', id: ID }, { subject: 'courses', id: ID }, { subject: 'settings', id: ID }, { subject: 'articles', id: 'new' }, { subject: ['articles'], id: ID }].map(takes)).toEqual([true, true, false, false, false]);
  });

  it('shows nothing of the exam before it while the next one loads', async () => {
    const wrapper = await open(ExamPage);
    const answer = Promise.withResolvers<Exam>();
    answers[`/api/knowledge/exams/course/${ID}`] = answer.promise;
    params.subject = 'courses'; // the same id, another subject
    await flushPromises();
    expect(wrapper.find('[data-part="exam-editor"]').exists()).toBe(false);
    answer.resolve({ ...noExam('COURSE', ID), title: 'Primeros pasos' });
    await flushPromises();
    expect(wrapper.get('[data-part="back"]').text()).toBe('Primeros pasos');
    expect(wrapper.text()).toContain(es.dojo.exam.noQuestions);
  });

  it('says why it is not for them, or could not be read, and reads it again', async () => {
    answers[EXAM] = refusal('ARTICLE_NOT_ALLOWED');
    const wrapper = await open(ExamPage);
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.ARTICLE_NOT_ALLOWED);
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe(`/dojo/articles/${ID}`);
    answers[EXAM] = exam;
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="exam-editor"]').exists()).toBe(true);
  });
});

// ADR-0170 §4, §7, §8, §10: what the administrator of the product decides of its academy, summarised in a card per part, each changed in one dialog.
describe('the settings of Dojo', () => {
  type Wrapper = Awaited<ReturnType<typeof open>>;
  const administered = (): void => void (products.value = [{ ...HELP, access: 'ADMIN' }]);
  const saved = (changes: object): void => void (answers[SETTINGS] = { ...(answers[SETTINGS] as object), ...changes });
  const card = (wrapper: Wrapper, name: string) => wrapper.get(`[data-part="${name}"]`);
  const state = (wrapper: Wrapper, name: string) => card(wrapper, name).get('[data-part="state-tag"]').text();
  const action = (wrapper: Wrapper, name: string) => card(wrapper, name).get<HTMLButtonElement>('[data-part="setting-action"]');
  const dialog = (wrapper: Wrapper, name: string) => card(wrapper, name).get<HTMLDialogElement>('dialog');
  const opened = (wrapper: Wrapper, name: string) => dialog(wrapper, name).element.open;
  const toggle = (wrapper: Wrapper, name: string) => dialog(wrapper, name).get('[role="switch"]');
  const field = (wrapper: Wrapper, part: 'name' | 'url') => dialog(wrapper, 'academy-settings').get<HTMLInputElement>(`[data-part="academy-${part}"] input`);
  const written = (wrapper: Wrapper) => [field(wrapper, 'name').element.value, field(wrapper, 'url').element.value];
  async function press(wrapper: Wrapper, name: string): Promise<void> {
    action(wrapper, name).element.focus();
    await action(wrapper, name).trigger('click');
    await flushPromises();
  }
  async function save(wrapper: Wrapper, name: string): Promise<void> {
    await dialog(wrapper, name).get('form').trigger('submit');
    await flushPromises();
  }
  async function cancel(wrapper: Wrapper, name: string): Promise<void> {
    await dialog(wrapper, name).get('[data-part="cancel"]').trigger('click');
    await flushPromises();
  }
  async function write(wrapper: Wrapper, values: { name?: string; url?: string }): Promise<void> {
    if (!opened(wrapper, 'academy-settings')) await press(wrapper, 'academy-settings');
    if (values.name !== undefined) await field(wrapper, 'name').setValue(values.name);
    if (values.url !== undefined) await field(wrapper, 'url').setValue(values.url);
    await save(wrapper, 'academy-settings');
  }
  const change = (academyName: string | null, academyUrl: string | null) => ({ kind: 'dojo.academy', productId: 'p1', academyName, academyUrl });
  const SWITCHES = [
    { name: 'article-suggestions', title: 'Sugerencias en el widget', on: 'Encendidas', off: 'Apagadas', key: 'suggestsArticles', kind: 'dojo.suggestions' },
    { name: 'public-certificates', title: 'Certificados con enlace público', on: 'Encendidos', off: 'Apagados', key: 'sharesCertificates', kind: 'dojo.certificates' },
    { name: 'company-progress', title: 'Avance por empresa', on: 'Encendido', off: 'Apagado', key: 'showsCompanyProgress', kind: 'dojo.companies' },
  ] as const;

  it('summarises each part, its state in words and the first-use action where it is off', async () => {
    administered();
    const wrapper = await open(SettingsPage);
    expect(wrapper.get('h1').text()).toBe(es.dojo.settings.title);
    for (const { name, title, off } of SWITCHES) {
      expect([card(wrapper, name).get('h2').text(), state(wrapper, name)]).toEqual([title, off]);
      expect(card(wrapper, name).find('[data-part="first-use"]').exists()).toBe(true);
      expect(action(wrapper, name).text()).toBe('Encender');
      expect(action(wrapper, name).attributes('aria-label')).toBe(`Encender: ${title}`);
    }
    expect(state(wrapper, 'academy-settings')).toBe('Sin dirección');
    expect(action(wrapper, 'academy-settings').text()).toBe('Dar una dirección');
    expect(card(wrapper, 'article-suggestions').get('[data-part="card-purpose"]').text()).toBe('Hasta tres artículos mientras el cliente escribe. Nunca impiden enviar la consulta.');
    expect(card(wrapper, 'academy-settings').get('[data-part="card-purpose"]').text()).toBe(`Los artículos por tema, con buscador, dentro de ${HELP.name}.`);
    expect(card(wrapper, 'public-certificates').get('[data-part="card-purpose"]').text()).toBe('Cada persona decide si publica el suyo. Quien tenga el enlace comprueba que es auténtico.');
    expect(card(wrapper, 'company-progress').get('[data-part="card-purpose"]').text()).toBe('Quien sigue la capacitación de su empresa ve qué completó cada persona. Nunca sus respuestas.');
  });

  it('takes to the design of the certificates from their card, whether they have a public link or not (ADR-0170 §7)', async () => {
    administered();
    for (const sharesCertificates of [false, true]) {
      saved({ sharesCertificates });
      const link = card(await open(SettingsPage), 'public-certificates').get('a[href="/dojo/settings/certificate"]');
      expect(link.text()).toBe('Personalizar el certificado');
    }
  });

  it('takes to the portal of the academy, off, on, or that of a group (ADR-0176 §1)', async () => {
    administered();
    const portal = async (used: object | null) => {
      saved({ portal: used });
      const shown = card(await open(SettingsPage), 'academy-portal');
      return { state: shown.get('[data-part="state-tag"]').text(), link: shown.get('a[href="/dojo/settings/portal"]').text(), firstUse: shown.find('[data-part="first-use"]').exists(), said: shown.text() };
    };
    expect(await portal(null)).toMatchObject({ state: 'Apagado', link: 'Configurar el portal', firstUse: true });
    const on = await portal({ url: 'https://academia.example.com', ofGroup: false });
    expect(on).toMatchObject({ state: 'Encendido', link: 'Cambiar', firstUse: false });
    expect(on.said).toContain('https://academia.example.com');
    expect(on.said).not.toContain(es.dojo.portal.card.ofGroup);
    expect(await portal({ url: 'https://academia.example.com', ofGroup: true })).toMatchObject({ state: 'Encendido', link: 'Configurar el portal', said: expect.stringContaining(es.dojo.portal.card.ofGroup) });
  });

  it('has the academy open where its portal is on, and says that a link goes there while no address is saved', async () => {
    administered();
    saved({ portal: { url: 'https://academia.example.com', ofGroup: false } });
    const wrapper = await open(SettingsPage);
    expect(state(wrapper, 'academy-settings')).toBe('Abierta');
    expect(card(wrapper, 'academy-settings').get('[data-part="academy-facts"]').text()).toContain('https://academia.example.com');
    await press(wrapper, 'academy-settings');
    expect(field(wrapper, 'url').element.value).toBe('');
    expect(dialog(wrapper, 'academy-settings').text()).toContain(es.dojo.settings.academy.urlPortal);
  });

  it('shows what is on as such, with «Configurar», or «Cambiar» for the academy and what it holds', async () => {
    administered();
    saved({ suggestsArticles: true, sharesCertificates: true, showsCompanyProgress: true, academyName: 'Academia Obralia', academyUrl: 'https://app.obralia.example/academia' });
    const wrapper = await open(SettingsPage);
    for (const { name, title, on } of SWITCHES) {
      expect(state(wrapper, name)).toBe(on);
      expect(card(wrapper, name).find('[data-part="first-use"]').exists()).toBe(false);
      expect(action(wrapper, name).attributes('aria-label')).toBe(`Configurar: ${title}`);
    }
    expect(state(wrapper, 'academy-settings')).toBe('Abierta');
    expect(action(wrapper, 'academy-settings').text()).toBe('Cambiar');
    expect(card(wrapper, 'academy-settings').get('[data-part="academy-facts"]').text()).toMatch(/Nombre\s*Academia Obralia\s*Dirección\s*https:\/\/app\.obralia\.example\/academia/);
  });

  it.each(SWITCHES)('turns $name on from its first use and off again, only once saved, and leaves the focus on the card', async ({ name, key, kind, on, off }) => {
    administered();
    const wrapper = await open(SettingsPage);
    await press(wrapper, name);
    expect([opened(wrapper, name), toggle(wrapper, name).attributes('aria-checked')]).toEqual([true, 'true']);
    expect([sent, state(wrapper, name)]).toEqual([[], off]);
    await save(wrapper, name);
    expect(sent).toEqual([{ kind, productId: 'p1', [key]: true }]);
    expect([opened(wrapper, name), state(wrapper, name)]).toEqual([false, on]);
    expect(document.activeElement).toBe(action(wrapper, name).element); // the first use became the foot
    await press(wrapper, name);
    expect(toggle(wrapper, name).attributes('aria-checked')).toBe('true');
    await toggle(wrapper, name).trigger('click');
    await save(wrapper, name);
    expect(sent.at(-1)).toEqual({ kind, productId: 'p1', [key]: false });
    expect([state(wrapper, name), document.activeElement === action(wrapper, name).element]).toEqual([off, true]);
  });

  it('drops what was chosen when it is cancelled, and returns the focus to what opened it', async () => {
    administered();
    saved({ suggestsArticles: true });
    const wrapper = await open(SettingsPage);
    await press(wrapper, 'article-suggestions');
    await toggle(wrapper, 'article-suggestions').trigger('click');
    await cancel(wrapper, 'article-suggestions');
    expect([sent, opened(wrapper, 'article-suggestions')]).toEqual([[], false]);
    expect(document.activeElement).toBe(action(wrapper, 'article-suggestions').element);
    await press(wrapper, 'article-suggestions');
    expect(toggle(wrapper, 'article-suggestions').attributes('aria-checked')).toBe('true');
  });

  it('asks nothing of the API when «Guardar» changes nothing', async () => {
    administered();
    saved({ suggestsArticles: true, academyName: 'Academia', academyUrl: 'https://app.obralia.example' });
    const wrapper = await open(SettingsPage);
    for (const name of ['article-suggestions', 'academy-settings']) {
      await press(wrapper, name);
      await save(wrapper, name);
      expect(opened(wrapper, name)).toBe(false);
    }
    await write(wrapper, { name: ' Academia ' });
    expect(sent).toEqual([]);
  });

  it('says in the dialog why the API refused a change, keeps it open with what was chosen and forgets the refusal at the next opening', async () => {
    administered();
    refused = 'ARTICLE_NOT_ALLOWED';
    const wrapper = await open(SettingsPage);
    for (const { name, off } of SWITCHES) {
      await press(wrapper, name);
      await save(wrapper, name);
      expect(dialog(wrapper, name).get('[role="alert"]').text()).toContain(es.errors.ARTICLE_NOT_ALLOWED);
      expect([opened(wrapper, name), toggle(wrapper, name).attributes('aria-checked'), state(wrapper, name)]).toEqual([true, 'true', off]);
      await cancel(wrapper, name);
      await press(wrapper, name);
      expect(dialog(wrapper, name).find('[role="alert"]').exists()).toBe(false);
      await cancel(wrapper, name);
    }
  });

  it('gives the academy its name and its page, or takes them away', async () => {
    administered();
    const wrapper = await open(SettingsPage);
    await press(wrapper, 'academy-settings');
    expect(dialog(wrapper, 'academy-settings').text()).toContain('<tasuke-academy>'); // what puts it in the product
    expect(dialog(wrapper, 'academy-settings').text()).toContain(es.dojo.settings.academy.urlHint.replace('{product}', HELP.name));
    expect(written(wrapper)).toEqual(['', '']);
    kept = { academyUrl: 'https://app.obralia.example/academia' }; // without the article the address was copied with
    await write(wrapper, { name: '  Academia Obralia ', url: ' https://app.obralia.example/academia?tasuke-article=1 ' });
    expect(opened(wrapper, 'academy-settings')).toBe(false);
    expect(document.activeElement).toBe(action(wrapper, 'academy-settings').element);
    expect(card(wrapper, 'academy-settings').get('[data-part="academy-facts"]').text()).toContain('https://app.obralia.example/academia');
    expect(card(wrapper, 'academy-settings').text()).not.toContain('tasuke-article=1');
    await press(wrapper, 'academy-settings');
    expect(written(wrapper)).toEqual(['Academia Obralia', 'https://app.obralia.example/academia']);
    kept = {};
    await write(wrapper, { name: ' ', url: ' ' });
    expect(state(wrapper, 'academy-settings')).toBe('Sin dirección');
    expect(sent).toEqual([change('Academia Obralia', 'https://app.obralia.example/academia?tasuke-article=1'), change(null, null)]);
  });

  it('keeps showing the name of an academy that has no address yet', async () => {
    administered();
    saved({ academyName: 'Academia Obralia' });
    const wrapper = await open(SettingsPage);
    expect(card(wrapper, 'academy-settings').get('[data-part="academy-facts"]').text()).toContain('Academia Obralia');
    expect(card(wrapper, 'academy-settings').find('[data-part="first-use"]').exists()).toBe(true);
  });

  it('tells the rest of Dojo the name the academy was just given, which the certificates need (ADR-0170 §7)', async () => {
    products.value = [{ ...HELP, access: 'ADMIN', academyName: null }, { ...HELP, id: 'p2', academyName: 'Otra' }];
    catalog.data.value = { items: products.value, videos: true };
    const wrapper = await open(SettingsPage);
    await press(wrapper, 'academy-settings');
    expect(dialog(wrapper, 'academy-settings').text()).toContain(es.dojo.settings.academy.hint);
    await write(wrapper, { name: 'Academia Obralia' });
    expect(catalog.data.value).toEqual({ items: [{ ...HELP, access: 'ADMIN', academyName: 'Academia Obralia' }, { ...HELP, id: 'p2', academyName: 'Otra' }], videos: true });
  });

  it('says beside the field, before asking the API, that it is not an address a reply may link', async () => {
    administered();
    const wrapper = await open(SettingsPage);
    for (const wrong of ['academia', 'app.obralia.example/academia', 'http://app.obralia.example', 'mailto:ana@obralia.example', 'https://ana:clave@app.obralia.example']) {
      await write(wrapper, { url: wrong });
      expect([wrong, field(wrapper, 'url').attributes('aria-invalid')]).toEqual([wrong, 'true']);
    }
    expect(dialog(wrapper, 'academy-settings').text()).toContain(es.dojo.settings.academy.urlInvalid);
    expect(sent).toEqual([]);
    await cancel(wrapper, 'academy-settings');
    await press(wrapper, 'academy-settings');
    expect(field(wrapper, 'url').attributes('aria-invalid')).toBeUndefined();
    await write(wrapper, { url: 'https://app.obralia.example' });
    expect(sent).toHaveLength(1);
  });

  it('says why the API refused what was written of the academy, and keeps it', async () => {
    administered();
    refused = 'INVALID_KNOWLEDGE_SETTINGS';
    const wrapper = await open(SettingsPage);
    await write(wrapper, { name: 'Academia Obralia', url: 'https://app.obralia.example' });
    expect(dialog(wrapper, 'academy-settings').get('[role="alert"]').text()).toContain(es.errors.INVALID_KNOWLEDGE_SETTINGS);
    expect(written(wrapper)).toEqual(['Academia Obralia', 'https://app.obralia.example']);
    expect(opened(wrapper, 'academy-settings')).toBe(true);
  });

  // ADR-0170 §7 and §8: the address the links of the certificates start with, which nobody corrects once a link was shared.
  it('says where the links of the certificates lead, and advises to give the installation an address for its customers first, where somebody can', async () => {
    administered();
    saved({ certificateAddress: { url: 'https://desk.example.com', forCustomers: false } });
    const wrapper = await open(SettingsPage);
    const certificates = () => card(wrapper, 'public-certificates');
    expect(certificates().get('[data-part="certificate-no-address"]').text()).toBe('Los enlaces aún no tienen una dirección propia.');
    await press(wrapper, 'public-certificates');
    expect(toggle(wrapper, 'public-certificates').text()).toBe('Certificados con enlace público');
    expect(dialog(wrapper, 'public-certificates').text()).toContain('Cada persona decide si hace público el suyo');
    expect(dialog(wrapper, 'public-certificates').get('[data-part="certificate-address"]').text()).toContain('https://desk.example.com/');
    expect(dialog(wrapper, 'public-certificates').get('[data-part="certificate-address-advice"]').text()).toContain('CUSTOMER_PUBLIC_URL');
    selfHosted.value = false; // the hosted service, where an organization has no address of its own yet
    await flushPromises();
    expect(certificates().find('[data-part="certificate-address-advice"]').exists()).toBe(false);
    expect(certificates().find('[data-part="certificate-no-address"]').exists()).toBe(false);
  });

  it('says no such thing of an installation that has an address for its customers', async () => {
    administered();
    const wrapper = await open(SettingsPage);
    expect(card(wrapper, 'public-certificates').find('[data-part="certificate-no-address"]').exists()).toBe(false);
    expect(card(wrapper, 'public-certificates').find('[data-part="certificate-address-advice"]').exists()).toBe(false);
  });

  // ADR-0170 §10: whoever the product marks in its token sees what the people of their company did.
  it('says on the card that only who the product names sees the progress, and in the dialog what is seen and how they are named', async () => {
    administered();
    const wrapper = await open(SettingsPage);
    expect(card(wrapper, 'company-progress').get('[data-part="company-progress-who-short"]').text()).toBe(`Lo ve solo quien ${HELP.name} indique.`);
    await press(wrapper, 'company-progress');
    expect(toggle(wrapper, 'company-progress').text()).toBe('Las empresas ven el avance de su gente');
    expect(dialog(wrapper, 'company-progress').text()).toContain('Nunca sus respuestas, su nota ni los intentos que no aprobó.');
    expect(dialog(wrapper, 'company-progress').get('[data-part="company-progress-who"]').text()).toBe(`Solo lo ve quien ${HELP.name} marca en su token con companyScope. Mientras no lo haga, nadie lo ve.`);
  });

  describe('what is missing for the academy to work', () => {
    const start = (wrapper: Wrapper) => wrapper.find('[data-part="academy-start"]');
    const step = (wrapper: Wrapper, key: string) => start(wrapper).get<HTMLElement>(`[data-part="start-step-${key}"]`);

    it('counts the published articles of the product among the steps', async () => {
      administered();
      answers['/api/knowledge/articles'] = { items: [listed, { ...listed, id: 'a2', status: 'DRAFT' }] };
      const wrapper = await open(SettingsPage);
      expect(start(wrapper).text()).toContain('2 de 4 pasos listos'); // the article and the address of the certificates
      expect(step(wrapper, 'publish').text()).toContain('1 publicado');
    });

    it('opens the dialog of a step, and once it is done leaves the focus on the card of that part', async () => {
      administered();
      const wrapper = await open(SettingsPage);
      step(wrapper, 'suggestions').element.focus();
      await step(wrapper, 'suggestions').trigger('click');
      await flushPromises();
      expect([opened(wrapper, 'article-suggestions'), toggle(wrapper, 'article-suggestions').attributes('aria-checked')]).toEqual([true, 'true']);
      await cancel(wrapper, 'article-suggestions');
      expect(document.activeElement).toBe(step(wrapper, 'suggestions').element);
      await step(wrapper, 'suggestions').trigger('click');
      await save(wrapper, 'article-suggestions');
      expect(start(wrapper).text()).toContain('3 de 4 pasos listos');
      expect(document.activeElement).toBe(action(wrapper, 'article-suggestions').element);
      await step(wrapper, 'academy').trigger('click');
      await flushPromises();
      expect(opened(wrapper, 'academy-settings')).toBe(true);
    });

    it('has no card while the articles are not known, or cannot be read, and the settings neither wait nor fail for them', async () => {
      administered();
      answers['/api/knowledge/articles'] = new Promise(() => undefined);
      const waiting = await open(SettingsPage);
      expect([start(waiting).exists(), waiting.find('[data-part="academy-settings"]').exists()]).toEqual([false, true]);
      answers['/api/knowledge/articles'] = refusal('API_UNREACHABLE');
      const failed = await open(SettingsPage);
      expect([start(failed).exists(), failed.find('[data-part="academy-settings"]').exists(), failed.find('[role="alert"]').exists()]).toEqual([false, true, false]);
    });
  });

  it('is not for who does not administer the product: nothing is read, and the page says whose it is', async () => {
    const wrapper = await open(SettingsPage); // an editor
    expect(wrapper.find('[role="switch"]').exists()).toBe(false);
    expect(wrapper.text()).toContain(es.config.forbidden.title);
    expect(api.mock.calls.map(([url]) => url as string)).toEqual([]);
  });
});

// ADR-0170 §4: what was shown, opened and answered, and what nobody has written yet.
describe('the indicators of Dojo', () => {
  const INDICATORS = '/api/knowledge/products/p1/indicators';
  const COUNTS = '/api/tickets/topic-counts';
  const did = { shown: 4, opened: 3, resolved: 1, unresolved: 1, tickets: 1, academy: { opened: 2, resolved: 1, unresolved: 0 } };
  const copy = es.dojo.indicators;
  /** Local midnights, as the API is given them: the first day's and the one after the last. */
  const days = (from: Date, to: Date): { from: string; to: string } => ({ from: from.toISOString(), to: to.toISOString() });
  const asked = (url: string): unknown[] => api.mock.calls.filter(([called]) => called === url).map(([, options]) => (options as { query: unknown }).query);
  const has = (wrapper: Awaited<ReturnType<typeof open>>, part: string): boolean => wrapper.find(`[data-part="${part}"]`).exists();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 24, 15, 30));
    desk = ['p1'];
    answers[INDICATORS] = { suggestsArticles: true, totals: did, items: [{ articleId: ID, title: content.title, published: true, topicIds: ['t2'], ...did, reviewOn: '2027-06-24', improve: ['ANSWERS'] }] };
    answers[COUNTS] = { counts: [{ topicId: 't1', count: 12, capped: false }] };
  });
  afterEach(() => vi.useRealTimers());

  it('are those of the last 30 days for whoever publishes, with the topics of the tickets that have no article', async () => {
    const wrapper = await open(IndicatorsPage);
    expect(wrapper.get('h1').text()).toBe('Indicadores');
    const { from, to } = days(new Date(2026, 10, 25), new Date(2026, 11, 25));
    expect(asked(INDICATORS)).toEqual([{ from, to }]);
    expect(asked(COUNTS)).toEqual([{ productId: 'p1', createdFrom: from, createdTo: to }]);
    expect(rangeText(wrapper, 'indicators-range')).toBe('Periodo: 25 nov 2026 – 24 dic 2026');
    expect(wrapper.get('[data-part="indicators-shown"]').text()).toContain('3 de 4');
    expect(wrapper.get('[data-part="academy-resolved"]').text()).toContain('1 de 1');
    expect(wrapper.get('[data-part="uncovered-topic"]').text()).toContain('Cuenta');
  });

  const description = (wrapper: Awaited<ReturnType<typeof open>>): string => wrapper.get('header [data-part="description"]').text();
  const told = (wrapper: Awaited<ReturnType<typeof open>>): string => wrapper.get('p[role="status"]').text();

  it('say in the head what there is to write and to improve, and tell a screen reader when that changes', async () => {
    const wrapper = await open(IndicatorsPage);
    const said = 'En estos 30 días hay 1 tema por escribir y 1 artículo por mejorar.';
    expect([description(wrapper), told(wrapper)]).toEqual([said, said]);
    expect(wrapper.find('header [data-part="indicators-range"]').exists()).toBe(true);
    let arrive: (value: unknown) => void = () => undefined;
    answers[INDICATORS] = new Promise((resolve) => (arrive = resolve));
    await pickDays(wrapper, 'indicators-range', '2026-12-24');
    expect([description(wrapper), told(wrapper)]).toEqual([copy.description, '']);
    arrive({ suggestsArticles: true, totals: did, items: [] });
    await flushPromises();
    expect(told(wrapper)).toBe('En este día hay 1 tema por escribir.');
  });

  it('say of the articles alone where the topics cannot be told, and give the other card the whole width', async () => {
    desk = ['p2'];
    const wrapper = await open(IndicatorsPage);
    expect(description(wrapper)).toBe('En estos 30 días hay 1 artículo por mejorar.');
    expect(wrapper.find('[data-part="articles-to-improve"]').exists()).toBe(true);
    desk = ['p1'];
    answers[COUNTS] = refusal('API_UNREACHABLE');
    expect(description(await open(IndicatorsPage))).toBe('En estos 30 días hay 1 artículo por mejorar.');
  });

  it('put what to write and what to improve before the figures, and the table last, with what the period takes in', async () => {
    const wrapper = await open(IndicatorsPage);
    const order = wrapper.findAll('[data-part="uncovered-topics"], [data-part="articles-to-improve"], [data-part="indicator-figures"], [data-part="indicator-table"], [data-part="indicators-period"]').map((part) => part.attributes('data-part'));
    expect(order).toEqual(['uncovered-topics', 'articles-to-improve', 'indicator-figures', 'indicator-table', 'indicators-period']);
    expect(wrapper.get('[data-part="indicators-period"]').text()).toBe(copy.rangeHint);
  });

  it('show what to write in place of the figures and of the table while nothing is published and nothing counted', async () => {
    const nothing = { opened: 0, resolved: 0, unresolved: 0 };
    answers[INDICATORS] = { suggestsArticles: true, totals: { shown: 0, ...nothing, tickets: 0, academy: nothing }, items: [] };
    const wrapper = await open(IndicatorsPage);
    expect(wrapper.text()).toContain(copy.unwritten.title);
    expect(has(wrapper, 'uncovered-topic')).toBe(true);
    for (const part of ['articles-to-improve', 'indicator-figures', 'indicator-table']) expect(has(wrapper, part)).toBe(false);
  });

  it('are read again for another period, and those of the one before are not shown meanwhile', async () => {
    const wrapper = await open(IndicatorsPage);
    let arrive: (value: unknown) => void = () => undefined;
    answers[INDICATORS] = new Promise((resolve) => (arrive = resolve));
    await pickDays(wrapper, 'indicators-range', '2026-12-01');
    expect(asked(INDICATORS).at(-1)).toEqual(days(new Date(2026, 11, 1), new Date(2026, 11, 25)));
    expect(has(wrapper, 'indicators-shown')).toBe(false);
    expect(wrapper.text()).toContain(es.common.loading);
    arrive({ suggestsArticles: true, totals: did, items: [] });
    await flushPromises();
    expect(has(wrapper, 'indicators-shown')).toBe(true);
  });

  it('say on the dates that the period is too long, and nothing under it', async () => {
    answers[INDICATORS] = Object.assign(new Error('422'), { data: { data: { code: 'VALIDATION_FAILED', errors: [{ pointer: '#/to', detail: 'x', code: 'custom' }] } } });
    const wrapper = await open(IndicatorsPage);
    expect(wrapper.get('[data-part="indicators-range"] [data-part="error"]').text()).toBe(es.config.satisfactionReport.range.tooLong);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(has(wrapper, 'uncovered-topics')).toBe(false);
  });

  it('say why they could not be read and are read again, the topics on their own', async () => {
    answers[INDICATORS] = refusal('API_UNREACHABLE');
    const failed = await open(IndicatorsPage);
    answers[INDICATORS] = { suggestsArticles: true, totals: did, items: [] };
    await failed.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(has(failed, 'indicators-shown')).toBe(true);

    answers[COUNTS] = refusal('API_UNREACHABLE');
    const wrapper = await open(IndicatorsPage);
    expect(has(wrapper, 'indicators-shown')).toBe(true);
    expect(wrapper.get('[data-part="uncovered-topics"] [role="alert"]').text()).toContain(es.errors.API_UNREACHABLE);
    answers[COUNTS] = { counts: [{ topicId: 't1', count: 12, capped: false }] };
    await wrapper.get('[data-part="uncovered-topics"] button').trigger('click');
    await flushPromises();
    expect(has(wrapper, 'uncovered-topic')).toBe(true);
  });

  it('neither ask nor say anything of the tickets to whoever has no role in Desk in the product', async () => {
    desk = ['p2'];
    const wrapper = await open(IndicatorsPage);
    expect(has(wrapper, 'indicators-shown')).toBe(true);
    expect(has(wrapper, 'uncovered-topics')).toBe(false);
    expect(asked(COUNTS)).toEqual([]);
  });

  it('are not for who does not publish in the product: nothing is read, and the page says whose they are', async () => {
    products.value = [{ ...HELP, access: 'AUTHOR' }];
    const wrapper = await open(IndicatorsPage);
    expect(wrapper.text()).toContain(copy.forbidden.title);
    expect(has(wrapper, 'indicators-range')).toBe(false);
    expect([...asked(INDICATORS), ...asked(COUNTS)]).toEqual([]);
  });

  it('take only the administrator of the product to the setting that turns the suggestions on', async () => {
    const none = { opened: 0, resolved: 0, unresolved: 0 };
    answers[INDICATORS] = { suggestsArticles: false, totals: { shown: 0, ...none, tickets: 0, academy: none }, items: [{ articleId: ID, title: content.title, published: true, topicIds: [], shown: 0, ...none, tickets: 0, academy: none, reviewOn: '2027-06-24', improve: [] }] };
    const editor = await open(IndicatorsPage);
    expect(editor.text()).toContain(copy.off.title);
    expect(editor.find('a[href="/dojo/settings"]').exists()).toBe(false);
    expect(has(editor, 'uncovered-topic')).toBe(true); // what to write first, before anything is suggested
    products.value = [{ ...HELP, access: 'ADMIN' }];
    expect((await open(IndicatorsPage)).find('a[href="/dojo/settings"]').exists()).toBe(true);
  });
});

// ADR-0177 §3: the paths of a product, over its courses.
describe('the paths of Dojo', () => {
  const PATHS = '/api/knowledge/learning-paths';
  const COURSES = '/api/knowledge/courses';
  const path: LearningPath = { id: ID, productId: 'p1', status: 'PUBLISHED', title: 'Para administrar', description: 'En orden', courseIds: ['c1'], certificate: false, language: 'es', translations: [], version: 2, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: null };
  const course = { id: 'c1', status: 'PUBLISHED', title: 'Primeros pasos', articleIds: [], certificate: false, exam: null, languages: ['es'], finishers: 0, minutes: 3, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: null };
  const asked = (): string[] => api.mock.calls.map(([url]) => url as string);
  beforeEach(() => {
    answers[PATHS] = { items: [{ ...path, languages: ['es'], finishers: 3 }] };
    answers[COURSES] = { items: [course] };
    answers[`${PATHS}/${ID}`] = path;
    answers[`${PATHS}/${ID}/completions?limit=1`] = { total: 0, items: [], nextCursor: null };
    answers[`${PATHS}/${ID}/completions?limit=20`] = { total: 0, items: [], nextCursor: null };
  });

  it('are listed for the product in use with their courses, and a new one is offered', async () => {
    const wrapper = await open(PathsPage);
    expect(wrapper.get('h1').text()).toBe(es.dojo.paths.title);
    expect(api).toHaveBeenCalledWith(PATHS, { query: { productId: 'p1' } });
    expect(wrapper.get('[data-part="path-title"]').text()).toBe(path.title);
    expect(wrapper.get('[data-part="path-step"]').text()).toContain(course.title);
    await wrapper.get('[data-part="path-add"]').trigger('click');
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/dojo/paths/new');
  });

  it('are not for who only writes: nothing is read, and the page says whose they are', async () => {
    products.value = [{ ...HELP, access: 'AUTHOR' }];
    for (const page of [PathsPage, NewPathPage]) expect((await open(page)).text()).toContain(es.dojo.paths.forbidden.title);
    expect(asked().filter((url) => url.startsWith(PATHS) || url.startsWith(COURSES))).toEqual([]);
  });

  it('open with the courses of their own product, and start empty with them to choose from', async () => {
    const wrapper = await open(PathPage);
    expect(wrapper.get('h1').text()).toBe(path.title);
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe('/dojo/paths');
    expect(wrapper.get('[data-part="course-article-title"]').text()).toBe(course.title);
    const created = await open(NewPathPage);
    expect(created.get('h1').text()).toBe(es.dojo.paths.add);
    await created.get('[data-part="course-insert"]').trigger('click');
    expect(created.get('[data-part="course-candidate-title"]').text()).toBe(course.title);
  });

  it('say that one does not exist or is out of reach', async () => {
    answers[`${PATHS}/${ID}`] = refusal('LEARNING_PATH_NOT_FOUND');
    expect((await open(PathPage)).get('[role="alert"]').text()).toContain(es.errors.LEARNING_PATH_NOT_FOUND);
  });
});
