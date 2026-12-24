// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import DojoPage from '../dojo/index.vue';

/** Where Dojo starts (ADR-0170 §8), outside Nuxt. */
let catalog: { data: Ref<unknown>; error: Ref<unknown>; refresh: ReturnType<typeof vi.fn> };
let product: Ref<unknown>;
const me = { error: ref<unknown>(), refresh: vi.fn(() => Promise.resolve()) };

beforeEach(() => {
  catalog = { data: ref({ items: [] }), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) };
  product = ref({ id: 'p1', name: 'Mesa de ayuda', active: true, access: 'EDITOR' });
  vi.stubGlobal('useHead', () => undefined);
  vi.stubGlobal('useWorkspace', () => ({ me }));
  vi.stubGlobal('useDojo', () => ({ catalog, product }));
});
afterEach(() => vi.unstubAllGlobals());

describe('the articles of Dojo', () => {
  it('names the product and says there are none yet', () => {
    const wrapper = mount(DojoPage);
    expect(wrapper.get('h1').text()).toBe('Artículos');
    expect(wrapper.get('[data-part="context"]').text()).toBe('Mesa de ayuda');
    expect(wrapper.text()).toContain(es.dojo.articles.empty.title);
    expect(wrapper.text()).toContain('Aquí estarán los artículos de Mesa de ayuda.');
  });

  it('waits for the products, and says so when there is none', () => {
    catalog.data.value = undefined;
    expect(mount(DojoPage).find('[role="status"]').exists()).toBe(true);
    catalog.data.value = { items: [] };
    product.value = undefined;
    expect(mount(DojoPage).text()).toContain(es.config.noProduct.title);
  });

  it('says why they could not be read and reads them again', async () => {
    catalog.error.value = Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } });
    const wrapper = mount(DojoPage);
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.API_UNREACHABLE);
    await wrapper.get('[role="alert"] button').trigger('click');
    expect(catalog.refresh).toHaveBeenCalledOnce();
  });
});
