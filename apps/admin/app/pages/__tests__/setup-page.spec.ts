// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, Suspense } from 'vue';
import es from '../../../i18n/locales/es.json';
import SetupPage from '../setup.vue';

// «Configurar Tasuke» (ADR-0052 §4) outside Nuxt: the answer of `GET /api/setup` is stubbed, and the page is mounted in a Suspense because it awaits it.

let api: ReturnType<typeof vi.fn>;

function answer(status: 'success' | 'error', data: unknown): void {
  Object.assign(globalThis, { useFetch: () => Promise.resolve({ data: ref(data), status: ref(status) }) });
}

async function open() {
  const host = defineComponent({ render: () => h(Suspense, null, { default: () => h(SetupPage) }) });
  const wrapper = mount(host, { attachTo: document.body, global: { stubs: { NuxtLink: { template: '<a><slot /></a>' } } } });
  await flushPromises();
  return wrapper;
}

const tasu = (wrapper: Awaited<ReturnType<typeof open>>): string | undefined => wrapper.get('[data-part="tasu"]').attributes('src');
const UNCLAIMED = { status: 'UNCLAIMED', providers: [{ name: 'google', label: 'Google Workspace' }] };

beforeEach(() => {
  api = vi.fn(() => Promise.reject(Object.assign(new Error('refused'), { response: { headers: new Headers(), _data: { data: { code: 'SETUP_CODE_INVALID' } } } })));
  Object.assign(globalThis, { useApi: () => api, definePageMeta: () => undefined });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('the setup page on the sign-in frame', () => {
  it('shows Tasu at work on the installation that still lacks an administrator', async () => {
    answer('success', UNCLAIMED);
    const wrapper = await open();
    expect(wrapper.get('h1').text()).toBe(es.auth.setup.title);
    expect(tasu(wrapper)).toBe('/brand/tasu-at-work.webp');
    wrapper.unmount();
  });

  it('shows Tasu at work when the installation already has one', async () => {
    answer('success', { status: 'CLAIMED', providers: [] });
    const wrapper = await open();
    expect(wrapper.get('[data-testid="setup-claimed"]').text()).toBe(es.auth.setup.claimed);
    expect(tasu(wrapper)).toBe('/brand/tasu-at-work.webp');
    wrapper.unmount();
  });

  it('shows Tasu fixing when the code is missing', async () => {
    answer('success', UNCLAIMED);
    const wrapper = await open();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-testid="setup-error"]').text()).toBe(es.auth.setup.codeRequired);
    expect(tasu(wrapper)).toBe('/brand/tasu-fixing.webp');
    wrapper.unmount();
  });

  it('shows Tasu fixing when the BFF refuses the code, from a page that was at work', async () => {
    answer('success', UNCLAIMED);
    const wrapper = await open();
    expect(tasu(wrapper)).toBe('/brand/tasu-at-work.webp');
    await wrapper.get('input').setValue('ABCDE-FGHIJ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api).toHaveBeenCalledOnce();
    expect(wrapper.get('[data-testid="setup-error"]').text()).toBe(es.errors.SETUP_CODE_INVALID);
    expect(tasu(wrapper)).toBe('/brand/tasu-fixing.webp');
    wrapper.unmount();
  });

  it('titles the refusal, like every error notice before sign-in', async () => {
    answer('success', UNCLAIMED);
    const wrapper = await open();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-part="setup-failed"]').get('.notice__title').text()).toBe(es.auth.setup.failedTitle);
    wrapper.unmount();
  });

  it('makes one provider the action fill and gives two or more the same secondary weight', async () => {
    answer('success', UNCLAIMED);
    const one = await open();
    expect(one.get('form .btn').classes()).toContain('btn--action');
    one.unmount();
    answer('success', { status: 'UNCLAIMED', providers: [...UNCLAIMED.providers, { name: 'oidc', label: 'Okta' }] });
    const two = await open();
    const buttons = two.findAll('form .btn');
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button.classes()).toContain('btn--secondary');
    two.unmount();
  });

  it('shows Tasu fixing when the panel cannot reach the API', async () => {
    answer('error', null);
    const wrapper = await open();
    expect(wrapper.get('[role="alert"]').text()).toBe(es.errors.API_UNREACHABLE);
    expect(tasu(wrapper)).toBe('/brand/tasu-fixing.webp');
    wrapper.unmount();
  });
});
