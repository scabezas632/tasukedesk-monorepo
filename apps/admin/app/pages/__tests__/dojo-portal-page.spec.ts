// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { AcademyPortal, KnowledgeProduct } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import PortalPage from '../dojo/settings/portal.vue';

const HELP: KnowledgeProduct = { id: 'p1', name: 'Obra Pro', active: true, access: 'ADMIN', academyName: 'Academia Obra Pro' };
const NOTHING = { es: '', en: '' };
const portalOf = (accountName: string | null = null): AcademyPortal => ({
  on: false, name: null, title: 'Academia Obra Pro', domain: null, url: null, accountName, signInUrl: null, language: 'es', welcome: { title: NOTHING, text: NOTHING }, links: [], headerColor: null, inheritedHeaderColor: '#2494ff', identified: false,
  domains: [{ name: 'academia.example.com', url: 'https://academia.example.com', returnUrl: 'https://academia.example.com/sign-in/return', taken: false }],
});
const PORTAL = '/api/knowledge/products/p1/portal';

let products: Ref<KnowledgeProduct[]>;
let productId: Ref<string | undefined>;
let answers: Record<string, unknown>;
let sent: unknown[];
let memberships: Array<{ productId: string; role: string }>;
let head: { title?: () => string };
let leaving: ((to: { path: string }) => unknown) | undefined;
let api: ReturnType<typeof vi.fn>;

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

vi.mock('vue-router', () => ({ onBeforeRouteLeave: (guard: typeof leaving) => void (leaving = guard), onBeforeRouteUpdate: () => undefined }));

beforeEach(() => {
  [products, productId, sent, memberships, head, leaving] = [ref([HELP]), ref('p1'), [], [{ productId: 'p1', role: 'PRODUCT_ADMIN' }], {}, undefined];
  answers = { [PORTAL]: portalOf(), [`${PORTAL}/preview`]: '<h1>p1</h1>', '/api/knowledge/products/p2/portal': portalOf('Otro'), '/api/knowledge/products/p2/portal/preview': '<h1>p2</h1>' };
  api = vi.fn((url: string) => (answers[url] instanceof Error ? Promise.reject(answers[url]) : Promise.resolve(answers[url])));
  const me = { error: ref(), refresh: vi.fn() };
  const catalog = { data: ref({ items: products.value }), error: ref(), refresh: vi.fn() };
  for (const [name, value] of Object.entries({
    useHead: (said: typeof head) => void (head = said),
    useApi: () => api,
    useAsyncData: asyncData,
    useConfigSubmit: (refresh: () => Promise<unknown>) => async (action: unknown) => {
      sent.push(action);
      await refresh();
      return { ok: true };
    },
    useWorkspace: () => ({ me, agent: ref({ memberships }), selfHosted: ref(true) }),
    useDojo: () => ({ catalog, products, productId, product: { get value() { return products.value.find((product) => product.id === productId.value); }, __v_isRef: true } }),
  })) vi.stubGlobal(name, value);
});
let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  vi.unstubAllGlobals();
});
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
async function open() {
  const wrapper = mount(PortalPage, { global: { stubs: { NuxtLink } }, attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

// ADR-0176 §1, §3: the page where the administrator of a product sets up the portal of its academy.
describe('the page of the portal of the academy', () => {
  const reads = (url: string): number => api.mock.calls.filter(([asked]) => asked === url).length;

  it('has its title, what it is for, the way back to the settings, and draws the portal of the product', async () => {
    const wrapper = await open();
    expect([wrapper.get('h1').text(), wrapper.get('[data-part="description"]').text(), head.title?.()]).toEqual([es.dojo.portal.title, es.dojo.portal.description, es.dojo.portal.title]);
    expect([wrapper.get('[data-part="back"]').text(), wrapper.get('[data-part="back"]').attributes('href')]).toEqual(['Configuración', '/dojo/settings']);
    expect(wrapper.get('iframe').attributes('srcdoc')).toBe('<h1>p1</h1>');
    expect(api).toHaveBeenCalledWith(`${PORTAL}/preview`, expect.objectContaining({ method: 'POST', body: expect.objectContaining({ locale: 'es' }) }));
    expect(wrapper.get('[data-part="portal-identity"]').attributes('href')).toBe('/product/identity?product=p1');
  });

  it('says whose it is to whoever does not administer the product, and reads nothing', async () => {
    products.value = [{ ...HELP, access: 'EDITOR' }];
    const wrapper = await open();
    expect(wrapper.text()).toContain(es.config.forbidden.title);
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="portal-save"]').exists()).toBe(false);
  });

  it('says that there is no product, and that the portal could not be read', async () => {
    productId.value = undefined;
    expect((await open()).text()).toContain(es.config.noProduct.title);
    productId.value = 'p1';
    answers[PORTAL] = new Error('down');
    expect((await open()).find('button').text()).toBe(es.common.retry);
  });

  it('links its look to whoever administers the product in Desk only', async () => {
    expect((await open()).get('[data-part="portal-look"]').attributes('href')).toBe('/product/public-pages?product=p1');
    memberships = [];
    expect((await open()).find('[data-part="portal-look"]').exists()).toBe(false);
  });

  it('saves what was written and reads the portal again', async () => {
    const wrapper = await open();
    await wrapper.get('[data-part="portal-account"] input').setValue('iBuilder');
    answers[PORTAL] = portalOf('iBuilder');
    await wrapper.get('[data-part="portal-save"]').trigger('click');
    await flushPromises();
    expect(sent).toEqual([{ kind: 'dojo.portal', owner: { productId: 'p1' }, changes: { accountName: 'iBuilder' } }]);
    expect(reads(PORTAL)).toBe(2);
    expect(wrapper.find('[data-part="portal-unsaved"]').exists()).toBe(false);
  });

  it('starts over with another product', async () => {
    products.value.push({ ...HELP, id: 'p2', name: 'Otro' });
    const wrapper = await open();
    await wrapper.get('[data-part="portal-account"] input').setValue('iBuilder');
    productId.value = 'p2';
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-part="portal-account"] input').element.value).toBe('Otro');
    expect(wrapper.get('iframe').attributes('srcdoc')).toBe('<h1>p2</h1>');
  });

  it('asks before leaving with changes not saved, and not without them', async () => {
    const wrapper = await open();
    expect(leaving?.({ path: '/dojo/settings' })).toBe(true);
    await wrapper.get('[data-part="portal-account"] input').setValue('iBuilder');
    const answer = leaving?.({ path: '/dojo/settings' }) as Promise<boolean>;
    await flushPromises();
    await wrapper.get('[data-part="keep-editing"]').trigger('click');
    expect(await answer).toBe(false);
  });
});
