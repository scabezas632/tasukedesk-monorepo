// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref, watch } from 'vue';
import type { Component, Ref } from 'vue';
import type { Article, ArticleListItem, KnowledgeProduct } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import { useDojoTopics } from '../../composables/useDojoTopics';
import ArticlePage from '../dojo/articles/[id].vue';
import NewArticlePage from '../dojo/articles/new.vue';
import DojoPage from '../dojo/index.vue';
import SettingsPage from '../dojo/settings.vue';

/** The pages of Dojo (ADR-0170 §1, §8, §9), outside Nuxt. */
const ID = '0199a1b2-0000-7000-8000-000000000001';
const HELP: KnowledgeProduct = { id: 'p1', name: 'Mesa de ayuda', active: true, access: 'EDITOR' };
const content = { title: 'Cambiar la clave', summary: 'Los pasos', text: '# Entra', topicIds: ['t1'], language: 'es' as const };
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
let api: ReturnType<typeof vi.fn>;
const router = { push: vi.fn(), replace: vi.fn() };
const me = { error: ref<unknown>(), refresh: vi.fn(() => Promise.resolve()) };
const refusal = (code: string): Error => Object.assign(new Error('x'), { data: { data: { code } } });

/** `useAsyncData` as the pages use it: it reads at once and again when what it watches changes. */
function asyncData<T>(_key: unknown, read: () => Promise<T>, options: { watch?: Ref<unknown>[] } = {}) {
  const [data, error] = [ref<T>(), ref<unknown>()];
  const refresh = async (): Promise<void> => {
    error.value = undefined;
    try {
      data.value = await read();
    } catch (failure) {
      error.value = failure;
    }
  };
  if (options.watch !== undefined) watch(options.watch, () => void refresh());
  void refresh();
  return { data, error, refresh };
}

beforeEach(() => {
  products = ref([HELP]);
  productId = ref('p1');
  catalog = { data: ref({ items: products.value }), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) };
  sent = [];
  refused = undefined;
  answers = {
    '/api/knowledge/products/p1/settings': { suggestsArticles: false },
    '/api/knowledge/articles': { items: [listed] },
    '/api/knowledge/products/p1/topics': { items: [{ id: 't1', productId: 'p1', name: 'Cuenta', parentTopicId: null, depth: 1, archived: false }] },
    [`/api/knowledge/articles/${ID}`]: article,
    [`/api/knowledge/articles/${ID}/versions`]: { items: [] },
    [`/api/knowledge/articles/${ID}/editing`]: { others: [] },
  };
  api = vi.fn((url: string) => (answers[url] instanceof Error ? Promise.reject(answers[url]) : url in answers ? Promise.resolve(answers[url]) : Promise.reject(new Error(`unexpected ${url}`))));
  router.push.mockClear();
  router.replace.mockClear();
  const states = new Map<string, Ref<unknown>>();
  for (const [name, value] of Object.entries({
    useHead: () => undefined,
    definePageMeta: () => undefined,
    useApi: () => api,
    useAsyncData: asyncData,
    useDojoTopics,
    useConfigSubmit: (refresh: () => Promise<unknown>) => async (action: unknown) => {
      sent.push(action);
      if (refused !== undefined) return { ok: false, code: refused };
      answers['/api/knowledge/products/p1/settings'] = { suggestsArticles: true };
      await refresh();
      return { ok: true };
    },
    useRouter: () => router,
    useRoute: () => reactive({ params: { id: ID } }),
    useState: (key: string, make: () => unknown) => states.get(key) ?? states.set(key, ref(make())).get(key),
    useWorkspace: () => ({ me }),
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
  it('lists those of the product in use, and offers a new one to whoever writes', async () => {
    const wrapper = await open(DojoPage);
    expect(wrapper.get('h1').text()).toBe('Artículos');
    expect(wrapper.get('[data-part="context"]').text()).toBe('Mesa de ayuda');
    expect(api).toHaveBeenCalledWith('/api/knowledge/articles', { query: { productId: 'p1' } });
    expect(wrapper.get('[data-part="article-title"]').text()).toBe(content.title);
    await wrapper.get('[data-part="article-add"]').trigger('click');
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/dojo/articles/new');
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
});

// ADR-0170 §4: «Sugerir artículos en el widget», off by default in every product, and its administrator's to turn on.
describe('the settings of Dojo', () => {
  const administered = (): void => void (products.value = [{ ...HELP, access: 'ADMIN' }]);
  const toggle = (wrapper: Awaited<ReturnType<typeof open>>) => wrapper.get('[data-part="article-suggestions"] [role="switch"]');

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

  it('is not for who does not administer the product: nothing is read, and the page says whose it is', async () => {
    const wrapper = await open(SettingsPage); // an editor
    expect(wrapper.find('[role="switch"]').exists()).toBe(false);
    expect(wrapper.text()).toContain(es.config.forbidden.title);
    expect(api.mock.calls.map(([url]) => url as string)).not.toContain('/api/knowledge/products/p1/settings');
  });
});
