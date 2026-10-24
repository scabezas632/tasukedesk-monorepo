// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import { toasts } from '../../utils/toasts';
import SearchPage from '../platform/search.vue';

/** The «Búsqueda de tickets» page outside Nuxt (ADR-0082 §2): who sees it, what it asks of the BFF and what it says about the engine and Atlas Search. */
type Status = 'missing' | 'building' | 'outdated' | 'ready' | 'failed' | 'unknown';
interface View {
  engine: 'text' | 'atlas';
  atlas: { available: boolean | null; status: Status };
}
const viewOf = (engine: View['engine'], available: boolean | null, status: Status): View => ({ engine, atlas: { available, status } });

let api: ReturnType<typeof vi.fn>;
let view: View;
let afterChoice: View;
let chooseFails: string | undefined;
let agent: { platformAdmin: boolean; memberships: { productId: string; role: string }[] };
let selfHosted: boolean;

beforeEach(() => {
  view = viewOf('text', true, 'missing');
  afterChoice = viewOf('atlas', true, 'building');
  chooseFails = undefined;
  agent = { platformAdmin: true, memberships: [] };
  selfHosted = true;
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    if (url === '/api/ticket-search/engine' && options?.method === 'PUT') {
      if (chooseFails !== undefined) return Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: chooseFails } } }));
      view = afterChoice;
      return Promise.resolve(afterChoice);
    }
    if (url === '/api/ticket-search/engine') return Promise.resolve(view);
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({
      me: { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) },
      agent: ref(agent),
      selfHosted: ref(selfHosted),
      organizationPending: ref(false),
    }),
    useAsyncData: (_key: string, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>(null);
      const error = ref<unknown>();
      const status = ref('pending');
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
          data.value = null;
        }
        status.value = 'success';
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, status, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = () => mount(SearchPage, { attachTo: document.body, global: { stubs: { NuxtLink: { template: '<a><slot /></a>' } } } });
const puts = () => api.mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'PUT');
const radio = (wrapper: ReturnType<typeof mountPage>, engine: string) => wrapper.get<HTMLInputElement>(`[data-part="search-engine-${engine}"] input[type="radio"]`);

