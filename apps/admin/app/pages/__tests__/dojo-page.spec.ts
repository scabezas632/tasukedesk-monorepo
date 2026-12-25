// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref, watch } from 'vue';
import type { Component, Ref } from 'vue';
import type { Article, ArticleListItem, Exam, KnowledgeProduct, LearningPath } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import { pickDays, rangeText } from '../../test-support/date-range';
import { noExam } from '../../test-support/exam';
import ArticleEditor from '../../components/dojo/ArticleEditor.vue';
import LearningPathEditor from '../../components/dojo/LearningPathEditor.vue';
import { useDojoTopicTickets } from '../../composables/useDojoTopicTickets';
import { useDojoTopics } from '../../composables/useDojoTopics';
import ExamPage from '../dojo/[subject]/[id]/exam.vue';
import ArticlePage from '../dojo/articles/[id].vue';
import NewArticlePage from '../dojo/articles/new.vue';
import DojoPage from '../dojo/index.vue';
import IndicatorsPage from '../dojo/indicators.vue';
import LearningPathPage from '../dojo/paths/[id].vue';
import LearningPathsPage from '../dojo/paths/index.vue';
import NewLearningPathPage from '../dojo/paths/new.vue';
import SettingsPage from '../dojo/settings.vue';

/** The pages of Dojo (ADR-0170 §1, §8, §9), outside Nuxt. */
const ID = '0199a1b2-0000-7000-8000-000000000001';
const SETTINGS = '/api/knowledge/products/p1/settings';
const HELP: KnowledgeProduct = { id: 'p1', name: 'Mesa de ayuda', active: true, access: 'EDITOR', academyName: 'Academia' };
const content = { title: 'Cambiar la clave', summary: 'Los pasos', text: '# Entra', topicIds: ['t1'], language: 'es' as const, videos: [] };
const listed: ArticleListItem = { id: ID, title: content.title, status: 'PUBLISHED', topicIds: ['t1'], language: 'es', hasDraft: false, publishedAt: null, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: null, review: null };
const article: Article = {
  id: ID, productId: 'p1', status: 'PUBLISHED', version: 2, draft: null, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: null, review: null,
  published: { number: 1, content, publishedAt: '2026-12-24T12:00:00.000Z', publishedBy: { agentId: 'a1', displayName: 'Ana' } },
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
    [SETTINGS]: { suggestsArticles: false, academyName: null, academyUrl: null, sharesCertificates: false, showsCompanyProgress: false, certificateAddress: { url: 'https://academia.example.com', forCustomers: true } },
    '/api/knowledge/articles': { items: [listed] },
    '/api/knowledge/products/p1/topics': { items: [{ id: 't1', productId: 'p1', name: 'Cuenta', parentTopicId: null, depth: 1, archived: false }] },
    [`/api/knowledge/articles/${ID}`]: article,
    [`/api/knowledge/articles/${ID}/versions`]: { items: [] },
    [`/api/knowledge/articles/${ID}/editing`]: { others: [] },
    [`/api/knowledge/exams/article/${ID}`]: noExam('ARTICLE', ID),
    [`/api/knowledge/exams/path/${ID}`]: noExam('PATH', ID),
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
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
async function open(page: Component) {
  const wrapper = mount(page, { global: { stubs: { NuxtLink } }, attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

describe('the articles of Dojo', () => {
  it('lists those of the product in use under a title alone, with their search, and offers a new one to whoever writes', async () => {
    const wrapper = await open(DojoPage);
    expect(wrapper.get('h1').text()).toBe('Artículos');
    for (const part of ['context', 'description']) expect(wrapper.find(`header [data-part="${part}"]`).exists()).toBe(false);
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
      return wrapper.get<HTMLInputElement>('[data-part="article-topics"] input[type="checkbox"]').element.checked;
    };
    expect(await chosen('t1')).toBe(true);
    for (const other of ['t9', ['t1'], undefined]) expect(await chosen(other)).toBe(false);
    answers['/api/knowledge/products/p1/topics'] = { items: [{ id: 't1', productId: 'p1', name: 'Cuenta', parentTopicId: null, depth: 1, archived: true }] };
    query = { topic: 't1' };
    expect((await open(NewArticlePage)).find('[data-part="article-topics"] input[type="checkbox"]').exists()).toBe(false);
  });
});

// ADR-0170 §5, §9: the learning paths of a product, for whoever publishes its articles.
describe('the learning paths of Dojo', () => {
  const PATHS = '/api/knowledge/learning-paths';
  const path: LearningPath = { id: ID, productId: 'p1', status: 'PUBLISHED', title: 'Primeros pasos', description: 'Para empezar', articleIds: [ID], certificate: true, version: 2, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: null };
  const asked = (): string[] => api.mock.calls.map(([url]) => url as string);
  beforeEach(() => {
    answers[PATHS] = { items: [{ ...path, exam: null, finishers: 4 }] };
    answers[`${PATHS}/${ID}`] = path;
    for (const kind of ['learning-paths', 'articles']) answers[`/api/knowledge/${kind}/${ID}/completions?limit=20`] = { total: 1, items: [{ contactId: 'c1', name: 'Ana Rojas', company: null, completedAt: '2026-12-24T12:00:00.000Z', certificate: null }], nextCursor: null };
  });

  it('are listed for the product in use, and a new one is offered', async () => {
    const wrapper = await open(LearningPathsPage);
    expect(wrapper.get('h1').text()).toBe(es.dojo.paths.title);
    expect(api).toHaveBeenCalledWith(PATHS, { query: { productId: 'p1' } });
    expect(wrapper.get('[data-part="path-title"]').text()).toBe(path.title);
    await wrapper.get('[data-part="path-add"]').trigger('click');
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/dojo/paths/new');
  });

  it('are not for who only writes: nothing is read, and the page says whose they are', async () => {
    products.value = [{ ...HELP, access: 'AUTHOR' }];
    for (const page of [LearningPathsPage, NewLearningPathPage]) expect((await open(page)).text()).toContain(es.dojo.paths.forbidden.title);
    expect(asked().filter((url) => url.startsWith(PATHS))).toEqual([]);
  });

  it('open with the articles of their own product, whichever the one in use, and link who completed them for whoever has Desk', async () => {
    products.value = [{ ...HELP, id: 'p2', name: 'Pagos', access: 'READER' }, HELP];
    productId.value = 'p2';
    const wrapper = await open(LearningPathPage);
    expect(wrapper.get('h1').text()).toBe(path.title);
    expect(wrapper.get('[data-part="context"]').text()).toBe('Mesa de ayuda');
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe('/dojo/paths');
    expect(api).toHaveBeenCalledWith('/api/knowledge/articles', { query: { productId: 'p1' } });
    expect(wrapper.get('[data-part="path-article-title"]').text()).toBe(content.title);
    expect(wrapper.get('[data-part="completer-name"]').element.tagName).not.toBe('A');
    desk = ['p1'];
    expect((await open(LearningPathPage)).get('[data-part="completer-name"]').attributes('href')).toBe('/contacts/c1');
    expect((await open(ArticlePage)).get('[data-part="completer-name"]').attributes('href')).toBe('/contacts/c1');
  });

  it('say that one does not exist or is out of reach', async () => {
    answers[`${PATHS}/${ID}`] = refusal('LEARNING_PATH_NOT_FOUND');
    expect((await open(LearningPathPage)).get('[role="alert"]').text()).toContain(es.errors.LEARNING_PATH_NOT_FOUND);
  });

  it('keep what the agent is writing when the articles cannot be read again', async () => {
    const wrapper = await open(LearningPathPage);
    await wrapper.get('[data-part="path-title"] textarea').setValue('Otro título');
    const outdated = (): void => (wrapper.getComponent(LearningPathEditor).vm as unknown as { $emit(event: 'outdated'): void }).$emit('outdated');
    answers['/api/knowledge/articles'] = refusal('API_UNREACHABLE');
    outdated();
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-part="path-title"] textarea').element.value).toBe('Otro título');
    expect(wrapper.get('[data-part="path-article-title"]').text()).toBe(content.title);
    answers['/api/knowledge/articles'] = { items: [{ ...listed, title: 'Con otro nombre' }] };
    outdated();
    await flushPromises();
    expect(wrapper.get('[data-part="path-article-title"]').text()).toBe('Con otro nombre');
  });

  it('say that nobody gets their certificate while the academy of their product has no name (ADR-0170 §7)', async () => {
    const warns = async (page: Component): Promise<boolean> => {
      const wrapper = await open(page);
      const certificate = wrapper.get('[data-part="certificate"] [role="switch"]');
      if (certificate.attributes('aria-checked') === 'false') await certificate.trigger('click');
      return wrapper.find('[data-part="certificate-no-name"]').exists();
    };
    expect([await warns(LearningPathPage), await warns(NewLearningPathPage)]).toEqual([false, false]);
    products.value = [{ ...HELP, academyName: null }];
    expect([await warns(LearningPathPage), await warns(NewLearningPathPage)]).toEqual([true, true]);
  });

  it('start empty, with the articles of the product to choose from', async () => {
    const wrapper = await open(NewLearningPathPage);
    expect(wrapper.get('h1').text()).toBe(es.dojo.paths.add);
    await wrapper.get('[data-part="path-insert"]').trigger('click');
    expect(wrapper.get('[data-part="path-candidate-title"]').text()).toBe(content.title);
  });
});

// ADR-0170 §6, §9: the exam of an article or of a path, on a page of its own.
describe('the page of an exam', () => {
  const EXAM = `/api/knowledge/exams/article/${ID}`;
  const exam: Exam = {
    ...noExam('ARTICLE', ID), title: content.title, version: 2, enabled: true,
    questions: [{ id: 'q1', kind: 'TRUE_FALSE', text: '¿La clave se cambia en Perfil?', options: [], answer: true, reviewArticleId: null, asked: 0, missed: 0 }],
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

  it('is the one of a path at the address of paths', async () => {
    params.subject = 'paths';
    answers[`/api/knowledge/exams/path/${ID}`] = { ...noExam('PATH', ID), title: 'Primeros pasos' };
    const wrapper = await open(ExamPage);
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe(`/dojo/paths/${ID}`);
    expect(wrapper.text()).toContain(es.dojo.exam.enabled.path);
  });

  it('takes no other address', async () => {
    await open(ExamPage);
    const takes = (address: object): boolean | undefined => meta.validate?.({ params: address });
    expect([{ subject: 'articles', id: ID }, { subject: 'paths', id: ID }, { subject: 'settings', id: ID }, { subject: 'articles', id: 'new' }, { subject: ['articles'], id: ID }].map(takes)).toEqual([true, true, false, false, false]);
  });

  it('shows nothing of the exam before it while the next one loads', async () => {
    const wrapper = await open(ExamPage);
    const answer = Promise.withResolvers<Exam>();
    answers[`/api/knowledge/exams/path/${ID}`] = answer.promise;
    params.subject = 'paths'; // the same id, another subject
    await flushPromises();
    expect(wrapper.find('[data-part="exam-editor"]').exists()).toBe(false);
    answer.resolve({ ...noExam('PATH', ID), title: 'Primeros pasos' });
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

// ADR-0170 §4, §8: «Sugerir artículos en el widget», off by default in every product, and the name and the page of its academy: its administrator's to decide.
describe('the settings of Dojo', () => {
  type Wrapper = Awaited<ReturnType<typeof open>>;
  const administered = (): void => void (products.value = [{ ...HELP, access: 'ADMIN' }]);
  const toggle = (wrapper: Wrapper) => wrapper.get('[data-part="article-suggestions"] [role="switch"]');
  const card = (wrapper: Wrapper) => wrapper.get('[data-part="academy-settings"]');
  const field = (wrapper: Wrapper, part: 'name' | 'url') => card(wrapper).get<HTMLInputElement>(`[data-part="academy-${part}"] input`);
  const written = (wrapper: Wrapper) => [field(wrapper, 'name').element.value, field(wrapper, 'url').element.value];
  async function save(wrapper: Wrapper, values: { name?: string; url?: string }): Promise<void> {
    if (values.name !== undefined) await field(wrapper, 'name').setValue(values.name);
    if (values.url !== undefined) await field(wrapper, 'url').setValue(values.url);
    await card(wrapper).get('form').trigger('submit');
    await flushPromises();
  }
  const change = (academyName: string | null, academyUrl: string | null) => ({ kind: 'dojo.academy', productId: 'p1', academyName, academyUrl });

  it('says what the setting does and shows it as it is saved, then changed', async () => {
    administered();
    const wrapper = await open(SettingsPage);
    expect(wrapper.get('h1').text()).toBe(es.dojo.settings.title);
    expect(toggle(wrapper).text()).toBe(es.dojo.settings.suggestions.label);
    expect(toggle(wrapper).attributes('aria-checked')).toBe('false');
    expect(wrapper.text()).toContain('nunca se guarda');
    await toggle(wrapper).trigger('click');
    await flushPromises();
    expect(sent).toEqual([{ kind: 'dojo.suggestions', productId: 'p1', suggestsArticles: true }]);
    expect(toggle(wrapper).attributes('aria-checked')).toBe('true');
  });

  it('says why the API refused the change, and keeps showing what is saved', async () => {
    administered();
    refused = 'ARTICLE_NOT_ALLOWED';
    const wrapper = await open(SettingsPage);
    await toggle(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="article-suggestions-error"]').text()).toContain(es.errors.ARTICLE_NOT_ALLOWED);
    expect(toggle(wrapper).attributes('aria-checked')).toBe('false');
  });

  it('gives the academy its name and its page, or takes them away', async () => {
    administered();
    const wrapper = await open(SettingsPage);
    expect(card(wrapper).text()).toContain('<tasuke-academy>'); // what puts it in the product
    expect(card(wrapper).text()).toContain(es.dojo.settings.academy.urlHint.replace('{product}', HELP.name));
    expect(written(wrapper)).toEqual(['', '']);
    kept = { academyUrl: 'https://app.obralia.example/academia' }; // without the article the address was copied with
    await save(wrapper, { name: '  Academia Obralia ', url: ' https://app.obralia.example/academia?tasuke-article=1 ' });
    expect(written(wrapper)).toEqual(['Academia Obralia', 'https://app.obralia.example/academia']);
    await save(wrapper, { url: 'https://app.obralia.example/academia?tasuke-article=2' });
    expect(written(wrapper)).toEqual(['Academia Obralia', 'https://app.obralia.example/academia']); // as it is kept, also when nothing changed
    kept = {};
    await save(wrapper, { name: ' ', url: ' ' });
    expect(written(wrapper)).toEqual(['', '']);
    expect(sent).toEqual([
      change('Academia Obralia', 'https://app.obralia.example/academia?tasuke-article=1'),
      change('Academia Obralia', 'https://app.obralia.example/academia?tasuke-article=2'),
      change(null, null),
    ]);
  });

  it('tells the rest of Dojo the name the academy was just given, which the certificates need (ADR-0170 §7)', async () => {
    products.value = [{ ...HELP, access: 'ADMIN', academyName: null }, { ...HELP, id: 'p2', academyName: 'Otra' }];
    catalog.data.value = { items: products.value, videos: true };
    const wrapper = await open(SettingsPage);
    expect(card(wrapper).text()).toContain(es.dojo.settings.academy.hint);
    await save(wrapper, { name: 'Academia Obralia' });
    expect(catalog.data.value).toEqual({ items: [{ ...HELP, access: 'ADMIN', academyName: 'Academia Obralia' }, { ...HELP, id: 'p2', academyName: 'Otra' }], videos: true });
  });

  it('says beside the page, before asking the API, that it is not an address a reply may link', async () => {
    administered();
    const wrapper = await open(SettingsPage);
    for (const wrong of ['academia', 'app.obralia.example/academia', 'http://app.obralia.example', 'mailto:ana@obralia.example', 'https://ana:clave@app.obralia.example']) {
      await save(wrapper, { url: wrong });
      expect([wrong, field(wrapper, 'url').attributes('aria-invalid')]).toEqual([wrong, 'true']);
    }
    expect(card(wrapper).text()).toContain(es.dojo.settings.academy.urlInvalid);
    expect(sent).toEqual([]);
    await save(wrapper, { url: 'https://app.obralia.example' });
    expect(field(wrapper, 'url').attributes('aria-invalid')).toBeUndefined();
    expect(sent).toHaveLength(1);
  });

  it('turns the suggestions on and leaves alone what is being written of the academy', async () => {
    administered();
    answers[SETTINGS] = { ...(answers[SETTINGS] as object), academyName: 'Academia' };
    const wrapper = await open(SettingsPage);
    await field(wrapper, 'name').setValue('Academia Obr');
    await field(wrapper, 'url').setValue('https://app');
    await toggle(wrapper).trigger('click');
    await flushPromises();
    expect(sent).toEqual([{ kind: 'dojo.suggestions', productId: 'p1', suggestsArticles: true }]);
    expect(written(wrapper)).toEqual(['Academia Obr', 'https://app']);
  });

  it('says why the API refused what was written of the academy, and keeps it', async () => {
    administered();
    refused = 'INVALID_KNOWLEDGE_SETTINGS';
    const wrapper = await open(SettingsPage);
    await save(wrapper, { name: 'Academia Obralia', url: 'https://app.obralia.example' });
    expect(wrapper.get('[data-part="academy-settings-error"]').text()).toContain(es.errors.INVALID_KNOWLEDGE_SETTINGS);
    expect(written(wrapper)).toEqual(['Academia Obralia', 'https://app.obralia.example']);
  });

  // ADR-0170 §7 and §8: «Certificados con enlace público», off by default, and the address its links start with, which nobody corrects once a link was shared.
  describe('the public link of the certificates', () => {
    const certificates = (wrapper: Wrapper) => wrapper.get('[data-part="public-certificates"]');
    const links = (wrapper: Wrapper) => certificates(wrapper).get('[role="switch"]');
    const at = (certificateAddress: { url: string; forCustomers: boolean }): void => void (answers[SETTINGS] = { ...(answers[SETTINGS] as object), certificateAddress });

    it('says what it does and where the links lead, and is turned on and off', async () => {
      administered();
      const wrapper = await open(SettingsPage);
      expect(links(wrapper).text()).toBe('Certificados con enlace público');
      expect(links(wrapper).attributes('aria-checked')).toBe('false');
      expect(certificates(wrapper).text()).toContain('Cada persona decide si hace público el suyo');
      expect(certificates(wrapper).get('[data-part="certificate-address"]').text()).toContain('https://academia.example.com/');
      expect(certificates(wrapper).find('[data-part="certificate-address-advice"]').exists()).toBe(false);
      await links(wrapper).trigger('click');
      await flushPromises();
      expect(links(wrapper).attributes('aria-checked')).toBe('true');
      await links(wrapper).trigger('click');
      await flushPromises();
      expect(sent).toEqual([true, false].map((sharesCertificates) => ({ kind: 'dojo.certificates', productId: 'p1', sharesCertificates })));
    });

    it('advises to give the installation an address for its customers first, where somebody can', async () => {
      administered();
      at({ url: 'https://desk.example.com', forCustomers: false });
      const wrapper = await open(SettingsPage);
      expect(certificates(wrapper).get('[data-part="certificate-address"]').text()).toContain('https://desk.example.com/');
      expect(certificates(wrapper).get('[data-part="certificate-address-advice"]').text()).toContain('CUSTOMER_PUBLIC_URL');
      selfHosted.value = false; // the hosted service, where an organization has no address of its own yet
      await flushPromises();
      expect(certificates(wrapper).find('[data-part="certificate-address-advice"]').exists()).toBe(false);
    });

    it('says why the API refused the change, and keeps showing what is saved', async () => {
      administered();
      refused = 'ARTICLE_NOT_ALLOWED';
      const wrapper = await open(SettingsPage);
      await links(wrapper).trigger('click');
      await flushPromises();
      expect(certificates(wrapper).get('[role="alert"]').text()).toContain(es.errors.ARTICLE_NOT_ALLOWED);
      expect(links(wrapper).attributes('aria-checked')).toBe('false');
    });
  });

  // ADR-0170 §10: «Las empresas ven el avance de su gente», off by default: with it on, whoever the product marks in its token sees what the people of their company did.
  describe('the progress by company', () => {
    const companies = (wrapper: Wrapper) => wrapper.get('[data-part="company-progress"]');
    const shown = (wrapper: Wrapper) => companies(wrapper).get('[role="switch"]');

    it('says what is seen, what never is and who sees it, and is turned on and off', async () => {
      administered();
      const wrapper = await open(SettingsPage);
      expect(shown(wrapper).text()).toBe('Las empresas ven el avance de su gente');
      expect(shown(wrapper).attributes('aria-checked')).toBe('false');
      expect(companies(wrapper).text()).toContain('Nunca sus respuestas, su nota ni los intentos que no aprobó.');
      expect(companies(wrapper).get('[data-part="company-progress-who"]').text()).toBe(`Solo lo ve quien ${HELP.name} marca en su token con companyScope. Mientras no lo haga, nadie lo ve.`);
      await shown(wrapper).trigger('click');
      await flushPromises();
      expect(shown(wrapper).attributes('aria-checked')).toBe('true');
      await shown(wrapper).trigger('click');
      await flushPromises();
      expect(sent).toEqual([true, false].map((showsCompanyProgress) => ({ kind: 'dojo.companies', productId: 'p1', showsCompanyProgress })));
    });

    it('says why the API refused the change, and keeps showing what is saved', async () => {
      administered();
      refused = 'ARTICLE_NOT_ALLOWED';
      const wrapper = await open(SettingsPage);
      await shown(wrapper).trigger('click');
      await flushPromises();
      expect(companies(wrapper).get('[role="alert"]').text()).toContain(es.errors.ARTICLE_NOT_ALLOWED);
      expect(shown(wrapper).attributes('aria-checked')).toBe('false');
    });
  });

  it('is not for who does not administer the product: nothing is read, and the page says whose it is', async () => {
    const wrapper = await open(SettingsPage); // an editor
    expect(wrapper.find('[role="switch"]').exists()).toBe(false);
    expect(wrapper.text()).toContain(es.config.forbidden.title);
    expect(api.mock.calls.map(([url]) => url as string)).not.toContain(SETTINGS);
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
    answers[INDICATORS] = { suggestsArticles: true, totals: did, items: [{ articleId: ID, title: content.title, published: true, topicIds: ['t2'], ...did }] };
    answers[COUNTS] = { counts: [{ topicId: 't1', count: 12, capped: false }] };
  });
  afterEach(() => vi.useRealTimers());

  it('are those of the last 30 days for whoever publishes, with the topics of the tickets that have no article', async () => {
    const wrapper = await open(IndicatorsPage);
    expect(wrapper.get('h1').text()).toBe('Indicadores');
    const { from, to } = days(new Date(2026, 10, 25), new Date(2026, 11, 25));
    expect(asked(INDICATORS)).toEqual([{ from, to }]);
    expect(asked(COUNTS)).toEqual([{ productId: 'p1', createdFrom: from, createdTo: to }]);
    expect(rangeText(wrapper, 'indicators-range')).toBe('25 nov 2026 – 24 dic 2026');
    expect(wrapper.get('[data-part="indicators-shown"]').text()).toContain('4');
    expect(wrapper.get('[data-part="academy-opened"]').text()).toContain('2');
    expect(wrapper.get('[data-part="uncovered-topic"]').text()).toContain('Cuenta');
  });

  it('are read again for another period, and those of the one before are not shown meanwhile', async () => {
    const wrapper = await open(IndicatorsPage);
    let arrive: (value: unknown) => void = () => undefined;
    answers[INDICATORS] = new Promise((resolve) => (arrive = resolve));
    await pickDays(wrapper, 'indicators-range', '2026-12-01');
    expect(asked(INDICATORS).at(-1)).toEqual(days(new Date(2026, 11, 1), new Date(2026, 11, 25)));
    expect(has(wrapper, 'indicators-shown')).toBe(false);
    expect(wrapper.find('[role="status"]').exists()).toBe(true);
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
    answers[INDICATORS] = { suggestsArticles: false, totals: { shown: 0, ...none, tickets: 0, academy: none }, items: [] };
    const editor = await open(IndicatorsPage);
    expect(editor.text()).toContain(copy.off.title);
    expect(editor.find('a[href="/dojo/settings"]').exists()).toBe(false);
    expect(has(editor, 'uncovered-topic')).toBe(true); // what to write first, before anything is suggested
    products.value = [{ ...HELP, access: 'ADMIN' }];
    expect((await open(IndicatorsPage)).find('a[href="/dojo/settings"]').exists()).toBe(true);
  });
});
