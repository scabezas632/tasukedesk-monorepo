// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed } from 'vue';
import es from '../../i18n/locales/es.json';
import ErrorPage from '../error.vue';
import { usePanelTasu } from '../composables/usePanelTasu';

// The panel's error page (proposal 1) outside Nuxt: the session is the client's own copy (`useUserSession`), and every way out goes through `clearError`.

let clearError: ReturnType<typeof vi.fn<(options?: { redirect?: string }) => Promise<void>>>;
let title: () => string;

function session(loggedIn: boolean | 'throws'): void {
  Object.assign(globalThis, {
    useUserSession: () => {
      if (loggedIn === 'throws') throw new Error('no Nuxt app');
      return { loggedIn: computed(() => loggedIn) };
    },
  });
}

beforeEach(() => {
  clearError = vi.fn<(options?: { redirect?: string }) => Promise<void>>(() => Promise.resolve());
  title = () => '';
  Object.assign(globalThis, { clearError, useHead: (head: { title: () => string }) => void (title = head.title) });
  session(true);
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const open = (error: unknown) => mount(ErrorPage, { props: { error }, attachTo: document.body });
const NOT_FOUND = { status: 404, statusText: 'Page not found: /tickts/IBU-12', data: { path: '/tickts/IBU-12' } };
const FAILED = { status: 500, statusText: 'Mongo replica set db-7 refused', message: 'TypeError at TicketPane.vue:42', data: { detail: 'internal problem detail' } };

describe('the error page component', () => {
  it('says a page was not found on the sign-in frame, with its status and path, and Tasu searching', () => {
    const wrapper = open(NOT_FOUND);
    expect(wrapper.get('main h1').text()).toBe(es.errorPage.notFound.title);
    expect(wrapper.get('[data-part="error-text"]').text()).toBe(es.errorPage.notFound.text);
    expect(wrapper.get('[data-part="error-code"]').text()).toBe('Error 404 · /tickts/IBU-12');
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-searching.webp');
    expect(title()).toBe(es.errorPage.notFound.title);
  });

  it('offers no retry for a missing page, only the way to the inbox for a signed-in agent, through clearError', async () => {
    const wrapper = open(NOT_FOUND);
    const buttons = wrapper.findAll('button').filter((button) => !button.element.closest('.auth-frame__theme'));
    expect(buttons.map((button) => button.text())).toEqual([es.errorPage.toInbox]);
    await buttons[0]!.trigger('click');
    expect(clearError).toHaveBeenCalledWith({ redirect: '/inbox' });
  });

  it('says any other failure with its status only, Tasu fixing, and a retry that clears the error and shows the page again from the start', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    const wrapper = open(FAILED);
    expect(wrapper.get('main h1').text()).toBe(es.errorPage.failed.title);
    expect(wrapper.get('[data-part="error-text"]').text()).toBe(es.errorPage.failed.text);
    expect(wrapper.get('[data-part="error-code"]').text()).toBe('Error 500');
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-fixing.webp');
    await wrapper.get('[data-part="retry"]').trigger('click');
    await flushPromises();
    expect(clearError).toHaveBeenCalledWith();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('still reloads when clearing the error fails: the retry shows the page again whatever Nuxt answered', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    clearError.mockImplementationOnce(() => Promise.reject(new Error('router refused')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const wrapper = open(FAILED);
    await wrapper.get('[data-part="retry"]').trigger('click');
    await flushPromises();
    expect(reload).toHaveBeenCalledOnce();
    expect(warn, 'the rejection is logged, by its kind only: its message could carry an address').toHaveBeenCalledExactlyOnceWith('error page: clearing the error failed before the reload', 'Error');
  });

  it('follows a new error: a retry or a way out that fails again with another status shows that one', async () => {
    const wrapper = open(FAILED);
    await wrapper.setProps({ error: NOT_FOUND });
    expect(wrapper.get('main h1').text()).toBe(es.errorPage.notFound.title);
    expect(wrapper.get('[data-part="error-code"]').text()).toBe('Error 404 · /tickts/IBU-12');
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-searching.webp');
    expect(wrapper.find('[data-part="retry"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="exit"]').classes()).toContain('btn--action');
    expect(title()).toBe(es.errorPage.notFound.title);
    await wrapper.setProps({ error: { status: 503 } });
    expect(wrapper.get('[data-part="error-code"]').text()).toBe('Error 503');
    expect(title()).toBe(es.errorPage.failed.title);
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe('/brand/tasu-fixing.webp');
    expect(wrapper.find('[data-part="retry"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="exit"]').classes()).toContain('btn--secondary');
  });

  it('never shows the status text, the message, a stack or a problem detail', () => {
    const text = open(FAILED).text();
    for (const secret of ['db-7', 'TicketPane', 'internal problem detail']) expect(text).not.toContain(secret);
    expect(open(NOT_FOUND).text()).not.toContain('Page not found');
  });

  it('leads anybody without a session to the sign-in instead of the inbox', async () => {
    session(false);
    const wrapper = open(FAILED);
    await wrapper.get('[data-part="exit"]').trigger('click');
    expect(wrapper.get('[data-part="exit"]').text()).toBe(es.errorPage.toLogin);
    expect(clearError).toHaveBeenCalledWith({ redirect: '/login' });
  });

  it('still renders, leading to the sign-in, when the session cannot even be read', async () => {
    session('throws');
    const wrapper = open(NOT_FOUND);
    await flushPromises();
    expect(wrapper.get('main h1').text()).toBe(es.errorPage.notFound.title);
    expect(wrapper.get('[data-part="exit"]').text()).toBe(es.errorPage.toLogin);
  });
});

describe('what Tasu says on the error page (ADR-0190)', () => {
  const { wear } = usePanelTasu();
  afterEach(() => wear('general'));

  it('says its line for a page that does not exist, in the words of its category, and nothing dressed as General', () => {
    expect(open(NOT_FOUND).find('[data-part="speech"]').exists()).toBe(false);
    wear('construction');
    const wrapper = open(NOT_FOUND);
    expect(wrapper.get('[data-part="speech"]').text()).toBe(es.tasu.construction.says.notFound.first);
    expect(wrapper.get('main h1').text(), 'the message stays whole').toBe(es.errorPage.notFound.title);
  });

  it('never jokes about a failure', () => {
    wear('construction');
    expect(open(FAILED).find('[data-part="speech"]').exists()).toBe(false);
  });
});