describe('the «Búsqueda de tickets» page', () => {
  it('shows the organization administrator the two engines, with the chosen one checked', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/ticket-search/engine');
    expect(wrapper.get('h1').text()).toBe('Búsqueda de tickets');
    expect(wrapper.get('[data-part="search-engine-text"]').text()).toContain('Índices de texto de MongoDB');
    expect(wrapper.get('[data-part="search-engine-atlas"]').text()).toContain('Atlas Search');
    expect(radio(wrapper, 'text').element.checked).toBe(true);
    expect(radio(wrapper, 'atlas').element.checked).toBe(false);
    expect(radio(wrapper, 'atlas').element.disabled).toBe(false);
    wrapper.unmount();
  });

  it('offers Atlas Search disabled, with the reason, where MongoDB does not have it', async () => {
    view = viewOf('text', false, 'missing');
    const wrapper = mountPage();
    await flushPromises();

    expect(radio(wrapper, 'atlas').element.disabled).toBe(true);
    expect(wrapper.get('[data-part="search-engine-atlas-unavailable"]').text()).toBe('Este servidor de MongoDB no tiene Atlas Search.');
    wrapper.unmount();
  });

  it('says the index is being prepared while Atlas builds it', async () => {
    view = viewOf('atlas', true, 'building');
    const wrapper = mountPage();
    await flushPromises();

    expect(radio(wrapper, 'atlas').element.checked).toBe(true);
    expect(wrapper.get('[data-part="search-engine-building"]').text()).toContain('Preparando el índice');
    expect(wrapper.find('[data-part="search-engine-failed"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says the index failed and retries choosing Atlas Search', async () => {
    view = viewOf('atlas', true, 'failed');
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('[data-part="search-engine-failed"]').attributes('role')).toBe('alert');
    await wrapper.get('[data-part="search-engine-retry"]').trigger('click');
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/ticket-search/engine', { method: 'PUT', body: { engine: 'atlas' } });
    expect(puts()).toHaveLength(1);
    expect(wrapper.find('[data-part="search-engine-building"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says part of the index is missing and retries choosing Atlas Search once', async () => {
    view = viewOf('atlas', true, 'missing');
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('[data-part="search-engine-missing"]').text()).toContain('Falta crear parte del índice');
    await wrapper.get('[data-part="search-engine-retry"]').trigger('click');
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/ticket-search/engine', { method: 'PUT', body: { engine: 'atlas' } });
    expect(puts()).toHaveLength(1);
    expect(wrapper.find('[data-part="search-engine-missing"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="search-engine-building"]').exists()).toBe(true);
    wrapper.unmount();
  });

  // ADR-0082 phase C: searches use the text indexes until the index is updated (C3 review); choosing Atlas again updates it.
  it('says a new version of the index exists, that the text indexes answer meanwhile, and retries choosing Atlas Search once', async () => {
    view = viewOf('atlas', true, 'outdated');
    const wrapper = mountPage();
    await flushPromises();

    const notice = wrapper.get('[data-part="search-engine-outdated"]');
    expect(notice.text()).toContain('Hay una versión nueva del índice de búsqueda');
    expect(notice.text()).toContain('Mientras tanto se busca con los índices de texto');
    expect(notice.attributes('role')).toBe('status');
    expect(wrapper.find('[data-part="search-engine-failed"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="search-engine-ready"]').exists()).toBe(false);
    await wrapper.get('[data-part="search-engine-retry"]').trigger('click');
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/ticket-search/engine', { method: 'PUT', body: { engine: 'atlas' } });
    expect(puts()).toHaveLength(1);
    expect(wrapper.find('[data-part="search-engine-outdated"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="search-engine-building"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('shows a neutral notice when the state of the index is unknown', async () => {
    view = viewOf('atlas', true, 'unknown');
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('[data-part="search-engine-unknown"]').attributes('role')).toBe('status');
    expect(wrapper.find('[data-part="search-engine-failed"]').exists()).toBe(false);
    wrapper.unmount();
  });

  // T6/T7 review (R3-viewafter-silent-catch): an availability the API could not read is not «this store has no Atlas Search».
  it('keeps Atlas Search on offer, with a neutral notice, when whether the store has it is unknown', async () => {
    view = viewOf('text', null, 'unknown');
    const wrapper = mountPage();
    await flushPromises();

    expect(radio(wrapper, 'atlas').element.disabled).toBe(false);
    expect(wrapper.find('[data-part="search-engine-atlas-unavailable"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="search-engine-unknown"]').attributes('role')).toBe('status');
    expect(wrapper.get('[data-part="search-engine-unknown"]').text()).toBe('No pudimos saber si este servidor de MongoDB tiene Atlas Search. Vuelve a abrir esta página en unos minutos.');
    wrapper.unmount();
  });

  it('says nothing of the Atlas index while the text indexes are chosen', async () => {
    view = viewOf('text', true, 'failed');
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.find('[data-part="search-engine-failed"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('saves the chosen engine through the BFF, says so and shows the answer', async () => {
    const wrapper = mountPage();
    await flushPromises();

    await radio(wrapper, 'atlas').setValue(true);
    await wrapper.get('[data-part="search-engine-form"]').trigger('submit');
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/ticket-search/engine', { method: 'PUT', body: { engine: 'atlas' } });
    expect(puts()).toHaveLength(1);
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: 'Motor de búsqueda guardado.' });
    expect(wrapper.get('[data-part="search-engine-building"]').text()).toContain('Preparando el índice');
    wrapper.unmount();
  });

  it('says Atlas Search is not available when the API refuses the choice with a 409', async () => {
    chooseFails = 'SEARCH_ENGINE_UNAVAILABLE';
    const wrapper = mountPage();
    await flushPromises();

    await radio(wrapper, 'atlas').setValue(true);
    await wrapper.get('[data-part="search-engine-form"]').trigger('submit');
    await flushPromises();

    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error', message: 'Este servidor de MongoDB no tiene Atlas Search.' });
    expect(puts()).toHaveLength(1);
    // T8/T9 review: the refused choice is not left checked; the radio shows the engine in force again.
    expect(radio(wrapper, 'text').element.checked).toBe(true);
    expect(radio(wrapper, 'atlas').element.checked).toBe(false);
    wrapper.unmount();
  });

  it('is there on a hosted panel too, and asks nothing of the API for an agent who is not the organization administrator', async () => {
    selfHosted = false;
    const hosted = mountPage();
    await flushPromises();
    expect(hosted.find('[data-part="search-engine"]').exists()).toBe(true);
    hosted.unmount();
    api.mockClear();

    agent = { platformAdmin: false, memberships: [{ productId: 'p1', role: 'PRODUCT_ADMIN' }] };
    const productAdmin = mountPage();
    await flushPromises();
    expect(productAdmin.find('[data-part="search-engine"]').exists()).toBe(false);
    productAdmin.unmount();
    expect(api).not.toHaveBeenCalled();
  });
});
