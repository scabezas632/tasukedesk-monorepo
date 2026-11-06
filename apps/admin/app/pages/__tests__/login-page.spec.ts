// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, Suspense } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import LoginPage from '../login.vue';
import { SIGNED_OUT_STATE } from '../../utils/logout';

// The sign-in page outside Nuxt: the providers are stubbed, `useState` is a plain map (the in-memory state of the SPA) and the query is the route's.

let state: Map<string, Ref<unknown>>;
let query: Record<string, string>;

function fetched(data: unknown) {
  const result = { data: ref(data), status: ref('success') };
  return Object.assign(Promise.resolve(result), result); // awaited for the providers, read at once for the lazy setup offer
}

beforeEach(() => {
  state = new Map();
  query = {};
  Object.assign(globalThis, {
    useApi: () => vi.fn(),
    definePageMeta: () => undefined,
    forgetAgentData: () => undefined,
    useRoute: () => ({ query, hash: '' }),
    useState: <T>(key: string, init: () => T): Ref<T> => {
      if (!state.has(key)) state.set(key, ref(init()));
      return state.get(key) as Ref<T>;
    },
    useFetch: (url: string) => fetched(url === '/api/auth/providers' ? [{ name: 'dev', label: 'Development' }] : { status: 'CLAIMED' }),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

async function open(flags: { signedOut?: boolean; ended?: boolean } = {}) {
  if (flags.signedOut) state.set(SIGNED_OUT_STATE, ref(true));
  if (flags.ended) state.set('session-ended', ref(true));
  const host = defineComponent({ render: () => h(Suspense, null, { default: () => h(LoginPage) }) });
  const wrapper = mount(host, { attachTo: document.body, global: { stubs: { NuxtLink: { template: '<a><slot /></a>' } } } });
  await flushPromises();
  return wrapper;
}

const tasu = (wrapper: Awaited<ReturnType<typeof open>>): string | undefined => wrapper.get('[data-part="tasu"]').attributes('src');

describe('the sign-in page after the agent signed out (proposal 6)', () => {
  it('says the agent signed out, with the line about the provider on a shared computer, and Tasu rests', async () => {
    const wrapper = await open({ signedOut: true });
    const notice = wrapper.get('[data-part="signed-out"]');
    expect(notice.classes()).toContain('notice--success');
    expect(notice.text()).toContain(es.auth.logout.doneTitle);
    expect(notice.text()).toContain(es.auth.logout.doneText);
    expect(notice.attributes('role'), 'there from the page load: no announcement').toBeUndefined();
    expect(tasu(wrapper)).toBe('/brand/tasu-resting.webp');
    wrapper.unmount();
  });

  it('greets nobody while it says so', async () => {
    const wrapper = await open({ signedOut: true });
    expect(wrapper.find('[data-part="greeting"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says it once: the flag is spent when the page opens, so the next visit greets again', async () => {
    const wrapper = await open({ signedOut: true });
    expect(state.get(SIGNED_OUT_STATE)?.value).toBe(false);
    wrapper.unmount();
    const again = await open();
    expect(again.find('[data-part="signed-out"]').exists()).toBe(false);
    expect(again.find('[data-part="greeting"]').exists()).toBe(true);
    expect(tasu(again)).toBe('/brand/tasu-hello.webp');
    again.unmount();
  });

  it('is not said on a plain visit', async () => {
    const wrapper = await open();
    expect(wrapper.find('[data-part="signed-out"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('gives way to the reason of a failed sign-in in the query', async () => {
    query = { error: 'AUTHENTICATION_FAILED' };
    const wrapper = await open({ signedOut: true });
    expect(wrapper.find('[data-part="signed-out"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="login-error"]').text()).toBe(es.errors.AUTHENTICATION_FAILED);
    expect(tasu(wrapper)).toBe('/brand/tasu-fixing.webp');
    wrapper.unmount();
  });

  it('gives way to a session the API ended', async () => {
    const wrapper = await open({ signedOut: true, ended: true });
    expect(wrapper.find('[data-part="signed-out"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="ended"]').text()).toContain(es.auth.login.endedTitle);
    wrapper.unmount();
  });
});
