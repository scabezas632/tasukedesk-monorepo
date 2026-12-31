// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, Suspense } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import LoginPage from '../login.vue';
import { usePanelTasu } from '../../composables/usePanelTasu';
import { SIGNED_OUT_STATE } from '../../utils/logout';

// The sign-in page outside Nuxt: the providers are stubbed, `useState` is a plain map (the in-memory state of the SPA) and the query is the route's.

let state: Map<string, Ref<unknown>>;
let query: Record<string, string>;
let hash: string;
let providers: { data: Ref<unknown>; status: Ref<string>; refresh: ReturnType<typeof vi.fn<() => Promise<void>>> };
let setupStatus: string;

function fetched(data: unknown) {
  const result = { data: ref(data), status: ref('success') };
  return Object.assign(Promise.resolve(result), result);
}

/** The providers' answer as the page reads it, not awaited: `status` moves from pending to success or error, and `refresh` asks again. */
function answerProviders(status: 'pending' | 'success' | 'error', data: unknown = null): void {
  providers = { data: ref(data), status: ref(status), refresh: vi.fn<() => Promise<void>>(() => Promise.resolve()) };
}

beforeEach(() => {
  state = new Map();
  query = {};
  hash = '';
  setupStatus = 'CLAIMED';
  answerProviders('success', [{ name: 'dev', label: 'Development' }]);
  Object.assign(globalThis, {
    useApi: () => vi.fn(),
    definePageMeta: () => undefined,
    forgetAgentData: () => undefined,
    useRoute: () => ({ query, hash }),
    useState: <T>(key: string, init: () => T): Ref<T> => {
      if (!state.has(key)) state.set(key, ref(init()));
      return state.get(key) as Ref<T>;
    },
    useFetch: (url: string) => (url === '/api/auth/providers' ? Object.assign(Promise.resolve(providers), providers) : fetched({ status: setupStatus })),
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
    expect(wrapper.find('[data-part="speech"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says it once: the flag is spent when the page opens, so the next visit greets again', async () => {
    const wrapper = await open({ signedOut: true });
    expect(state.get(SIGNED_OUT_STATE)?.value).toBe(false);
    wrapper.unmount();
    const again = await open();
    expect(again.find('[data-part="signed-out"]').exists()).toBe(false);
    expect(again.find('[data-part="speech"]').exists()).toBe(true);
    expect(tasu(again)).toBe('/brand/tasu-hello.webp');
    again.unmount();
  });

  it('greets on the plain sign-in from a speech bubble beside Tasu on the cover, read once, and no longer above the title', async () => {
    const greetings = Object.values(es.auth.greeting).flatMap((slot) => Object.values(slot));
    const wrapper = await open();
    const speech = wrapper.get('[data-part="cover"]').get('[data-part="speech"]');
    expect(greetings).toContain(speech.text());
    expect(wrapper.get('[data-part="tasu"]').attributes('alt'), 'the bubble says it: Tasu does not say it twice').toBe('');
    expect(wrapper.find('[data-part="kicker"]').exists(), 'no eyebrow on the page').toBe(false);
    wrapper.unmount();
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
    expect(wrapper.get('[data-part="login-failed"]').get('.notice__title').text(), 'every error notice has a title').toBe(es.auth.login.failedTitle);
    expect(tasu(wrapper)).toBe('/brand/tasu-fixing.webp');
    wrapper.unmount();
  });

  it('gives way to a session the API ended', async () => {
    const wrapper = await open({ signedOut: true, ended: true });
    expect(wrapper.find('[data-part="signed-out"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="ended"]').text()).toContain(es.auth.login.endedTitle);
    wrapper.unmount();
  });

  it('says the session ended when a redirect of the BFF names it (the end of a link), not as a failed sign-in', async () => {
    query = { error: 'SESSION_ENDED' };
    const wrapper = await open();
    expect(wrapper.get('[data-part="ended"]').text()).toContain(es.auth.login.endedTitle);
    expect(wrapper.find('[data-part="login-failed"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the reason of a failed sign-in', () => {
  it('says how long to wait after the reason, as one sentence after another', async () => {
    query = { error: 'RATE_LIMITED', retry: '7' };
    const wrapper = await open();
    expect(wrapper.get('[data-testid="login-error"]').text()).toBe(`${es.errors.RATE_LIMITED} ${es.errors.retryAfter.replace('{seconds}', '7')}`);
    wrapper.unmount();
  });
});

// T4, proposal 3 option A: one code and one text for every refused sign-in, a way to try another account, whom to ask, and the opaque reference of the BFF's log line.
describe('a refused sign-in (AUTHENTICATION_FAILED)', () => {
  it('says it under its title, with the proposal\'s wording, whom to ask, and the reference in two groups of four', async () => {
    query = { error: 'AUTHENTICATION_FAILED', reference: 'K7Q29FD4' };
    const wrapper = await open();
    const notice = wrapper.get('[data-part="login-failed"]');
    expect(notice.get('.notice__title').text()).toBe(es.auth.login.failedTitle);
    expect(wrapper.get('[data-testid="login-error"]').text()).toBe(es.errors.AUTHENTICATION_FAILED);
    expect(es.errors.AUTHENTICATION_FAILED.startsWith(es.auth.login.failedTitle), 'the text no longer repeats the title').toBe(false);
    expect(wrapper.get('[data-part="ask-admin"]').text()).toBe(es.auth.login.askAdmin);
    expect(wrapper.get('[data-part="reference"]').text()).toBe(es.auth.login.reference.replace('{reference}', 'K7Q2-9FD4'));
    expect(tasu(wrapper)).toBe('/brand/tasu-fixing.webp');
    wrapper.unmount();
  });

  it.each(['k7q29fd4', 'K7Q29FD', 'K7Q2-9FD4', '<i>K7Q29FD4</i>', 'K7Q29FDO'])('shows no reference for anything but exactly one (%s)', async (reference) => {
    query = { error: 'AUTHENTICATION_FAILED', reference };
    const wrapper = await open();
    expect(wrapper.find('[data-part="reference"]').exists()).toBe(false);
    expect(wrapper.html()).not.toContain(reference);
    expect(wrapper.get('[data-part="ask-admin"]').text()).toBe(es.auth.login.askAdmin);
    wrapper.unmount();
  });

  it('offers «Probar con otra cuenta» for the provider it failed with, as the main move, through the BFF\'s start with the fixed chooser value', async () => {
    query = { error: 'AUTHENTICATION_FAILED', reference: 'K7Q29FD4', provider: 'dev', returnTo: '/inbox?product=p-1' };
    const wrapper = await open();
    const other = wrapper.get('[data-part="other-account"]');
    expect(other.element.tagName).toBe('A');
    expect(other.text()).toBe(es.auth.login.otherAccount);
    expect(other.classes()).toContain('btn--action');
    const href = new URL(other.attributes('href') ?? '', 'http://panel.test');
    expect(href.pathname).toBe('/api/auth/login/dev');
    expect(Object.fromEntries(href.searchParams)).toEqual({ returnTo: '/inbox?product=p-1', account: 'choose' });
    expect(providerLinks(wrapper).map((link) => link.classes()), 'the providers step back').toEqual([expect.arrayContaining(['btn--secondary'])]);
    wrapper.unmount();
  });

  it('keeps the fragment the browser kept on the login page inside the destination, and the chooser parameter after it', async () => {
    query = { error: 'AUTHENTICATION_FAILED', provider: 'dev', returnTo: '/inbox?product=p-1' };
    hash = '#escalations';
    const wrapper = await open();
    const href = wrapper.get('[data-part="other-account"]').attributes('href') ?? '';
    expect(href).not.toContain('#');
    const url = new URL(href, 'http://panel.test');
    expect(Object.fromEntries(url.searchParams)).toEqual({ returnTo: '/inbox?product=p-1#escalations', account: 'choose' });
    wrapper.unmount();
  });

  it('starts the chooser without a destination when there is none', async () => {
    query = { error: 'AUTHENTICATION_FAILED', provider: 'dev' };
    const wrapper = await open();
    expect(wrapper.get('[data-part="other-account"]').attributes('href')).toBe('/api/auth/login/dev?account=choose');
    wrapper.unmount();
  });

  it.each([
    ['no provider was named (a bridge has no chooser)', { error: 'AUTHENTICATION_FAILED' }],
    ['the provider named is not one the page offers', { error: 'AUTHENTICATION_FAILED', provider: 'elsewhere' }],
    ['the provider named is not a slug', { error: 'AUTHENTICATION_FAILED', provider: 'Dev/../x' }],
    ['the failure is another one', { error: 'RATE_LIMITED', provider: 'dev' }],
  ])('offers no other account when %s', async (_label, given) => {
    query = given;
    const wrapper = await open();
    expect(wrapper.find('[data-part="other-account"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says nothing of whom to ask for another failure', async () => {
    query = { error: 'RATE_LIMITED' };
    const wrapper = await open();
    expect(wrapper.find('[data-part="ask-admin"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="reference"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// The BFF decides which failure gets a reference (`referenceFor`); the page does not second-guess it by the code, and the chooser has a switch of its own.
describe('the reference of a failed sign-in', () => {
  it('shows a valid reference with another failure, without the chooser or whom to ask', async () => {
    query = { error: 'RATE_LIMITED', reference: 'K7Q29FD4', provider: 'dev' };
    const wrapper = await open();
    expect(wrapper.get('[data-part="reference"]').text()).toBe(es.auth.login.reference.replace('{reference}', 'K7Q2-9FD4'));
    expect(wrapper.find('[data-part="other-account"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="ask-admin"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers the chooser for a refusal that carries no reference', async () => {
    query = { error: 'AUTHENTICATION_FAILED', provider: 'dev' };
    const wrapper = await open();
    expect(wrapper.find('[data-part="other-account"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="reference"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows no reference on a sign-in that did not fail: a reference belongs to a failure notice', async () => {
    query = { reference: 'K7Q29FD4' };
    const wrapper = await open();
    expect(wrapper.find('[data-part="reference"]').exists()).toBe(false);
    expect(wrapper.html()).not.toContain('K7Q2');
    wrapper.unmount();
  });
});

const providerLinks = (wrapper: Awaited<ReturnType<typeof open>>) => wrapper.findAll('[data-part="providers"] a');

describe('the ways to sign in (proposal 2)', () => {
  it('says while the list loads, in a quiet line a screen reader hears, with Tasu waving', async () => {
    answerProviders('pending');
    const wrapper = await open();
    const line = wrapper.get('[data-part="providers-loading"]');
    expect(line.text()).toBe(es.auth.login.loadingProviders);
    expect(line.attributes('role')).toBe('status');
    expect(providerLinks(wrapper)).toHaveLength(0);
    expect(tasu(wrapper)).toBe('/brand/tasu-hello.webp');
    wrapper.unmount();
  });

  it('says the list failed, with a title, Tasu fixing and no greeting, and «Reintentar» asks again without reloading the page', async () => {
    answerProviders('error');
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    const wrapper = await open();
    const notice = wrapper.get('[data-part="providers-failed"]');
    expect(notice.classes()).toContain('notice--error');
    expect(notice.get('.notice__title').text()).toBe(es.auth.login.providersFailedTitle);
    expect(notice.text()).toContain(es.auth.login.providersFailed);
    expect(tasu(wrapper)).toBe('/brand/tasu-fixing.webp');
    expect(wrapper.get('[data-part="tasu"]').attributes('alt')).toBe('');
    expect(wrapper.find('[data-part="speech"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="providers-loading"]').exists()).toBe(false);
    await wrapper.get('[data-part="providers-retry"]').trigger('click');
    expect(providers.refresh).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('keeps the failure on view while it asks again, then shows the list once it answers', async () => {
    answerProviders('error');
    const wrapper = await open();
    providers.status.value = 'pending';
    await flushPromises();
    expect(wrapper.find('[data-part="providers-failed"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="providers-retry"]').attributes('aria-busy')).toBe('true');
    providers.data.value = [{ name: 'dev', label: 'Development' }];
    providers.status.value = 'success';
    await flushPromises();
    expect(wrapper.find('[data-part="providers-failed"]').exists()).toBe(false);
    expect(providerLinks(wrapper)).toHaveLength(1);
    wrapper.unmount();
  });

  it('keeps the failure when the retry fails again, and «Reintentar» can be pressed again once it is no longer busy', async () => {
    answerProviders('error');
    const wrapper = await open();
    await wrapper.get('[data-part="providers-retry"]').trigger('click');
    providers.status.value = 'pending';
    await flushPromises();
    expect(wrapper.get('[data-part="providers-retry"]').attributes('aria-busy')).toBe('true');
    providers.status.value = 'error';
    await flushPromises();
    expect(wrapper.find('[data-part="providers-failed"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="providers-loading"]').exists()).toBe(false);
    const retry = wrapper.get('[data-part="providers-retry"]');
    expect(retry.attributes('aria-busy')).not.toBe('true');
    expect(retry.attributes('disabled')).toBeUndefined();
    await retry.trigger('click');
    expect(providers.refresh).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('says there is no way to sign in yet and whom to ask, with Tasu at work and no greeting', async () => {
    answerProviders('success', []);
    const wrapper = await open();
    const notice = wrapper.get('[data-part="no-providers"]');
    expect(notice.classes()).toContain('notice--warning');
    expect(notice.get('.notice__title').text()).toBe(es.auth.login.noProvidersTitle);
    expect(notice.text()).toContain(es.auth.login.noProviders);
    expect(tasu(wrapper)).toBe('/brand/tasu-at-work.webp');
    expect(wrapper.find('[data-part="speech"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="login-setup"]').exists(), 'the installation has an administrator').toBe(false);
    wrapper.unmount();
  });

  it('offers «Configurar Tasuke» beside an empty list when the installation has no administrator yet', async () => {
    answerProviders('success', []);
    setupStatus = 'UNCLAIMED';
    const wrapper = await open();
    expect(wrapper.get('[data-testid="login-setup"]').text()).toBe(es.auth.setup.offer);
    wrapper.unmount();
  });

  it('makes one provider the action fill, a link in a button shape that leaves the panel', async () => {
    const wrapper = await open();
    const [only] = providerLinks(wrapper);
    expect(only!.classes()).toEqual(expect.arrayContaining(['btn', 'btn--action']));
    expect(only!.attributes('href')).toBe('/api/auth/login/dev');
    expect(only!.text()).toBe('Continuar con Development');
    wrapper.unmount();
  });

  it('gives two or more providers the same secondary weight: none of them is the main move', async () => {
    answerProviders('success', [
      { name: 'google', label: 'Google Workspace' },
      { name: 'okta', label: 'Okta' },
    ]);
    const wrapper = await open();
    const links = providerLinks(wrapper);
    expect(links).toHaveLength(2);
    for (const link of links) expect(link.classes()).toContain('btn--secondary');
    wrapper.unmount();
  });
});

// ADR-0190: before the sign-in the panel wears the last category this browser saw, and Tasu speaks as it.
describe('what Tasu says in the words of its category', () => {
  const { wear } = usePanelTasu();
  beforeEach(() => wear('construction'));
  afterEach(() => wear('general'));
  const speechOf = (wrapper: Awaited<ReturnType<typeof open>>) => wrapper.find('[data-part="speech"]');

  it('greets on the plain sign-in with a greeting of the category', async () => {
    const greetings = Object.values(es.tasu.construction.greeting).flatMap((slot) => Object.values(slot));
    const wrapper = await open();
    expect(greetings).toContain(speechOf(wrapper).text());
    expect(wrapper.get('[data-part="tasu"]').attributes('alt')).toBe('');
    wrapper.unmount();
  });

  it.each([
    ['the agent signed out', { signedOut: true }, 'signed-out'],
    ['the session ended', { ended: true }, 'ended'],
  ] as const)('says its line while it rests because %s, with the notice whole and its words read once', async (_, flags, notice) => {
    const wrapper = await open(flags);
    expect(speechOf(wrapper).text()).toBe(es.tasu.construction.says.resting.first);
    expect(wrapper.get(`[data-part="${notice}"]`).text()).not.toBe('');
    expect(wrapper.get('[data-part="tasu"]').attributes('alt')).toBe('');
    wrapper.unmount();
  });

  it('says nothing with a failed sign-in, a list of providers that failed, nor an organization without one', async () => {
    query = { error: 'AUTHENTICATION_FAILED' };
    const failed = await open();
    expect(speechOf(failed).exists()).toBe(false);
    failed.unmount();
    query = {};
    answerProviders('error');
    const unread = await open();
    expect(speechOf(unread).exists()).toBe(false);
    unread.unmount();
    answerProviders('success', []);
    const none = await open();
    expect(speechOf(none).exists()).toBe(false);
    none.unmount();
  });
});
