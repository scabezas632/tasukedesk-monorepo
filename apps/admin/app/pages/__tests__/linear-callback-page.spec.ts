// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toasts } from '../../utils/toasts';
import LinearCallbackPage from '../integrations/linear/callback.vue';

/** Where Linear sends the browser back after the consent (ADR-0124 §1, `/integrations/linear/callback`): the code goes to the API once and leaves the address bar at once. */
let api: ReturnType<typeof vi.fn>;
let route: { path: string; query: Record<string, unknown> };
let navigated: string[];
let refusal: string | undefined;

beforeEach(() => {
  route = { path: '/integrations/linear/callback', query: { state: 'st', code: 'co' } };
  navigated = [];
  refusal = undefined;
  toasts.value = [];
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/integrations/linear/callback?state=st&code=co');
  api = vi.fn(() => (refusal === undefined ? Promise.resolve({}) : Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: refusal } } }))));
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useRoute: () => route,
    navigateTo: (to: string) => {
      navigated.push(to);
      return Promise.resolve();
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = () => mount(LinearCallbackPage, { attachTo: document.body });

describe('the Linear callback page', () => {
  it('posts the state and the code once through the BFF, cleans the address, and goes back to the page that started it', async () => {
    window.sessionStorage.setItem('tasuke.linear-connect.return', '/platform/linear');
    const wrapper = mountPage();
    await flushPromises();

    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith('/api/integrations/linear/connection', { method: 'POST', body: { state: 'st', code: 'co' } });
    expect(window.location.search).toBe('');
    expect(navigated).toEqual(['/platform/linear']);
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['success']);
    wrapper.unmount();
  });

  // Review R3: the cleanup drops the query only; the panel may be served under a base path, which must stay in the address bar.
  it('keeps the whole pathname, an app base path included, when it cleans the query from the address', async () => {
    window.history.replaceState(null, '', '/desk/integrations/linear/callback?state=st&code=co');
    const wrapper = mountPage();
    await flushPromises();

    expect(window.location.pathname).toBe('/desk/integrations/linear/callback');
    expect(window.location.search).toBe('');
    wrapper.unmount();
  });

  it('says the workspace is already connected to another organization, with the way back', async () => {
    refusal = 'LINEAR_WORKSPACE_TAKEN';
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('[data-part="linear-callback"]').text()).toContain('ya está conectado a otra organización');
    expect(window.location.search).toBe('');
    expect(navigated).toEqual([]);
    await wrapper.get('[data-part="back"]').trigger('click');
    expect(navigated).toEqual(['/platform/linear']);
    wrapper.unmount();
  });

  // Review t9c: a browser that blocks storage throws on reading `window.sessionStorage` itself; the page must still clean the address and go on.
  it('connects, cleans the address and goes back to the organization page when the browser blocks storage', async () => {
    const storage = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    try {
      const wrapper = mountPage();
      await flushPromises();

      expect(window.location.search).toBe('');
      expect(api).toHaveBeenCalledTimes(1);
      expect(navigated).toEqual(['/platform/linear']);
      wrapper.unmount();
    } finally {
      if (storage === undefined) Reflect.deleteProperty(window, 'sessionStorage');
      else Object.defineProperty(window, 'sessionStorage', storage);
    }
  });

  it('asks nothing of the API when the administrator refused the consent at Linear', async () => {
    route = { path: '/integrations/linear/callback', query: { error: 'access_denied', state: 'st' } };
    const wrapper = mountPage();
    await flushPromises();

    expect(api).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="linear-callback"]').text()).toContain('No se dio el acceso');
    wrapper.unmount();
  });
});
