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

  it('asks nothing of the API when the administrator refused the consent at Linear', async () => {
    route = { path: '/integrations/linear/callback', query: { error: 'access_denied', state: 'st' } };
    const wrapper = mountPage();
    await flushPromises();

    expect(api).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="linear-callback"]').text()).toContain('No se dio el acceso');
    wrapper.unmount();
  });
});
