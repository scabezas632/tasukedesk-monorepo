// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref, Suspense } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import SetupPage from '../setup.vue';

// «Configurar Tasuke» (ADR-0052 §4) outside Nuxt: the answer of `GET /api/setup` is stubbed, and the page is mounted in a Suspense because it awaits it.

let api: ReturnType<typeof vi.fn>;
let refresh: ReturnType<typeof vi.fn<() => Promise<void>>>;
let fetched: { data: Ref<unknown>; status: Ref<string> };

function answer(status: 'success' | 'error', data: unknown): void {
  fetched = { data: ref(data), status: ref(status) };
  refresh = vi.fn<() => Promise<void>>(() => Promise.resolve());
  Object.assign(globalThis, { useFetch: () => Promise.resolve({ ...fetched, refresh }) });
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

});

// Proposal 8: the three states the API's answer decides, each in the box (or the line) its meaning asks for.
describe('the setup page when the panel cannot read the installation', () => {
  it('says so in a titled error notice, with Tasu fixing and no form', async () => {
    answer('error', null);
    const wrapper = await open();
    const notice = wrapper.get('[data-part="setup-unreachable"]');
    expect(notice.classes()).toContain('notice--error');
    expect(notice.attributes('role')).toBe('alert');
    expect(notice.get('.notice__title').text()).toBe(es.auth.setup.unreachableTitle);
    expect(notice.get('.notice__body').text()).toContain(es.errors.API_UNREACHABLE);
    expect(wrapper.find('form').exists()).toBe(false);
    expect(tasu(wrapper)).toBe('/brand/tasu-fixing.webp');
    wrapper.unmount();
  });

  it('asks again with «Reintentar», the action, without reloading the page, and keeps the notice while the answer is pending', async () => {
    answer('error', null);
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    const wrapper = await open();
    const retry = wrapper.get('[data-part="setup-retry"]');
    expect(retry.text()).toBe(es.common.retry);
    expect(retry.classes()).toContain('btn--action');
    await retry.trigger('click');
    expect(refresh).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    fetched.status.value = 'pending';
    await nextTick();
    expect(wrapper.find('[data-part="setup-unreachable"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="setup-retry"]').attributes('aria-busy')).toBe('true');
    fetched.data.value = UNCLAIMED;
    fetched.status.value = 'success';
    await nextTick();
    expect(wrapper.find('[data-part="setup-unreachable"]').exists()).toBe(false);
    expect(wrapper.find('form').exists()).toBe(true);
    expect(tasu(wrapper)).toBe('/brand/tasu-at-work.webp');
    wrapper.unmount();
  });
});

describe('the setup page without a provider of the code flow', () => {
  const NONE = { status: 'UNCLAIMED', providers: [] };

  it('says what is missing in a titled warning, naming the settings to change, with Tasu at work', async () => {
    answer('success', NONE);
    const wrapper = await open();
    const notice = wrapper.get('[data-part="setup-no-providers"]');
    expect(notice.classes()).toContain('notice--warning');
    expect(notice.get('.notice__title').text()).toBe(es.auth.setup.noProvidersTitle);
    expect(notice.get('.notice__body').text()).toContain(es.auth.setup.noProviders);
    expect(es.auth.setup.noProviders).toContain('AGENT_IDENTITY_PROVIDERS');
    expect(es.auth.setup.noProviders).toContain('BOOTSTRAP_ADMIN_*');
    expect(tasu(wrapper)).toBe('/brand/tasu-at-work.webp');
    wrapper.unmount();
  });

  it('offers no way to finish: no provider button, and submitting the code sends nothing', async () => {
    answer('success', NONE);
    const wrapper = await open();
    expect(wrapper.findAll('form .btn')).toHaveLength(0);
    await wrapper.get('input').setValue('ABCDE-FGHIJ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="setup-no-providers"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

describe('the setup page of an installation that already has an administrator', () => {
  it('states it in a grey fact line, makes «Ir a iniciar sesión» the main action, and Tasu rests', async () => {
    answer('success', { status: 'CLAIMED', providers: [] });
    const wrapper = await open();
    const fact = wrapper.get('[data-part="setup-claimed"]');
    expect(fact.classes()).toContain('notice--fact');
    expect(wrapper.get('[data-testid="setup-claimed"]').text()).toBe(es.auth.setup.claimed);
    const toLogin = wrapper.get('[data-part="to-login"]');
    expect(toLogin.element.tagName).toBe('A');
    expect(toLogin.attributes('href')).toBe('/login');
    expect(toLogin.classes()).toContain('btn--action');
    expect(toLogin.text()).toBe(es.auth.setup.toLogin);
    expect(wrapper.find('form').exists()).toBe(false);
    expect(tasu(wrapper)).toBe('/brand/tasu-resting.webp');
    wrapper.unmount();
  });
});

describe('the setup code field', () => {
  it('keeps its label, its hint and the one-time nature of the code, and never shows a code', async () => {
    answer('success', UNCLAIMED);
    const wrapper = await open();
    const input = wrapper.get('input');
    expect(input.attributes('autocomplete')).toBe('one-time-code');
    expect(input.attributes('maxlength')).toBe('128');
    expect(wrapper.text()).toContain(es.auth.setup.code);
    expect(wrapper.text()).toContain(es.auth.setup.codeHint);
    expect(input.element.value).toBe('');
    wrapper.unmount();
  });
});
