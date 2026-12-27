// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { Ref } from 'vue';
import es from '../../../../i18n/locales/es.json';
import ComponentsPage from '../components.vue';

/** The page outside Nuxt: what it asks of the BFF and what it shows in each state. It reads no product: a Publicador has none. */
let api: ReturnType<typeof vi.fn>;
let platformAdmin: boolean;
/** Who is asking could not be read. */
let nobody: boolean;
const askWho = vi.fn();

beforeEach(() => {
  platformAdmin = true;
  nobody = false;
  askWho.mockReset();
  api = vi.fn(() => Promise.resolve({ groups: [], components: [], widgets: [] }));
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({ me: { error: ref(nobody ? new Error('offline') : undefined), refresh: askWho }, agent: ref(nobody ? undefined : { platformAdmin }) }),
    useAsyncData: (_key: string, handler: () => Promise<unknown>) => {
      const data: Ref<unknown> = ref();
      const error = ref<unknown>();
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
        }
      };
      void refresh();
      return { data, error, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = () => mount(ComponentsPage, { attachTo: document.body });

describe('the page of components', () => {
  it('says it is loading, then shows the catalog of the organization under its title', async () => {
    const wrapper = mountPage();
    expect(wrapper.text()).toContain(es.config.loading);
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Componentes');
    expect(api).toHaveBeenCalledWith('/api/service-components');
    expect(wrapper.find('[data-part="first-use"]').exists()).toBe(true);
  });

  it('offers changes to the administrator of the organization only', async () => {
    platformAdmin = false;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="read-only"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="new-group"]').exists()).toBe(false);
  });

  it('says that who is asking could not be read, instead of loading for ever, and asks it again', async () => {
    nobody = true;
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[role="alert"] button').trigger('click');
    expect(askWho).toHaveBeenCalledOnce();
  });

  it('says why it could not be read and reads again', async () => {
    api.mockRejectedValueOnce({ data: { data: { code: 'SERVICE_CATALOG_NOT_ALLOWED' } } });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.errors.SERVICE_CATALOG_NOT_ALLOWED);
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="first-use"]').exists()).toBe(true);
  });
});
