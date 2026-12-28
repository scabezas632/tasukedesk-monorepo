// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { pages } from '../../../components/shirase/__tests__/status-page-fixtures';
import { browserTimeZone } from '../../../utils/products';
import StatusPage from '../status-page.vue';

/** The page outside Nuxt: what it asks of the BFF, and what it shows to whom. */
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
let api: ReturnType<typeof vi.fn<(url: string, options?: { method: string; body?: unknown }) => Promise<unknown>>>;
let platformAdmin: boolean;

beforeEach(() => {
  platformAdmin = true;
  api = vi.fn(() => Promise.resolve(pages()));
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({ me: { error: ref(), refresh: vi.fn() }, agent: ref({ platformAdmin }) }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const show = async () => {
  const wrapper = mount(StatusPage, { attachTo: document.body, global: { stubs: { NuxtLink } } });
  await flushPromises();
  return wrapper;
};
type W = Awaited<ReturnType<typeof show>>;
const press = async (wrapper: W, name: string) => {
  await wrapper.get(`[role="switch"][aria-label="${name}"]`).trigger('click');
  await flushPromises();
};
const send = async (wrapper: W) => {
  await wrapper.get('dialog[open] form').trigger('submit');
  await flushPromises();
};

describe('the page of the public status pages', () => {
  it('reads them under its title, with the way to the brand they take', async () => {
    const wrapper = await show();
    expect(wrapper.get('h1').text()).toBe('Página de estado');
    expect(wrapper.text()).toContain('Lo que cualquiera con el enlace ve de tus sistemas, sin iniciar sesión.');
    expect(api.mock.calls).toEqual([['/api/status-pages']]);
    expect([wrapper.get('[data-part="brand"]').text(), wrapper.get('[data-part="brand"]').attributes('href')]).toEqual(['Cambiar la marca', '/platform/brand']);
  });

  it('offers changes to the administrator of the organization only', async () => {
    platformAdmin = false;
    const wrapper = await show();
    expect([wrapper.find('[data-part="read-only"]').exists(), wrapper.find('[data-part="brand"]').exists(), wrapper.find('[role="switch"]').exists()]).toEqual([true, false, false]);
  });

  it('turns a page on with the zone of the browser, and off without it, and reads them again after each', async () => {
    const wrapper = await show();
    await press(wrapper, 'Página de IConstruye');
    await send(wrapper);
    await press(wrapper, 'Página de iBuilder');
    expect(api.mock.calls.slice(1)).toEqual([
      ['/api/status-pages/g2/switch', { method: 'PUT', body: { on: true, timeZone: browserTimeZone() } }],
      ['/api/status-pages'],
      ['/api/status-pages/g1/switch', { method: 'PUT', body: { on: false } }],
      ['/api/status-pages'],
    ]);
  });

  it('changes an address and the settings, and reads them again', async () => {
    const wrapper = await show();
    await wrapper.get('[data-part="change"]').trigger('click');
    await wrapper.get('dialog[open] input').setValue('obras');
    await send(wrapper);
    await press(wrapper, 'Componentes sin grupo en la página general');
    expect(api.mock.calls.slice(1)).toEqual([
      ['/api/status-pages/g1/address', { method: 'PUT', body: { domain: null, slug: 'obras' } }],
      ['/api/status-pages'],
      ['/api/status-pages/settings', { method: 'PATCH', body: { showsUngrouped: true } }],
      ['/api/status-pages'],
    ]);
  });

  it('reads them again after a refusal too: what is on screen may be old', async () => {
    const wrapper = await show();
    api.mockRejectedValueOnce({ data: { data: { code: 'CONCURRENT_MODIFICATION' } } });
    api.mockResolvedValueOnce(pages({ groups: [] }));
    await press(wrapper, 'Página de iBuilder');
    expect(wrapper.findAll('[data-part="page-name"]').map((name) => name.text())).toEqual(['General', 'Componentes sin grupo']);
    expect(wrapper.get('[data-part="notice"]').text()).toBe(es.errors.CONCURRENT_MODIFICATION);
  });

  it('says why it could not be read, and that what is on screen is old when a later reading fails', async () => {
    const working = api.getMockImplementation()!;
    api.mockRejectedValue({ data: { data: { code: 'SERVICE_CATALOG_NOT_ALLOWED' } } });
    const wrapper = await show();
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.SERVICE_CATALOG_NOT_ALLOWED);
    api.mockImplementation(working);
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect([wrapper.findAll('[data-part="page"]').length, wrapper.find('[data-part="stale"]').exists()]).toEqual([5, false]);

    api.mockResolvedValueOnce(undefined);
    api.mockRejectedValueOnce(new Error('offline'));
    await press(wrapper, 'Página de iBuilder');
    expect([wrapper.findAll('[data-part="page"]').length, wrapper.get('[data-part="stale"]').text()]).toEqual([5, es.inbox.stale]);
  });
});
