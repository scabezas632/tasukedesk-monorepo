// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { KnowledgeProduct, KnowledgeSettings } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import CertificatePage from '../dojo/settings/certificate.vue';

const HELP: KnowledgeProduct = { id: 'p1', name: 'Obra Pro', active: true, access: 'ADMIN', academyName: 'Academia Obra Pro' };
const settingsOf = (frame: 'classic' | 'plain' = 'classic'): KnowledgeSettings => ({ suggestsArticles: false, academyName: 'Academia Obra Pro', academyUrl: null, portal: null, sharesCertificates: false, showsCompanyProgress: false, certificate: { header: 'band', frame, medal: true, title: { es: 'Certificado', en: 'Certificate' }, signature: null }, certificateBrand: { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' }, certificateAddress: { url: 'https://academia.example.com', forCustomers: true } });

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
  answers = { '/api/knowledge/products/p1/settings': settingsOf(), '/api/knowledge/products/p2/settings': settingsOf('plain') };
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
    useWorkspace: () => ({ me, agent: ref({ memberships }) }),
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
  const wrapper = mount(CertificatePage, { global: { stubs: { NuxtLink } }, attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

// ADR-0170 §7, §9: the page where the administrator of a product chooses how its certificates look.
describe('the page of the design of the certificates', () => {
  it('has its title, what it is for, the way back to the settings and the title of the tab', async () => {
    const wrapper = await open();
    expect(wrapper.get('h1').text()).toBe('Certificado');
    expect(wrapper.get('[data-part="description"]').text()).toBe('Cómo se ve el certificado de tu academia.');
    expect([wrapper.get('[data-part="back"]').text(), wrapper.get('[data-part="back"]').attributes('href')]).toEqual(['Configuración', '/dojo/settings']);
    expect(head.title?.()).toBe('Certificado');
    expect(wrapper.find('[data-part="certificate-save"]').exists()).toBe(true);
  });

  it('says whose it is to whoever does not administer the product, and reads nothing', async () => {
    products.value = [{ ...HELP, access: 'EDITOR' }];
    const wrapper = await open();
    expect(wrapper.text()).toContain(es.config.forbidden.title);
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="certificate-save"]').exists()).toBe(false);
  });

  it('says that there is no product, and that the settings could not be read', async () => {
    productId.value = undefined;
    expect((await open()).text()).toContain(es.config.noProduct.title);
    productId.value = 'p1';
    answers['/api/knowledge/products/p1/settings'] = new Error('down');
    expect((await open()).find('button').text()).toBe(es.common.retry);
  });

  it('links the brand of the product to whoever administers it in Desk only', async () => {
    expect((await open()).find('[data-part="certificate-brand-link"]').exists()).toBe(true);
    memberships = [];
    expect((await open()).find('[data-part="certificate-brand-link"]').exists()).toBe(false);
  });

  it('saves what was chosen and reads the settings again', async () => {
    const wrapper = await open();
    await wrapper.get('input[name="certificate-frame"][value="plain"]').setValue(true);
    answers['/api/knowledge/products/p1/settings'] = settingsOf('plain');
    await wrapper.get('[data-part="certificate-save"]').trigger('click');
    await flushPromises();
    expect(sent).toHaveLength(1);
    expect(api).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-part="certificate-unsaved"]').exists()).toBe(false);
  });

  it('starts over with another product', async () => {
    products.value.push({ ...HELP, id: 'p2', name: 'Otro' });
    memberships.push({ productId: 'p2', role: 'PRODUCT_ADMIN' });
    const wrapper = await open();
    await wrapper.get('input[name="certificate-header"][value="name"]').setValue(true);
    productId.value = 'p2';
    await flushPromises();
    expect(wrapper.find('[data-part="certificate-unsaved"]').exists()).toBe(false);
    expect(wrapper.get<HTMLInputElement>('input[name="certificate-frame"][value="plain"]').element.checked).toBe(true);
  });

  it('asks before leaving with changes not saved, and not without them', async () => {
    const wrapper = await open();
    expect(leaving?.({ path: '/dojo/settings' })).toBe(true);
    await wrapper.get('input[name="certificate-frame"][value="none"]').setValue(true);
    const answer = leaving?.({ path: '/dojo/settings' }) as Promise<boolean>;
    await flushPromises();
    expect(wrapper.get('[data-part="unsaved-changes"]').text()).toBe(es.config.unsavedChanges.text);
    await wrapper.get('[data-part="keep-editing"]').trigger('click');
    expect(await answer).toBe(false);
  });
});
